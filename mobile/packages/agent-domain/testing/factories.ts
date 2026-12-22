import type {
  AgentSession, ContextItem, EvidencePack, MemoryItem, ModelProposal, RuntimeVersions,
  ConversationStateSnapshot, Provenance, Channel,
} from "../src/index.js";

export const TEST_TENANT = "11111111-1111-7111-8111-111111111111";
export const TEST_AGENT = "22222222-2222-7222-8222-222222222222";
export const TEST_CONVERSATION = "33333333-3333-7333-8333-333333333333";
export const TEST_SESSION = "44444444-4444-7444-8444-444444444444";

export const testVersions = (): RuntimeVersions => ({
  agentTypeVersion: "1.0.0",
  agentVersion: "1.0.0",
  modelVersion: "test-llm",
  ragVersion: "test",
  policyVersion: "1",
  toolVersion: "1",
  runtimeVersion: "1.0.0",
});

export function fakeSession(overrides: Partial<AgentSession> = {}): AgentSession {
  return {
    id: TEST_SESSION,
    tenantId: TEST_TENANT,
    agentId: TEST_AGENT,
    conversationId: TEST_CONVERSATION,
    channel: "chat" as Channel,
    versions: testVersions(),
    ...overrides,
  };
}

export function fakeProvenance(overrides: Partial<Provenance> = {}): Provenance {
  return {
    sourceType: "test",
    retrievedAt: "2026-08-12T00:00:00.000Z",
    freshness: "live",
    ...overrides,
  };
}

export function fakeContextItem(overrides: Partial<ContextItem> = {}): ContextItem {
  return {
    kind: "knowledge",
    authority: "knowledge",
    content: "test evidence",
    provenance: fakeProvenance({ sourceType: "document" }),
    tokens: 4,
    score: 0.9,
    ...overrides,
  };
}

export function fakeEvidence(items: ContextItem[] = [], budget = 1800): EvidencePack {
  return {
    items,
    usedTokens: items.reduce((n, i) => n + i.tokens, 0),
    budget,
    disclosures: [],
  };
}

export function fakeMemory(overrides: Partial<MemoryItem> = {}): MemoryItem {
  return {
    id: "55555555-5555-7555-8555-555555555555",
    tenantId: TEST_TENANT,
    agentId: TEST_AGENT,
    scope: "caller",
    subjectType: "caller",
    subjectId: "john-smith",
    key: "organization",
    value: "ABC Logistics",
    confidence: 0.9,
    updatedAt: "2026-08-12T00:00:00.000Z",
    ...overrides,
  };
}

export function fakeProposal(overrides: Partial<ModelProposal> = {}): ModelProposal {
  return { intent: "smalltalk", entities: {}, citations: [], confidence: 0.8, ...overrides };
}

export function fakeStateSnapshot(
  overrides: Partial<ConversationStateSnapshot> = {},
): ConversationStateSnapshot {
  return {
    state: "UNDERSTANDING_PURPOSE",
    systemPrompt: "You are a test agent.",
    turnCount: 0,
    task: { intent: "unknown", entities: {}, status: "new" },
    ...overrides,
  };
}
