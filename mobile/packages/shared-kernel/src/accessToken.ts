import { AppError, type AccessTokenProvider } from "@lap/agent-domain";
import { withTimeout } from "./withTimeout.js";

/**
 * Part II §89 — the `Authorization` header for one outgoing request, from the host's token
 * provider. The provider is asked every time because access tokens are short-lived; the platform
 * never caches or stores one (I-12).
 *
 * No provider, or a provider with nothing to give, yields no header: the server decides whether
 * that is acceptable (`AUTH_MODE=dev`) or a 401. A provider that fails or hangs is `unauthorized`,
 * since the request could not be authenticated, and it is bounded (I-9).
 */
export async function bearerHeader(
  provider: AccessTokenProvider | undefined,
  timeoutMs = 2000,
): Promise<Record<string, string>> {
  if (provider === undefined) return {};
  try {
    const token = await withTimeout(provider, timeoutMs, "auth.access_token");
    return token === undefined || token === "" ? {} : { authorization: `Bearer ${token}` };
  } catch (e) {
    throw AppError.of("unauthorized", "could not obtain an access token", {
      invariant: "I-7", cause: e,
    });
  }
}
