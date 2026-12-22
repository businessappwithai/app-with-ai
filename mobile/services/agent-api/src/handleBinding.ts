import { createHmac, timingSafeEqual } from "node:crypto";
import { AppError } from "@lap/agent-domain";

export interface HandleScope {
  tenantId: string;
  shape: string;
  agentId: string;
}

const MIN_KEY_LENGTH = 32;

/**
 * ADR-0011 — binds an Electric shape handle to the caller it was issued to.
 *
 * Electric identifies a shape instance by an opaque handle and serves incremental changes against
 * it. Whether Electric re-checks a replayed handle against the requested shape definition has never
 * been observed (ADR-0001), so the proxy does not rely on it: the handle it returns is
 * `<electricHandle>.<mac>`, where the mac covers tenant, shape and agent. A handle minted for
 * anyone or anything else fails verification and is answered with a refetch, upstream untouched.
 */
export class HandleBinder {
  private readonly key: Buffer;

  constructor(key: string) {
    if (key.length < MIN_KEY_LENGTH) {
      throw AppError.of(
        "validation", `SHAPE_HANDLE_KEY must be at least ${MIN_KEY_LENGTH} characters`,
        { invariant: "I-7" },
      );
    }
    this.key = Buffer.from(key, "utf8");
  }

  /** The value to hand to the device in place of Electric's own handle. */
  bind(scope: HandleScope, electricHandle: string): string {
    return `${electricHandle}.${this.mac(scope, electricHandle)}`;
  }

  /** Electric's handle if `token` was issued for exactly this scope, otherwise `undefined`. */
  unbind(scope: HandleScope, token: string): string | undefined {
    const split = token.lastIndexOf(".");
    if (split <= 0) return undefined;
    const handle = token.slice(0, split);
    const presented = Buffer.from(token.slice(split + 1), "utf8");
    const expected = Buffer.from(this.mac(scope, handle), "utf8");
    // timingSafeEqual throws on unequal lengths, which would itself be a distinguishing signal.
    if (presented.length !== expected.length) return undefined;
    return timingSafeEqual(presented, expected) ? handle : undefined;
  }

  private mac(scope: HandleScope, handle: string): string {
    // Newline-separated, handle last: tenant, shape and agent cannot contain one, so no field can
    // be shifted into its neighbour.
    return createHmac("sha256", this.key)
      .update([scope.tenantId, scope.shape, scope.agentId, handle].join("\n"))
      .digest("base64url");
  }
}
