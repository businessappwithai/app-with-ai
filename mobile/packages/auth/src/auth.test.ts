import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import {
  SignJWT, createLocalJWKSet, exportJWK, exportSPKI, generateKeyPair, type JWK,
} from "jose";
import { FixedClock } from "@lap/shared-kernel";
import { TEST_TENANT } from "@lap/agent-domain/testing";
import {
  DevHeaderAuthenticator, JwtAuthenticator, bearerToken, createAuthenticator, loadAuthConfig,
  remoteKeys,
} from "./index.js";

const ISSUER = "https://idp.example.com/";
const AUDIENCE = "lap-agent-api";
const OTHER_TENANT = "99999999-9999-7999-8999-999999999999";

interface Signer { key: CryptoKey; jwk: JWK }

async function newSigner(alg = "ES256", kid = "k1"): Promise<Signer> {
  const { publicKey, privateKey } = await generateKeyPair(alg);
  return { key: privateKey, jwk: { ...(await exportJWK(publicKey)), kid, alg, use: "sig" } };
}

interface MintOptions {
  alg?: string; kid?: string; issuer?: string; audience?: string; subject?: string | null;
  expiresIn?: string | number; notBefore?: string | number; issuedAt?: number;
  claims?: Record<string, unknown>;
}

async function mint(signer: Signer, o: MintOptions = {}): Promise<string> {
  let jwt = new SignJWT({ tenant_id: TEST_TENANT, ...o.claims })
    .setProtectedHeader({ alg: o.alg ?? "ES256", kid: o.kid ?? "k1" })
    .setIssuer(o.issuer ?? ISSUER)
    .setAudience(o.audience ?? AUDIENCE)
    .setIssuedAt(o.issuedAt)
    .setExpirationTime(o.expiresIn ?? "5m");
  if (o.subject !== null) jwt = jwt.setSubject(o.subject ?? "user-42");
  if (o.notBefore !== undefined) jwt = jwt.setNotBefore(o.notBefore);
  return jwt.sign(signer.key);
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

async function setup(options: Partial<ConstructorParameters<typeof JwtAuthenticator>[0]> = {}) {
  const signer = await newSigner();
  const auth = new JwtAuthenticator({
    issuer: ISSUER,
    audience: AUDIENCE,
    keys: createLocalJWKSet({ keys: [signer.jwk] }),
    ...options,
  });
  return { signer, auth };
}

describe("bearerToken", () => {
  it("accepts the scheme in any case and rejects everything else", () => {
    expect(bearerToken({ authorization: "Bearer abc.def.ghi" })).toBe("abc.def.ghi");
    expect(bearerToken({ authorization: "bearer abc.def.ghi" })).toBe("abc.def.ghi");
    expect(bearerToken({ authorization: "Basic dXNlcjpwYXNz" })).toBeUndefined();
    expect(bearerToken({ authorization: "Bearer" })).toBeUndefined();
    expect(bearerToken({ authorization: "Bearer a b" })).toBeUndefined();
    expect(bearerToken({})).toBeUndefined();
  });

  it("treats more than one Authorization value as no credential", () => {
    expect(bearerToken({ authorization: ["Bearer a.b.c", "Bearer d.e.f"] })).toBeUndefined();
    expect(bearerToken({ authorization: ["Bearer a.b.c"] })).toBe("a.b.c");
  });
});

describe("JwtAuthenticator", () => {
  it("turns a valid token into a verified identity", async () => {
    const { signer, auth } = await setup();
    const token = await mint(signer, { claims: { scope: "read:memory write:memory" } });

    const result = await auth.authenticate(bearer(token));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.tenantId).toBe(TEST_TENANT);
    expect(result.value.subjectId).toBe("user-42");
    expect(result.value.scopes).toEqual(["read:memory", "write:memory"]);
    expect(Date.parse(result.value.expiresAt)).toBeGreaterThan(Date.now());
  });

  // ADR-0014: the e-mail is what AppWithAI is asked to act as — only a verified one is carried.
  it.each([
    ["verified", { email: "Jane@Acme.com", email_verified: true }, "jane@acme.com"],
    ["unverified", { email: "jane@acme.com", email_verified: false }, undefined],
    ["verified as a string", { email: "jane@acme.com", email_verified: "true" }, undefined],
    ["missing email_verified", { email: "jane@acme.com" }, undefined],
    ["not an address", { email: "jane", email_verified: true }, undefined],
  ])("carries the e-mail only when it is verified (%s)", async (_name, claims, expected) => {
    const { signer, auth } = await setup();
    const result = await auth.authenticate(bearer(await mint(signer, { claims })));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.email).toBe(expected);
  });

  it("reads scopes from an `scp` array and a custom tenant claim", async () => {
    const { signer, auth } = await setup({ tenantClaim: "https://example.com/tenant" });
    const token = await mint(signer, {
      claims: { tenant_id: undefined, "https://example.com/tenant": OTHER_TENANT, scp: ["a", "b"] },
    });
    const result = await auth.authenticate(bearer(token));
    expect(result.ok && result.value.tenantId).toBe(OTHER_TENANT);
    expect(result.ok && result.value.scopes).toEqual(["a", "b"]);
  });

  it("ignores any tenant the caller asserts outside the token", async () => {
    const { signer, auth } = await setup();
    const result = await auth.authenticate({
      ...bearer(await mint(signer)), "x-tenant-id": OTHER_TENANT,
    });
    expect(result.ok && result.value.tenantId).toBe(TEST_TENANT);
  });

  it("is unauthorized with no credential", async () => {
    const { auth } = await setup();
    const result = await auth.authenticate({});
    expect(!result.ok && result.error).toMatchObject({ kind: "unauthorized", invariant: "I-7" });
  });

  describe("rejects as unauthorized", () => {
    const cases: [string, (s: Signer) => Promise<string>, RegExp][] = [
      ["an expired token", (s) => mint(s, { expiresIn: Math.floor(Date.now() / 1000) - 3600 }), /EXPIRED|CLAIM/],
      ["a token that is not yet valid", (s) => mint(s, { notBefore: Math.floor(Date.now() / 1000) + 3600 }), /CLAIM/],
      ["a wrong issuer", (s) => mint(s, { issuer: "https://evil.example.com/" }), /CLAIM/],
      ["a wrong audience", (s) => mint(s, { audience: "someone-else" }), /CLAIM/],
      ["a token with no subject", (s) => mint(s, { subject: null }), /CLAIM/],
      ["an unknown key id", (s) => mint(s, { kid: "rotated-away" }), /NO_MATCHING_KEY/],
    ];
    it.each(cases)("%s", async (_name, make, code) => {
      const { signer, auth } = await setup();
      const result = await auth.authenticate(bearer(await make(signer)));
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error.kind).toBe("unauthorized");
      expect(result.error.message).toMatch(code);
    });

    it("a token signed by a different key", async () => {
      const { auth } = await setup();
      const attacker = await newSigner("ES256", "k1");
      const result = await auth.authenticate(bearer(await mint(attacker)));
      expect(!result.ok && result.error.kind).toBe("unauthorized");
    });

    it("a tampered payload", async () => {
      const { signer, auth } = await setup();
      const [h, , s] = (await mint(signer)).split(".");
      const forged = Buffer.from(JSON.stringify({
        tenant_id: OTHER_TENANT, sub: "admin", iss: ISSUER, aud: AUDIENCE,
        exp: Math.floor(Date.now() / 1000) + 600,
      })).toString("base64url");
      const result = await auth.authenticate(bearer(`${h}.${forged}.${s}`));
      expect(!result.ok && result.error.kind).toBe("unauthorized");
    });

    it("garbage that is not a JWT", async () => {
      const { auth } = await setup();
      const result = await auth.authenticate(bearer("not.a.jwt"));
      expect(!result.ok && result.error.kind).toBe("unauthorized");
    });

    it.each([
      ["missing", {}],
      ["not a uuid", { tenant_id: "acme" }],
      ["not a string", { tenant_id: 42 }],
    ])("a tenant claim that is %s", async (_name, claims) => {
      const { signer, auth } = await setup();
      const token = await mint(signer, { claims: { tenant_id: undefined, ...claims } });
      const result = await auth.authenticate(bearer(token));
      expect(!result.ok && result.error).toMatchObject({ kind: "unauthorized", invariant: "I-7" });
    });
  });

  describe("algorithm confusion", () => {
    it("rejects `alg: none`", async () => {
      const { auth } = await setup();
      const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
      const token = `${enc({ alg: "none", typ: "JWT" })}.${enc({
        tenant_id: TEST_TENANT, sub: "admin", iss: ISSUER, aud: AUDIENCE,
        exp: Math.floor(Date.now() / 1000) + 600,
      })}.`;
      const result = await auth.authenticate(bearer(token));
      expect(!result.ok && result.error.kind).toBe("unauthorized");
    });

    it("rejects an HS256 token keyed with the public key as the secret", async () => {
      const { publicKey } = await generateKeyPair("RS256");
      const spki = await exportSPKI(publicKey);
      const rsa = await newSigner("RS256");
      const auth = new JwtAuthenticator({
        issuer: ISSUER, audience: AUDIENCE, keys: createLocalJWKSet({ keys: [rsa.jwk] }),
        algorithms: ["RS256"],
      });
      const forged = await new SignJWT({ tenant_id: TEST_TENANT })
        .setProtectedHeader({ alg: "HS256", kid: "k1" })
        .setIssuer(ISSUER).setAudience(AUDIENCE).setSubject("admin").setExpirationTime("5m")
        .sign(new TextEncoder().encode(spki));
      const result = await auth.authenticate(bearer(forged));
      expect(!result.ok && result.error.kind).toBe("unauthorized");
    });

    it("rejects a validly signed token whose algorithm is not on the allow-list", async () => {
      const rsa = await newSigner("RS256");
      const auth = new JwtAuthenticator({
        issuer: ISSUER, audience: AUDIENCE, keys: createLocalJWKSet({ keys: [rsa.jwk] }),
        algorithms: ["ES256"],
      });
      const result = await auth.authenticate(bearer(await mint(rsa, { alg: "RS256" })));
      expect(!result.ok && result.error.message).toMatch(/ALG_NOT_ALLOWED/);
    });
  });

  it("tolerates small clock skew but not a large one", async () => {
    const { signer, auth } = await setup({ clockToleranceS: 5 });
    const now = Math.floor(Date.now() / 1000);
    expect((await auth.authenticate(bearer(await mint(signer, { expiresIn: now - 2 })))).ok).toBe(true);
    expect((await auth.authenticate(bearer(await mint(signer, { expiresIn: now - 60 })))).ok).toBe(false);
  });

  it("can refuse tokens that live too long", async () => {
    const { signer, auth } = await setup({ maxTokenAgeS: 600 });
    const now = Math.floor(Date.now() / 1000);
    expect((await auth.authenticate(bearer(await mint(signer, { issuedAt: now })))).ok).toBe(true);
    const stale = await mint(signer, { issuedAt: now - 7200, expiresIn: now + 600 });
    const result = await auth.authenticate(bearer(stale));
    expect(!result.ok && result.error.kind).toBe("unauthorized");
  });

  it("never puts the token in an error message", async () => {
    const { signer, auth } = await setup();
    const token = await mint(signer, { audience: "nope" });
    const result = await auth.authenticate(bearer(token));
    expect(!result.ok && result.error.message).not.toContain(token.slice(10, 40));
  });
});

describe("JwtAuthenticator against a remote JWKS", () => {
  let server: Server | undefined;
  afterEach(async () => {
    if (server) await new Promise((r) => server?.close(r));
    server = undefined;
  });

  async function jwksServer(handler: (url: string) => { status: number; body: string }): Promise<string> {
    server = createServer((req, res) => {
      const { status, body } = handler(req.url ?? "/");
      res.writeHead(status, { "content-type": "application/json" }).end(body);
    });
    await new Promise<void>((r) => server?.listen(0, "127.0.0.1", r));
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    return `http://127.0.0.1:${port}/jwks.json`;
  }

  it("fetches keys over HTTP and verifies", async () => {
    const signer = await newSigner();
    const url = await jwksServer(() => ({ status: 200, body: JSON.stringify({ keys: [signer.jwk] }) }));
    const auth = new JwtAuthenticator({ issuer: ISSUER, audience: AUDIENCE, keys: remoteKeys(url) });
    const result = await auth.authenticate(bearer(await mint(signer)));
    expect(result.ok).toBe(true);
  });

  it("reports an issuer that answers 500 as unavailable, not as a bad token (I-9)", async () => {
    const signer = await newSigner();
    const url = await jwksServer(() => ({ status: 500, body: "boom" }));
    const auth = new JwtAuthenticator({ issuer: ISSUER, audience: AUDIENCE, keys: remoteKeys(url) });
    const result = await auth.authenticate(bearer(await mint(signer)));
    expect(!result.ok && result.error).toMatchObject({ kind: "unavailable", invariant: "I-9" });
  });

  it("reports an unreachable issuer as unavailable", async () => {
    const signer = await newSigner();
    // Port 9 (discard) on loopback refuses the connection promptly.
    const auth = new JwtAuthenticator({
      issuer: ISSUER, audience: AUDIENCE, keys: remoteKeys("http://127.0.0.1:9/jwks.json", { timeoutMs: 500 }),
    });
    const result = await auth.authenticate(bearer(await mint(signer)));
    expect(!result.ok && result.error.kind).toBe("unavailable");
  });

  it("reports a JWKS document that is not a key set as unavailable", async () => {
    const signer = await newSigner();
    const url = await jwksServer(() => ({ status: 200, body: "{\"nope\":true}" }));
    const auth = new JwtAuthenticator({ issuer: ISSUER, audience: AUDIENCE, keys: remoteKeys(url) });
    const result = await auth.authenticate(bearer(await mint(signer)));
    expect(!result.ok && result.error.kind).toBe("unavailable");
  });
});

describe("DevHeaderAuthenticator", () => {
  const clock = new FixedClock(new Date("2026-11-30T00:00:00.000Z"));

  it("accepts a uuid tenant header", async () => {
    const result = await new DevHeaderAuthenticator(clock).authenticate({ "x-tenant-id": TEST_TENANT });
    expect(result).toEqual({
      ok: true,
      value: {
        tenantId: TEST_TENANT, subjectId: "dev", scopes: [], expiresAt: "2026-11-30T01:00:00.000Z",
      },
    });
  });

  it("takes a well-formed x-user-email and ignores anything else (ADR-0014)", async () => {
    const dev = new DevHeaderAuthenticator(clock);
    const named = await dev.authenticate({ "x-tenant-id": TEST_TENANT, "x-user-email": "Jo@Acme.com" });
    const junk = await dev.authenticate({ "x-tenant-id": TEST_TENANT, "x-user-email": "not mail" });
    expect(named.ok && named.value.email).toBe("jo@acme.com");
    expect(junk.ok && junk.value.email).toBeUndefined();
  });

  it.each([[undefined], ["acme"], [["a", "b"]]])("rejects %j", async (value) => {
    const result = await new DevHeaderAuthenticator(clock).authenticate({ "x-tenant-id": value });
    expect(!result.ok && result.error).toMatchObject({ kind: "unauthorized", invariant: "I-7" });
  });
});

describe("loadAuthConfig / createAuthenticator", () => {
  const OIDC = {
    AUTH_MODE: "oidc", AUTH_ISSUER: ISSUER, AUTH_AUDIENCE: AUDIENCE,
    AUTH_JWKS_URL: "https://idp.example.com/.well-known/jwks.json",
  };

  it("has no default mode: an unconfigured deployment fails to start", () => {
    expect(() => loadAuthConfig({})).toThrowError(/AUTH_MODE must be set/);
    expect(() => loadAuthConfig({ AUTH_MODE: "off" })).toThrowError(/AUTH_MODE must be set/);
  });

  it("refuses the self-asserted dev mode in production", () => {
    expect(() => loadAuthConfig({ AUTH_MODE: "dev", NODE_ENV: "production" }))
      .toThrowError(/refused when NODE_ENV=production/);
    expect(loadAuthConfig({ AUTH_MODE: "dev", NODE_ENV: "development" })).toEqual({ mode: "dev" });
  });

  it("requires issuer, audience and jwks url in oidc mode", () => {
    expect(() => loadAuthConfig({ AUTH_MODE: "oidc" })).toThrowError(/AUTH_ISSUER|issuer/);
    const cfg = loadAuthConfig(OIDC);
    expect(cfg).toMatchObject({
      mode: "oidc", tenantClaim: "tenant_id", algorithms: ["ES256", "RS256"], clockToleranceS: 5,
    });
  });

  it("treats empty values, as shipped in .env.example, as unset", () => {
    expect(loadAuthConfig({
      ...OIDC, AUTH_TENANT_CLAIM: "", AUTH_ALGORITHMS: "", AUTH_MAX_TOKEN_AGE_S: "",
      AUTH_CLOCK_TOLERANCE_S: "", NODE_ENV: "",
    })).toMatchObject({ tenantClaim: "tenant_id", algorithms: ["ES256", "RS256"], clockToleranceS: 5 });
    expect(() => loadAuthConfig({ AUTH_MODE: "" })).toThrowError(/AUTH_MODE must be set/);
  });

  it("never allows an HMAC or unsigned algorithm", () => {
    for (const alg of ["HS256", "none", "HS512"]) {
      expect(() => loadAuthConfig({ ...OIDC, AUTH_ALGORITHMS: alg })).toThrowError(/invalid authentication/);
    }
    expect(loadAuthConfig({ ...OIDC, AUTH_ALGORITHMS: "ES256, EdDSA" })).toMatchObject({
      algorithms: ["ES256", "EdDSA"],
    });
  });

  it("builds the matching authenticator", async () => {
    const dev = createAuthenticator(loadAuthConfig({ AUTH_MODE: "dev" }));
    expect((await dev.authenticate({ "x-tenant-id": TEST_TENANT })).ok).toBe(true);
    const jwt = createAuthenticator(loadAuthConfig(OIDC));
    expect((await jwt.authenticate({ "x-tenant-id": TEST_TENANT })).ok).toBe(false);
  });
});
