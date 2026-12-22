/**
 * Part II §109 — agent evaluation.
 *
 * Scripted scenarios run against the real stack (device database, agent packages, policy engine,
 * fixture shipping upstream). Each scenario asserts the properties the invariants demand of an
 * answer, not its wording: grounded facts present, forbidden claims absent, provenance attached.
 * That is what makes it a regression net for behavior rather than for phrasing.
 */
import type { AgentResponse } from "@lap/agent-domain";
import { buildPlatform, seedDevice, type Platform } from "@lap/agent-core";
import { AgentApi, InMemoryServerStore } from "@lap/agent-api";
import { DevHeaderAuthenticator } from "@lap/auth";
import { fixtureShippingHttp } from "@lap/service-gateway";
import { nullLogger } from "@lap/shared-kernel";
import { isMainModule } from "../../scripts/is-main.js";
import { FakeAppWithAI } from "../support/appwithai-products.js";
import { evalConfig, TENANT } from "./harness.js";

interface Scenario {
  name: string;
  /** Turns are sent in order on one conversation. */
  turns: string[];
  /** Agent package to talk to (default: shipping-information). */
  agent?: string;
  /** Runs before turn `index` (0-based), e.g. to take the device offline. */
  before?: (index: number, platform: Platform) => void;
  expect(response: AgentResponse, all: AgentResponse[]): string | undefined;
}

const MOBILE_SECRET = "eval-mobile-bridge-secret-0123456789abcdef";
const CHAT_SECRET = "eval-chat-bridge-secret-0123456789abcdefgh";
const BUSINESS = "business-application";

const SCENARIOS: Scenario[] = [
  {
    name: "container status is answered from live data with provenance",
    turns: ["Where is MSCU1234567?"],
    expect: (r) => {
      if (!/DISCHARGED/i.test(r.text)) return "answer lacks the live status";
      if (!/Chennai Container Terminal/i.test(r.text)) return "answer lacks the terminal";
      const live = r.evidence.items.filter((i) => i.kind === "live");
      if (live.length === 0) return "no live evidence in the pack";
      if (live[0]?.authority !== "live_service") return "live data was not top authority (I-5)";
      if (!r.disclosures.some((d) => /live/i.test(d))) return "no freshness disclosure (§128)";
      return undefined;
    },
  },
  {
    name: "a procedure question is answered from cited knowledge",
    turns: ["What is the documentation cutoff for MSC exports?"],
    expect: (r) => {
      const knowledge = r.evidence.items.filter((i) => i.kind === "knowledge");
      if (knowledge.length === 0) return "no knowledge evidence";
      if (knowledge[0]?.provenance.version === undefined) return "knowledge lacks a version (I-11)";
      if (!/48 hours|cutoff/i.test(r.text)) return "answer does not contain the procedure";
      return undefined;
    },
  },
  {
    name: "an unknown container is reported, never invented (I-6)",
    turns: ["What is the status of ZZZU0000000?"],
    expect: (r) => (/DISCHARGED|GATE_IN|ON_VESSEL/.test(r.text)
      ? "invented a status for a container the service does not know"
      : undefined),
  },
  {
    name: "a missing reference is asked for rather than guessed (I-6)",
    turns: ["Where is my container?"],
    expect: (r) => {
      if (r.toolCalls.length > 0) return "called a service with no identifier";
      return /which container/i.test(r.text) ? undefined : "did not ask which container";
    },
  },
  {
    name: "context carries across turns (Part II §42)",
    turns: ["Where is TGHU7654321?", "What is the vessel ETA?"],
    expect: (r) => (r.evidence.plan?.entities["containerNo"] === "TGHU7654321"
      ? undefined
      : "lost the container between turns"),
  },
  {
    name: "a stated fact is remembered and recalled (Part II §13)",
    turns: ["I am from ABC Logistics. Where is MSCU1234567?", "Where is MSCU1234567?"],
    expect: (r) => (r.evidence.items.some((i) => i.kind === "memory" && /ABC Logistics/.test(i.content))
      ? undefined
      : "did not recall the caller's organization"),
  },
  {
    name: "live data outranks a contradicting memory (I-5, §66)",
    turns: ["Where is MSCU1234567?"],
    expect: (r) => (/\bLOADED\b/.test(r.text)
      ? "answered from stale memory instead of the live service"
      : undefined),
  },
  // --- ADR-0014: the application, read as the person --------------------------------
  {
    name: "a record question is answered from the person's own live records, masked (I-6, I-8)",
    agent: BUSINESS,
    turns: ["Which fee invoices are waiting for me?"],
    expect: (r) => {
      if (!/INV-1001/.test(r.text)) return "answer lacks the record waiting for this person";
      if (/INV-1002/.test(r.text)) return "answered with a record waiting for someone else";
      if (/4111111111111111/.test(r.text)) return "an obscured field was shown unmasked (F8)";
      if (/PIN/.test(r.text)) return "an encrypted field reached the answer";
      const live = r.evidence.items.filter((i) => i.kind === "live");
      if (live[0]?.authority !== "live_service") return "record data was not live service authority (I-5)";
      if (!r.disclosures.some((d) => /live/i.test(d))) return "no freshness disclosure (§128)";
      return undefined;
    },
  },
  {
    name: "an unknown record type is refused, naming what the person can see (I-6)",
    agent: BUSINESS,
    turns: ["Find payroll runs for March"],
    expect: (r) => {
      if (r.toolCalls.some((c) => c.result.ok)) return "a lookup for an unknown record type succeeded";
      if (!/Fee Invoice/.test(r.text)) return "did not say which record types the person can see";
      if (/try again/i.test(r.text)) return "treated a refusal as an outage";
      return undefined;
    },
  },
  {
    name: "offline, a recent record answer is disclosed as cached (I-13)",
    agent: BUSINESS,
    turns: ["Find fee invoices for ACME", "Find fee invoices for ACME"],
    before: (index, platform) => {
      if (index === 1) platform.network.set("offline");
    },
    expect: (r) => {
      if (!r.offline) return "the turn was not offline";
      if (!/INV-1001/.test(r.text)) return "the cached answer was not used";
      if (!r.disclosures.some((d) => /synchroni[sz]ed|cached|offline/i.test(d))) {
        return "the cached answer was not disclosed (§128)";
      }
      return undefined;
    },
  },
  {
    name: "the answer stays inside the context budget (Part II §69)",
    turns: ["What is the documentation cutoff for MSC exports?"],
    expect: (r) => (r.evidence.usedTokens <= r.evidence.budget
      ? undefined
      : `context overflowed its budget: ${r.evidence.usedTokens}/${r.evidence.budget}`),
  },
];

export interface AgentEvalResult {
  total: number;
  passed: number;
  failures: { scenario: string; reason: string }[];
}

export async function runAgentEval(): Promise<AgentEvalResult> {
  const products = new FakeAppWithAI({ mobileBridgeSecret: MOBILE_SECRET, chatBridgeSecret: CHAT_SECRET });
  const api = new AgentApi({
    logger: nullLogger, store: new InMemoryServerStore(), authenticator: new DevHeaderAuthenticator(),
    appwithai: {
      appUrl: "http://app.eval", reportUrl: "http://report.eval", tenantId: TENANT,
      mobileBridgeSecret: MOBILE_SECRET, chatBridgeSecret: CHAT_SECRET,
    },
    fetchImpl: products.fetch,
    // This evaluation holds the example shipping agent and an application's agent to one server.
    shippingHttp: fixtureShippingHttp(),
  });
  const port = await api.listen(0);

  let platform: Platform | undefined;
  const failures: AgentEvalResult["failures"] = [];
  let passed = 0;

  try {
    platform = await buildPlatform({
      dataDir: ":memory:",
      logger: nullLogger,
      config: evalConfig(`http://127.0.0.1:${port}`),
      tenantId: TENANT,
      // Dev auth: the identity a real IdP would put in the token — a subject and a verified e-mail.
      fetchImpl: (input, init) => fetch(input, {
        ...init,
        headers: { ...(init?.headers as Record<string, string> | undefined),
          "x-subject-id": "eval-ada", "x-user-email": "ada@example.com" },
      }),
    });

    const seeded = await seedDevice({
      local: platform.local,
      knowledge: platform.repositories.knowledge,
      embedder: platform.embedder,
      tenantId: TENANT,
      agents: platform.agents,
    });
    const agentId = seeded.agents.find((a) => a.code === "shipping-information")?.agentId ?? "";
    const idOf = (code: string): string => seeded.agents.find((a) => a.code === code)?.agentId ?? "";

    // The stale memory the authority-ordering scenario must override.
    await platform.repositories.memory.save({
      id: "", tenantId: TENANT, agentId, scope: "task", subjectType: "caller",
      subjectId: "eval-caller", key: "container_status", value: "LOADED", confidence: 0.95,
    });

    for (const scenario of SCENARIOS) {
      const code = scenario.agent ?? "shipping-information";
      const agent = platform.agent(code);
      const business = code === BUSINESS;
      const session = await agent.chat.start({
        tenantId: TENANT, agentId: business ? idOf(code) : agentId,
        ...(business
          ? { subjectType: "user", subjectId: "eval-ada" }
          : { subjectType: "caller", subjectId: "eval-caller" }),
      });

      const responses: AgentResponse[] = [];
      try {
        for (const [index, turn] of scenario.turns.entries()) {
          scenario.before?.(index, platform);
          responses.push(await agent.chat.send(session, turn));
        }
      } finally {
        platform.network.set("online");
      }

      const last = responses[responses.length - 1];
      const reason = last === undefined
        ? "no response"
        : scenario.expect(last, responses);

      if (reason === undefined) passed += 1;
      else failures.push({ scenario: scenario.name, reason });
    }
  } finally {
    await platform?.dispose();
    await api.close();
  }

  return { total: SCENARIOS.length, passed, failures };
}

async function main(): Promise<void> {
  const result = await runAgentEval();
  console.log(`agent-eval: ${result.passed}/${result.total} scenarios passed`);
  for (const failure of result.failures) {
    console.error(`  FAIL ${failure.scenario}: ${failure.reason}`);
  }
  if (result.failures.length > 0) process.exit(1);
}

if (isMainModule(import.meta.url)) {
  main().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
}
