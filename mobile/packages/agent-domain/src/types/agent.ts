import type { Channel } from "./context.js";
import type { MemoryScope } from "./memory.js";
import type { TenantId, Uuid } from "./ids.js";

export interface AgentType {
  id: Uuid;
  code: string;
  name: string;
  version: string;
  configuration: Record<string, unknown>;
}

export interface Agent {
  id: Uuid;
  agentTypeId: Uuid;
  tenantId: TenantId;
  name: string;
  status: "active" | "disabled";
  configuration: Record<string, unknown>;
}

/** Part II §7–8, §117 — the loaded, validated agent package (config only, I-12). */
export interface AgentDefinition {
  packageId: string;
  packageVersion: string;
  code: string;
  name: string;
  description: string;
  model: { name: string; temperature: number; maxOutputTokens: number };
  systemPrompt: string;
  rag: { profile: string; version: string };
  tools: readonly string[];
  /** Permissions the policy engine grants this agent (I-4). */
  grants: readonly string[];
  memoryScopes: readonly MemoryScope[];
  channels: readonly Channel[];
  policies: { version: string; requireSourcesForBusinessFacts: boolean; minConfidence: number };
  minimumRuntime: string;
  greeting: string;
  /** Starter prompts a channel may offer before the first turn (Part II §119). Display only. */
  suggestions?: readonly string[] | undefined;
  /** Record types worth asking about first, ranked; offered only to a person who may read them. */
  suggestedRecords?: readonly SuggestedRecord[] | undefined;
}

export interface SuggestedRecord {
  /** The record type as the application names it. */
  name: string;
  plural: string;
  /** It has action buttons, so some may be waiting for the person. */
  moves: boolean;
}
