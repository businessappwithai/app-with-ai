export type Uuid = string;
export type TenantId = Uuid;
export type AgentId = Uuid;
export type ConversationId = Uuid;

const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** I-7: identifiers that reach SQL/sync predicates are validated, never interpolated blind. */
export const isUuid = (v: unknown): v is Uuid => typeof v === "string" && UUID_RE.test(v);
