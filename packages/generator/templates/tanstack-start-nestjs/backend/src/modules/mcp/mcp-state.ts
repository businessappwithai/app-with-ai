/**
 * HMAC-SHA256 request state for MCP Multi Round-Trip Requests (MRTR).
 *
 * When a tools/call returns `resultType: "input_required"`, the partial
 * payload and validation context are signed into an opaque `requestState`
 * handle. The agent sends it back on the next call, the server verifies
 * the signature, and the round-trip continues without server-side sessions.
 */

import { createHmac, randomBytes, timingSafeEqual } from "crypto";

const STATE_VERSION = 1;
const STATE_TTL_MS = 5 * 60 * 1000; // 5 minutes

/** What the reporting platform's MCP server requires too (`MIN_SECRET_LENGTH` there). */
export const MIN_SECRET_LENGTH = 32;

/**
 * Outside production, with no secret set, one made for this process: a
 * requestState then does not survive a restart, which a development server can
 * live with. There is deliberately no published fallback — a constant in this
 * file, or another service's secret, would let anyone mint a state that verifies.
 */
let processSecret: string | undefined;

function getSecret(): string {
  const secret = process.env.MCP_STATE_SECRET;
  if (secret !== undefined && secret.length >= MIN_SECRET_LENGTH) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      `MCP_STATE_SECRET of at least ${MIN_SECRET_LENGTH} characters is required in production ` +
        "(the generator writes one into .env)"
    );
  }
  processSecret ??= randomBytes(32).toString("base64url");
  return processSecret;
}

/**
 * Whether a requestState can be signed. False only in production with no
 * usable secret; the controller then answers 503, as the reporting platform's
 * MCP server does, rather than serving calls whose round trips cannot complete.
 */
export function mcpStateConfigured(): boolean {
  try {
    getSecret();
    return true;
  } catch {
    return false;
  }
}

function sign(payload: string): string {
  return createHmac("sha256", getSecret()).update(payload).digest("base64url");
}

export interface McpStatePayload {
  entity: string;
  action: string;
  partialData?: Record<string, unknown>;
  validationErrors?: Record<string, string>;
  nonce: string;
  expiresAt: number;
  v: number;
}

export function signState(
  entity: string,
  action: string,
  partialData?: Record<string, unknown>,
  validationErrors?: Record<string, string>
): string {
  const payload: McpStatePayload = {
    entity,
    action,
    partialData,
    validationErrors,
    nonce: randomBytes(16).toString("base64url"),
    expiresAt: Date.now() + STATE_TTL_MS,
    v: STATE_VERSION,
  };
  const json = JSON.stringify(payload);
  const encoded = Buffer.from(json).toString("base64url");
  const sig = sign(encoded);
  return `${encoded}.${sig}`;
}

export function verifyState(handle: string): McpStatePayload | null {
  const dot = handle.lastIndexOf(".");
  if (dot < 1) return null;

  const encoded = handle.slice(0, dot);
  const sig = handle.slice(dot + 1);
  const expected = sign(encoded);

  if (
    sig.length !== expected.length ||
    !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))
  ) {
    return null;
  }

  try {
    const payload: McpStatePayload = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf-8")
    );
    if (payload.v !== STATE_VERSION) return null;
    if (Date.now() > payload.expiresAt) return null;
    return payload;
  } catch {
    return null;
  }
}
