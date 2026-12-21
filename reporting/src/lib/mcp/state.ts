/**
 * `requestState`: the signed handle a multi round-trip call carries between its legs.
 *
 * `tools/call` that cannot run yet answers `input_required` and a handle. The agent comes back
 * with the handle and the answers; the server needs no session of its own to continue, because
 * the handle holds what it needs and proves it made it.
 *
 *     base64url(JSON payload) "." base64url(HMAC-SHA256)
 *
 * What the payload holds, and why:
 *   - `capability` and `actor`: a handle for one tool, or issued to one caller, is refused for
 *     any other. Without `actor` an agent could carry another caller's half-finished request;
 *   - `partial`: the arguments so far. The retry merges the answers into it and validates the
 *     whole again, so an answer never skips a check;
 *   - `asked`: the fields the answers may fill. An answer for any other field is refused, which
 *     is what stops an agent adding a field the server did not ask about;
 *   - `round`: how many times the call has come back, so it cannot loop for ever;
 *   - `nonce` and `exp`: a handle is used once and for five minutes.
 *
 * Signing and checking are pure. Using a nonce once needs a store (`state-store.ts`).
 */

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const STATE_VERSION = 1;
export const STATE_TTL_MS = 5 * 60 * 1000;
/** The most legs one call may take. A well-behaved agent needs two or three. */
export const MAX_ROUNDS = 6;

export interface McpState {
  v: number;
  capability: string;
  actor: string;
  /** What the call asked for so far: the arguments as sent, with earlier answers merged in. */
  partial: Record<string, unknown>;
  /** The fields this leg asked about, as dotted paths. `confirm` is the confirmation answer. */
  asked: string[];
  round: number;
  nonce: string;
  exp: number;
}

export type StateRefusal =
  | "malformed"
  | "bad_signature"
  | "unsupported_version"
  | "expired"
  | "wrong_capability"
  | "wrong_actor"
  | "too_many_rounds";

export type StateResult = { ok: true; state: McpState } | { ok: false; reason: StateRefusal };

function signature(encoded: string, secret: string): string {
  return createHmac("sha256", secret).update(encoded).digest("base64url");
}

export interface SignInput {
  capability: string;
  actor: string;
  partial: Record<string, unknown>;
  asked: readonly string[];
  round: number;
}

export function signState(
  input: SignInput,
  secret: string,
  now: number = Date.now()
): { handle: string; state: McpState } {
  const state: McpState = {
    v: STATE_VERSION,
    capability: input.capability,
    actor: input.actor,
    partial: input.partial,
    asked: [...input.asked],
    round: input.round,
    nonce: randomBytes(16).toString("base64url"),
    exp: now + STATE_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(state)).toString("base64url");
  return { handle: `${encoded}.${signature(encoded, secret)}`, state };
}

/** Whether two base64url strings are equal, in time that does not depend on where they differ. */
function sameSignature(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function verifyState(
  handle: string,
  expected: { capability: string; actor: string },
  secret: string,
  now: number = Date.now()
): StateResult {
  const dot = handle.lastIndexOf(".");
  if (dot < 1) return { ok: false, reason: "malformed" };
  const encoded = handle.slice(0, dot);
  if (!sameSignature(handle.slice(dot + 1), signature(encoded, secret))) {
    return { ok: false, reason: "bad_signature" };
  }

  let state: McpState;
  try {
    state = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as McpState;
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (state === null || typeof state !== "object" || typeof state.exp !== "number") {
    return { ok: false, reason: "malformed" };
  }
  if (state.v !== STATE_VERSION) return { ok: false, reason: "unsupported_version" };
  if (now > state.exp) return { ok: false, reason: "expired" };
  if (state.capability !== expected.capability) return { ok: false, reason: "wrong_capability" };
  if (state.actor !== expected.actor) return { ok: false, reason: "wrong_actor" };
  if (state.round >= MAX_ROUNDS) return { ok: false, reason: "too_many_rounds" };
  return { ok: true, state };
}

export const STATE_REFUSAL_TEXT: Record<StateRefusal, string> = {
  malformed: "The requestState is not valid",
  bad_signature: "The requestState is not valid",
  unsupported_version: "The requestState is not valid",
  expired: "The requestState has expired; start the call again",
  wrong_capability: "The requestState belongs to a different tool",
  wrong_actor: "The requestState was not issued to you",
  too_many_rounds: "This call has asked for input too many times; start it again",
};
