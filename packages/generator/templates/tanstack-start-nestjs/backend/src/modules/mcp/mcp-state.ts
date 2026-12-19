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

function getSecret(): string {
  return process.env.MCP_STATE_SECRET || process.env.BETTER_AUTH_SECRET || "mcp-state-dev-only";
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
