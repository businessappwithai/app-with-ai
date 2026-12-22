import {
  AppError, SEALED_PREFIX, err, ok,
  type AuthContext, type DeviceKeyProvider, type FieldCipher, type AuthHeaders, type Authenticator, type Result,
} from "../src/index.js";
import { TEST_TENANT } from "./factories.js";

export function fakeAuthContext(overrides: Partial<AuthContext> = {}): AuthContext {
  return {
    tenantId: TEST_TENANT,
    subjectId: "user-1",
    scopes: [],
    expiresAt: "2999-01-01T00:00:00.000Z",
    ...overrides,
  };
}

/**
 * Maps bearer tokens to identities with no cryptography, so server tests can exercise "who is
 * calling" without minting keys. Unknown or missing tokens are `unauthorized`, as in production.
 */
export class TestAuthenticator implements Authenticator {
  readonly seen: AuthHeaders[] = [];

  constructor(private readonly tokens: ReadonlyMap<string, AuthContext> = new Map()) {}

  async authenticate(headers: AuthHeaders): Promise<Result<AuthContext>> {
    this.seen.push(headers);
    const raw = headers["authorization"];
    const header = Array.isArray(raw) ? raw[0] : raw;
    const token = typeof header === "string" ? /^bearer\s+(\S+)$/i.exec(header)?.[1] : undefined;
    const context = token === undefined ? undefined : this.tokens.get(token);
    return context === undefined
      ? err(AppError.of("unauthorized", "invalid or missing test token", { invariant: "I-7" }))
      : ok(context);
  }
}


/**
 * Reversible and visibly not secret: base64 behind the real envelope prefix, with the AAD checked
 * the way the real cipher checks it. Lets unit tests prove what is sealed and where it is bound.
 */
export class TestFieldCipher implements FieldCipher {
  readonly sealed: string[] = [];
  async seal(plain: string, aad: string): Promise<string> {
    const out = `${SEALED_PREFIX}${Buffer.from(aad).toString("base64")}.${Buffer.from(plain).toString("base64")}`;
    this.sealed.push(out);
    return out;
  }
  async open(stored: string, aad: string): Promise<string> {
    if (!stored.startsWith(SEALED_PREFIX)) return stored;
    const [boundTo, body] = stored.slice(SEALED_PREFIX.length).split(".");
    if (Buffer.from(boundTo ?? "", "base64").toString() !== aad) {
      throw AppError.of("internal", "sealed value does not belong here");
    }
    return Buffer.from(body ?? "", "base64").toString();
  }
}

export class TestDeviceKeyProvider implements DeviceKeyProvider {
  destroyed = false;
  constructor(private readonly key: Uint8Array = new Uint8Array(32).fill(7)) {}
  async dataKey(): Promise<Uint8Array> {
    if (this.destroyed) throw AppError.of("unavailable", "device key destroyed");
    return this.key;
  }
  async destroy(): Promise<void> { this.destroyed = true; }
}
