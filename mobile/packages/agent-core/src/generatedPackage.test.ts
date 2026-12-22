import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { APPWITHAI_TOOL_IDS } from "@lap/tools";
import { loadAgentPackage, parseAgentManifest } from "./agentPackage.js";

/**
 * ADR-0015 — the agent AppWithAI's generator writes into every application, as it writes it for the
 * CRM example. The generator's own `mobile.test.ts` holds it to this fixture byte for byte; this
 * holds the fixture to the loader, so a field either side renames fails the other.
 */
const DIR = join(import.meta.dirname, "../../../tests/fixtures/appwithai-generated-agent");
const yaml = (file: string): unknown => parse(readFileSync(join(DIR, file), "utf8"));

describe("a generated AppWithAI agent package", () => {
  const manifest = yaml("agent.yaml") as Record<string, unknown> & { prompts: { system: string } };

  it("loads through the package loader, secret check included (I-12)", () => {
    const system = readFileSync(join(DIR, manifest.prompts.system), "utf8").trim();
    const definition = loadAgentPackage({ ...manifest, prompts: { system } });
    expect(definition.code).toMatch(/^[a-z0-9-]+$/);
    expect(definition.grants).toContain("appwithai:read");
    expect(definition.suggestions?.length ?? 0).toBeGreaterThan(0);
    // Ranked record types, offered after sign-in to those who may read them (ISSUE-004).
    expect(definition.suggestedRecords?.some((r) => r.moves)).toBe(true);
  });

  it("names only tools this runtime registers, and its policy allows no others", () => {
    const m = parseAgentManifest({ ...manifest, prompts: { system: "x" } });
    const known = new Set<string>(APPWITHAI_TOOL_IDS);
    for (const tool of m.tools) expect(known.has(tool), tool).toBe(true);
    const policy = yaml("policies/policy.yaml") as { allowed_tools: string[]; grants: string[] };
    expect(new Set(policy.allowed_tools)).toEqual(new Set(m.tools));
    expect(new Set(policy.grants)).toEqual(new Set(m.grants));
  });

  it("lists every knowledge page it ships, and each has a title the bundler reads", () => {
    const rag = yaml("rag/rag.yaml") as { sources: { code: string; documents: string[] }[] };
    const listed = rag.sources.flatMap((s) => s.documents).sort();
    const shipped = readdirSync(join(DIR, "rag/knowledge")).map((f) => `rag/knowledge/${f}`).sort();
    expect(listed).toEqual(shipped);
    for (const doc of listed) expect(readFileSync(join(DIR, doc), "utf8")).toMatch(/^# .+$/m);
    expect((manifest["rag"] as { sources: string[] }).sources).toEqual(rag.sources.map((s) => s.code));
  });
});
