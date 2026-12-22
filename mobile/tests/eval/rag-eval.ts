/**
 * Part II §108 — retrieval evaluation.
 *
 * A golden set of questions with the chunk that should answer each. It measures recall@k and MRR
 * against the *real* device pipeline (PGlite + pgvector + the configured embedder), so a change
 * to chunking, embedding or reranking shows up as a number rather than as a vibe. ADR-0006's
 * trade-off (a lexical-leaning embedder) is exactly what this keeps honest.
 */
import { buildPlatform, seedDevice } from "@lap/agent-core";
import { DefaultRagService } from "@lap/rag";
import { nullLogger } from "@lap/shared-kernel";
import { isMainModule } from "../../scripts/is-main.js";
import { evalConfig, TENANT } from "./harness.js";

interface Case {
  question: string;
  /** A phrase that must appear in a retrieved chunk for the case to count as answered. */
  expects: string;
}

const CASES: Case[] = [
  { question: "What is the documentation cutoff for MSC exports?", expects: "48 hours before vessel ETD" },
  { question: "When do shipping instructions have to be submitted?", expects: "48 hours before vessel ETD" },
  { question: "How do I get a cutoff extension?", expects: "Extensions are requested through the booking desk" },
  { question: "What must shipping instructions include?", expects: "verified gross mass" },
  { question: "When is the bill of lading released?", expects: "Original bills of lading are released" },
  { question: "What is the gate-in cutoff at Chennai?", expects: "gate-in cutoff for export containers is 12 hours" },
  { question: "How far ahead must a gate appointment be booked?", expects: "at least 4 hours before arrival" },
  { question: "What happens to reefer containers at the gate?", expects: "24 hours before ETD" },
  { question: "What does VGM mean?", expects: "verified gross mass is the total weight" },
  { question: "What is the difference between demurrage and detention?", expects: "Demurrage is charged" },
  { question: "Does discharged mean I can collect the container?", expects: "Discharged does not mean available for pickup" },
  { question: "What are the rules for hazardous cargo?", expects: "DG declaration" },
];

const K = 4;

export interface RagEvalResult {
  cases: number;
  recallAtK: number;
  mrr: number;
  misses: string[];
}

export async function runRagEval(): Promise<RagEvalResult> {
  const platform = await buildPlatform({
    dataDir: ":memory:",
    logger: nullLogger,
    config: evalConfig("http://127.0.0.1:1"),   // retrieval is local; no server involved
    tenantId: TENANT,
  });

  try {
    await seedDevice({
      local: platform.local,
      knowledge: platform.repositories.knowledge,
      embedder: platform.embedder,
      tenantId: TENANT,
      agents: platform.agents,
    });

    // Measure the pipeline the agent actually reads from — retrieve, rerank, select — not raw
    // vector search. A number that does not describe what the ContextManager receives is not a
    // number worth gating on.
    const shipping = platform.agent("shipping-information");
    const rag = new DefaultRagService(platform.repositories.knowledge, platform.embedder, {
      profile: { ...shipping.ragProfile, selectK: K },
      logger: nullLogger,
    });

    let hits = 0;
    let reciprocalRankTotal = 0;
    const misses: string[] = [];

    for (const testCase of CASES) {
      const { items: results } = await rag.search({
        tenantId: TENANT, agentId: "eval", text: testCase.question, limit: K,
      });

      const rank = results.findIndex((r) => r.content.includes(testCase.expects));
      if (rank >= 0) {
        hits += 1;
        reciprocalRankTotal += 1 / (rank + 1);
      } else {
        misses.push(testCase.question);
      }
    }

    return {
      cases: CASES.length,
      recallAtK: hits / CASES.length,
      mrr: reciprocalRankTotal / CASES.length,
      misses,
    };
  } finally {
    await platform.dispose();
  }
}

/** Below this, retrieval is not good enough to ground answers and CI should say so. */
const MIN_RECALL = 0.75;

async function main(): Promise<void> {
  const result = await runRagEval();
  console.log(`rag-eval: ${result.cases} cases`);
  console.log(`  recall@${K}: ${(result.recallAtK * 100).toFixed(1)}%`);
  console.log(`  MRR:       ${result.mrr.toFixed(3)}`);
  for (const miss of result.misses) console.log(`  miss: ${miss}`);

  if (result.recallAtK < MIN_RECALL) {
    console.error(`\nrecall@${K} below the ${(MIN_RECALL * 100).toFixed(0)}% floor`);
    process.exit(1);
  }
}

if (isMainModule(import.meta.url)) {
  main().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
}
