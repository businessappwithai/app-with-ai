import type { AuthHeaders } from "@lap/agent-domain";

// RFC 6750 §2.1: the scheme is case-insensitive, the credential is b64token (padding allowed).
const BEARER_RE = /^bearer +([A-Za-z0-9\-._~+/]+=*)$/i;

/**
 * Extracts the bearer credential from request headers, or `undefined` when there is none.
 * More than one Authorization value is ambiguous, so it counts as none rather than "pick one".
 */
export function bearerToken(headers: AuthHeaders): string | undefined {
  const raw = headers["authorization"];
  if (raw === undefined) return undefined;
  if (typeof raw !== "string") {
    if (raw.length !== 1) return undefined;
    return bearerFrom(raw[0]);
  }
  return bearerFrom(raw);
}

function bearerFrom(value: string | undefined): string | undefined {
  return value === undefined ? undefined : BEARER_RE.exec(value.trim())?.[1];
}
