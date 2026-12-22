import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWTVerifyGetKey } from "jose";
import { JwtAuthenticator, type JwtAuthenticatorOptions } from "../src/index.js";

export interface MintOptions {
  tenantId?: string;
  subject?: string;
  /** jose time span ("5m") or an absolute NumericDate in seconds. */
  expiresIn?: string | number;
  scope?: string;
  claims?: Record<string, unknown>;
}

/**
 * An in-process identity provider for tests: real ES256 keys and real signatures, no network.
 * Lets server tests exercise the production verification path without importing the JWT library
 * themselves (I-1: `jose` stays inside `packages/auth`).
 */
export class TestIssuer {
  private constructor(
    readonly issuer: string,
    readonly audience: string,
    readonly keys: JWTVerifyGetKey,
    private readonly privateKey: CryptoKey,
  ) {}

  static async create(
    options: { issuer?: string; audience?: string } = {},
  ): Promise<TestIssuer> {
    const { publicKey, privateKey } = await generateKeyPair("ES256");
    const jwk = { ...(await exportJWK(publicKey)), kid: "test-key", alg: "ES256", use: "sig" };
    return new TestIssuer(
      options.issuer ?? "https://idp.test/",
      options.audience ?? "lap-agent-api",
      createLocalJWKSet({ keys: [jwk] }),
      privateKey,
    );
  }

  /** A verifier trusting this issuer's key. Pass overrides to vary the policy under test. */
  authenticator(overrides: Partial<JwtAuthenticatorOptions> = {}): JwtAuthenticator {
    return new JwtAuthenticator({
      issuer: this.issuer, audience: this.audience, keys: this.keys, ...overrides,
    });
  }

  mint(options: MintOptions = {}): Promise<string> {
    return new SignJWT({
      tenant_id: options.tenantId ?? "11111111-1111-7111-8111-111111111111",
      ...(options.scope === undefined ? {} : { scope: options.scope }),
      ...options.claims,
    })
      .setProtectedHeader({ alg: "ES256", kid: "test-key" })
      .setIssuer(this.issuer)
      .setAudience(this.audience)
      .setSubject(options.subject ?? "user-1")
      .setIssuedAt()
      .setExpirationTime(options.expiresIn ?? "5m")
      .sign(this.privateKey);
  }
}
