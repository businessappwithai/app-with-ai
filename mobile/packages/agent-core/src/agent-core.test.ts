import { describe, expect, it } from "vitest";
import { AGENT_PACKAGES } from "./agents.generated.js";
import { assertNoSecrets, loadAgentPackage, looksLikeSecretKey, parseAgentManifest, ragProfileOf } from "./agentPackage.js";
import { policyPackFor } from "./policyPack.js";
import { AgentRouter } from "./AgentRouter.js";
import { deterministicUuid } from "./seed.js";

const shipping = AGENT_PACKAGES["shipping-information"];

describe("agent package loading (§III.15, Part II §117)", () => {
  it("loads every bundled package", () => {
    for (const [dir, pkg] of Object.entries(AGENT_PACKAGES)) {
      expect(() => loadAgentPackage(pkg.manifest), dir).not.toThrow();
    }
  });

  it("resolves the shipping package into a runnable definition", () => {
    const definition = loadAgentPackage(shipping?.manifest);
    expect(definition.code).toBe("shipping-information");
    expect(definition.tools).toContain("shipping.container.lookup");
    expect(definition.grants).toContain("shipping:read");
    expect(definition.systemPrompt).toContain("Shipping Information agent");
    expect(definition.channels).toEqual(["chat", "voice"]);
  });

  it("carries the package's starter prompts, defaulting to none (Part II §119)", () => {
    expect(loadAgentPackage(shipping?.manifest).suggestions).toContain("Where is MSCU1234567?");

    const manifest = structuredClone(shipping?.manifest) as { agent: Record<string, unknown> };
    delete manifest.agent["suggestions"];
    expect(loadAgentPackage(manifest).suggestions).toEqual([]);
  });

  it("rejects a manifest that requires a newer runtime (I-11)", () => {
    const manifest = structuredClone(shipping?.manifest) as Record<string, unknown>;
    manifest["minimum_runtime"] = { version: "2.0.0" };
    expect(() => loadAgentPackage(manifest)).toThrowError(/requires runtime 2\.0\.0/);
  });

  it("rejects an unknown memory scope (I-8)", () => {
    const manifest = structuredClone(shipping?.manifest) as Record<string, unknown>;
    manifest["memory"] = { scopes: ["everything"] };
    expect(() => loadAgentPackage(manifest)).toThrowError(/unknown memory scope/);
  });

  it("rejects a malformed manifest with a useful message", () => {
    expect(() => loadAgentPackage({ package: { id: "x" } })).toThrowError(/invalid agent package/);
  });

  it("projects the RAG profile", () => {
    const profile = ragProfileOf(parseAgentManifest(shipping?.manifest));
    expect(profile.code).toBe("shipping_information");
    expect(profile.sources).toContain("shipping_sop");
    expect(profile.selectK).toBeGreaterThan(0);
  });
});

describe("secret detection (I-12)", () => {
  it("rejects a package that declares a credential-shaped field", () => {
    expect(() => assertNoSecrets({ service: { api_key: "x" } })).toThrowError(/secret-like field/);
    expect(() => assertNoSecrets({ service: { token: "x" } })).toThrowError(/secret-like field/);
    expect(() => assertNoSecrets({ service: { access_token: "x" } })).toThrowError(/secret-like field/);
    expect(() => assertNoSecrets({ db: { password: "x" } })).toThrowError(/secret-like field/);
  });

  it("rejects a credential-shaped value even under an innocent key", () => {
    expect(() => assertNoSecrets({ note: "sk-live-abcdef123456" })).toThrowError(/looks like a credential/);
  });

  it("does not fire on ordinary configuration that merely contains the words", () => {
    expect(() => assertNoSecrets({ model: { max_output_tokens: 256 } })).not.toThrow();
    expect(() => assertNoSecrets({ context: { tokenBudget: 1800 } })).not.toThrow();
    expect(looksLikeSecretKey("max_output_tokens")).toBe(false);
    expect(looksLikeSecretKey("maxOutputTokens")).toBe(false);
    expect(looksLikeSecretKey("access_token")).toBe(true);
    expect(looksLikeSecretKey("apiKey")).toBe(true);
  });

  it("scans arrays and nested structures", () => {
    expect(() => assertNoSecrets({ services: [{ secret: "x" }] })).toThrowError(/secret-like/);
  });
});

describe("policy pack merge", () => {
  const definition = loadAgentPackage(shipping?.manifest);

  it("takes grants and tools from the package", () => {
    const pack = policyPackFor(definition, shipping?.policy);
    expect(pack.grants).toContain("shipping:read");
    expect(pack.allowedTools).toContain("shipping.container.lookup");
  });

  it("does not let a package switch off grounding (I-6)", () => {
    const pack = policyPackFor(definition, { require_sources_for_business_facts: false });
    expect(pack.requireSourcesForBusinessFacts).toBe(true);
  });

  it("does not let a package drop below the platform confidence floor", () => {
    const pack = policyPackFor(definition, { min_confidence: 0.01 });
    expect(pack.minConfidence).toBeGreaterThanOrEqual(0.4);
  });

  it("merges the platform's business-fact intents with the package's", () => {
    const pack = policyPackFor(definition, { business_fact_intents: ["yard_position"] });
    expect(pack.businessFactIntents).toContain("yard_position");
    expect(pack.businessFactIntents).toContain("container_status");
  });
});

describe("agent router (Part II §82)", () => {
  const agents = Object.values(AGENT_PACKAGES).map((p) => loadAgentPackage(p.manifest));
  const router = new AgentRouter(agents);

  it("routes shipping vocabulary to the shipping agent", () => {
    expect(router.route("Where is MSCU1234567?").code).toBe("shipping-information");
    expect(router.route("what is the documentation cutoff").code).toBe("shipping-information");
  });

  it("routes yard vocabulary to yard operations", () => {
    expect(router.route("which block is it stacked in?").code).toBe("yard-operations");
  });

  it("keeps the active agent when the question is ambiguous", () => {
    const decision = router.route("and then?", "yard-operations");
    expect(decision.code).toBe("yard-operations");
    expect(decision.confidence).toBeLessThan(0.8);
  });

  it("falls back to an installed agent when nothing matches", () => {
    expect(agents.map((a) => a.code)).toContain(router.route("hello").code);
  });
});

describe("deterministic seeding ids (I-2)", () => {
  it("derives the same id for the same name so re-seeding converges", () => {
    expect(deterministicUuid("agent:tenant:shipping")).toBe(deterministicUuid("agent:tenant:shipping"));
    expect(deterministicUuid("a")).not.toBe(deterministicUuid("b"));
  });

  it("produces a well-formed uuid", () => {
    expect(deterministicUuid("x")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });
});
