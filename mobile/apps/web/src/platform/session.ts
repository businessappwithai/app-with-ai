import { AppError, isUuid, type AccessTokenProvider } from "@lap/agent-domain";

/**
 * Part II §89 — who is using this device, as far as the device needs to know.
 *
 * The tenant selects which local data to open and which shapes to ask for. It is read from the
 * access token's payload WITHOUT verifying the signature: the device cannot hold the issuer's keys
 * as a trust anchor it can rely on against its own user, and it does not need to. The server
 * verifies the same token on every request (ADR-0010), so a token edited to claim another tenant is
 * refused there. Nothing here is a security decision.
 */
export function decodeJwtPayload(token: string): Record<string, unknown> {
  const parts = token.split(".");
  const body = parts[1];
  if (parts.length !== 3 || body === undefined || body === "") {
    throw AppError.of("unauthorized", "the access token is not a JWT");
  }
  try {
    const padded = body.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(body.length / 4) * 4, "=");
    const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("not an object");
    return parsed as Record<string, unknown>;
  } catch {
    throw AppError.of("unauthorized", "the access token payload is unreadable");
  }
}

export function tenantFromToken(token: string, claim: string): string {
  const value = decodeJwtPayload(token)[claim];
  if (typeof value !== "string" || !isUuid(value)) {
    throw AppError.of("unauthorized", `the access token has no valid ${claim} claim`);
  }
  return value;
}

export interface NativeAuthEvent { kind: "signed_in" | "error"; text: string }

/** What the Android shell offers for signing in; see `nativeAuth` in nativeBridge.ts. */
export interface NativeAuth {
  signedIn(): boolean;
  startSignIn(): boolean;
  accessToken: AccessTokenProvider;
  signOut(): Promise<void>;
  onEvent(handler: (event: NativeAuthEvent) => void): () => void;
}

/**
 * `cancel` is offered only while waiting for the browser: the person may have closed the tab, or the
 * redirect may never arrive, and a disabled button with no way back is a dead end.
 */
export type SignInPrompt = (state: {
  error?: string; busy: boolean; start: () => void; cancel?: () => void;
}) => void;

/**
 * Resolves with a usable access token, prompting for sign-in when there is none. The prompt is a
 * callback so this stays free of the DOM and can be tested: it is called again each time the state
 * changes (waiting, failed), and `start` begins another attempt.
 */
export async function ensureSignedIn(auth: NativeAuth, prompt: SignInPrompt): Promise<string> {
  // "Try again" is itself the user's request to sign in: it starts the next attempt directly
  // instead of returning to a screen that asks them to press the same button again.
  let startNow = false;
  for (;;) {
    if (auth.signedIn()) {
      const token = await auth.accessToken();
      if (token !== undefined) return token;
      // Signed in but the issuer is unreachable and nothing is cached: say so rather than spin.
      prompt({ error: "Can't reach the sign-in service. Check your connection and try again.", busy: false, start: () => undefined });
      await new Promise<void>((resolve) => {
        prompt({ error: "Can't reach the sign-in service. Check your connection and try again.", busy: false, start: resolve });
      });
      continue;
    }

    const outcome = await new Promise<NativeAuthEvent | { kind: "cancelled" }>((resolve) => {
      const stop = auth.onEvent((event) => { stop(); resolve(event); });
      const start = (): void => {
        prompt({ busy: true, start: () => undefined, cancel: () => { stop(); resolve({ kind: "cancelled" }); } });
        if (!auth.startSignIn()) {
          stop();
          resolve({ kind: "error", text: "Sign-in is not available on this device." });
        }
      };
      if (startNow) start();
      else prompt({ busy: false, start });
    });
    startNow = false;
    // Back to the first screen with no error: starting over is not a failure. If the browser
    // finishes anyway, the next pass sees `signedIn()` and carries on.
    if (outcome.kind === "cancelled") continue;
    if (outcome.kind === "error") {
      await new Promise<void>((resolve) => {
        prompt({ error: outcome.text === "" ? "Sign-in failed." : `Sign-in failed: ${outcome.text}.`, busy: false, start: resolve });
      });
      startNow = true;
    }
  }
}
