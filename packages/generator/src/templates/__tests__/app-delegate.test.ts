/**
 * A mobile agent's delegated sign-in, in a generated application.
 *
 * MobileAI's server, having verified a person's e-mail, asks the generated
 * backend for a session for that person (`POST /api/chat/delegate`) with a
 * statement signed by `MOBILE_BRIDGE_SECRET`. These hold the decision in
 * `backend/src/common/app-delegate.ts`, that it agrees byte for byte with what
 * MobileAI signs, and that each piece reaches a generated application.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  delegate,
  mobileBridgeSecret,
  ReplayGuard,
  signedSessionCookie,
  type DelegatePorts,
} from "../../../templates/tanstack-start-nestjs/backend/src/common/app-delegate";

const TEMPLATES = resolve(__dirname, "../../../templates");
const GENERATOR = resolve(__dirname, "../../generators/tanstack-start-nestjs/nestjs-backend.generator.ts");
const read = (path: string): string => readFileSync(resolve(TEMPLATES, path), "utf8");

const SECRET = "mobile-fixture-secret-0123456789abcdef0123";
const env = { MOBILE_BRIDGE_SECRET: SECRET };
const NOW = 4_102_444_800_000 - 60_000;

/**
 * Signed by MobileAI's `signStatement` (services/service-gateway/src/connectors/
 * appwithai/products.ts) with this secret, `aud: app-delegate`, `sub:
 * ada@example.com`, `exp` 4102444800 and `jti` fixture-jti-app-0001. Re-pin only
 * after re-signing there.
 */
const MOBILEAI_FIXTURE =
  "eyJhdWQiOiJhcHAtZGVsZWdhdGUiLCJzdWIiOiJhZGFAZXhhbXBsZS5jb20iLCJleHAiOjQxMDI0NDQ4MDAsImp0aSI6ImZpeHR1cmUtanRpLWFwcC0wMDAxIn0" +
  ".4K8O6JqlOntVz07ES99ubecBjWDbtKkO4Be5ByQMAYw";

const encoder = new TextEncoder();
const b64url = (bytes: Uint8Array | string) =>
  Buffer.from(bytes).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function sign(secret: string, claims: Record<string, unknown>): Promise<string> {
  const body = b64url(
    JSON.stringify({ aud: "app-delegate", sub: "ada@example.com", exp: Math.floor(NOW / 1000) + 60, ...claims })
  );
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return `${body}.${b64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(body))))}`;
}

let jti = 0;
const fresh = (claims: Record<string, unknown> = {}) => sign(SECRET, { jti: `t-${++jti}`, ...claims });

interface Account {
  id: string;
  sysUserId?: string;
  active: boolean;
}

function ports(accounts: Record<string, Account> = { "ada@example.com": { id: "u-ada", sysUserId: "s-ada", active: true } }) {
  const sessions: string[] = [];
  const asked: string[] = [];
  const value: DelegatePorts = {
    async findUser(email) {
      asked.push(email);
      const account = accounts[email];
      return account ? { id: account.id, sysUserId: account.sysUserId ?? null } : null;
    },
    async isActive(user) {
      return Object.values(accounts).some((a) => a.id === user.id && a.active);
    },
    async createSession(userId) {
      sessions.push(userId);
      return { token: `tok-${sessions.length}`, expiresAt: new Date(NOW + 86_400_000) };
    },
    async cookie() {
      return { name: "crm_app.session_token", attributes: { path: "/", httpOnly: true, sameSite: "lax" }, secret: "auth-secret" };
    },
  };
  return { ports: value, sessions, asked };
}

const run = async (body: unknown, p = ports(), guard = new ReplayGuard(), e: Record<string, string | undefined> = env) =>
  delegate({ body, ports: p.ports, guard, env: e, now: NOW });

describe("the route exists only with its own secret", () => {
  it("answers 404 without MOBILE_BRIDGE_SECRET, or with one under 32 characters", async () => {
    const p = ports();
    expect((await run({ assertion: MOBILEAI_FIXTURE }, p, new ReplayGuard(), {})).status).toBe(404);
    expect((await run({ assertion: MOBILEAI_FIXTURE }, p, new ReplayGuard(), { MOBILE_BRIDGE_SECRET: "short" })).status).toBe(404);
    expect(p.asked).toEqual([]);
  });

  it("refuses to run when it is the same as CHAT_BRIDGE_SECRET (one secret per caller)", () => {
    expect(mobileBridgeSecret({ MOBILE_BRIDGE_SECRET: SECRET, CHAT_BRIDGE_SECRET: SECRET })).toBeNull();
    expect(mobileBridgeSecret({ MOBILE_BRIDGE_SECRET: SECRET, CHAT_BRIDGE_SECRET: `${SECRET}-other` })).toBe(SECRET);
  });
});

describe("a statement MobileAI signed", () => {
  it("is accepted, byte for byte, and opens a session for that person", async () => {
    const p = ports();
    const answer = await run({ assertion: MOBILEAI_FIXTURE }, p);
    expect(answer.status).toBe(200);
    expect(answer.userId).toBe("u-ada");
    expect(p.sessions).toEqual(["u-ada"]);
    expect(answer.body.expiresAt).toBe(NOW + 86_400_000);
    const [cookie] = answer.body.setCookie as string[];
    expect(cookie).toMatch(/^crm_app\.session_token=tok-1\.[^;]+; Path=\/; HttpOnly; SameSite=Lax$/);
  });

  it("is accepted once: a replay is refused", async () => {
    const guard = new ReplayGuard();
    expect((await run({ assertion: MOBILEAI_FIXTURE }, ports(), guard)).status).toBe(200);
    const again = ports();
    expect((await run({ assertion: MOBILEAI_FIXTURE }, again, guard)).status).toBe(401);
    expect(again.sessions).toEqual([]);
  });
});

describe("what is refused", () => {
  it.each([
    ["signed with another secret", () => sign(`${SECRET}-wrong`, { jti: "w" })],
    ["signed with CHAT_BRIDGE_SECRET's audience", () => fresh({ aud: "report-delegate" })],
    ["the assistant's bridge header", () => fresh({ aud: "bridge" })],
    ["expired", () => fresh({ exp: Math.floor(NOW / 1000) - 1 })],
    ["living longer than five minutes", () => fresh({ exp: Math.floor(NOW / 1000) + 3600 })],
    ["without a jti", () => sign(SECRET, {})],
    ["tampered", async () => `${(await fresh()).slice(0, -2)}AA`],
  ])("a statement %s → 401, and no lookup", async (_name, make) => {
    const p = ports();
    const answer = await run({ assertion: await make() }, p);
    expect(answer.status).toBe(401);
    expect(p.asked).toEqual([]);
    expect(p.sessions).toEqual([]);
  });

  it("a body with no assertion → 401", async () => {
    expect((await run({})).status).toBe(401);
    expect((await run(null)).status).toBe(401);
  });

  it("never creates an account: an unknown person and a deactivated one get the same 403", async () => {
    const accounts = { "bob@example.com": { id: "u-bob", active: false } };
    const unknown = ports(accounts);
    const a = await run({ assertion: await fresh() }, unknown);
    const deactivated = ports(accounts);
    const b = await run({ assertion: await fresh({ sub: "bob@example.com" }) }, deactivated);
    expect(a.status).toBe(403);
    expect(b).toEqual(a);
    expect([...unknown.sessions, ...deactivated.sessions]).toEqual([]);
  });

  it("matches the e-mail case-insensitively, as Better Auth stores it", async () => {
    const p = ports();
    expect((await run({ assertion: await fresh({ sub: "Ada@Example.COM" }) }, p)).status).toBe(200);
    expect(p.asked).toEqual(["ada@example.com"]);
  });
});

describe("the session cookie", () => {
  it("is signed as Better Auth signs its own: <token>.<base64 HMAC>, URI-encoded", async () => {
    const cookie = await signedSessionCookie("x.session_token", "abc", "auth-secret", { secure: true });
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode("auth-secret"),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const mac = Buffer.from(await crypto.subtle.sign("HMAC", key, encoder.encode("abc"))).toString("base64");
    expect(cookie).toBe(`x.session_token=${encodeURIComponent(`abc.${mac}`)}; Path=/; HttpOnly; Secure; SameSite=Lax`);
  });
});

describe("it reaches a generated application", () => {
  it("the module is copied by name and the controller written", () => {
    const generator = readFileSync(GENERATOR, "utf8");
    expect(generator).toContain('"src/common/app-delegate.ts"');
    expect(generator).toContain('"src/modules/auth/delegate.controller.ts.hbs"');
  });

  it("the auth module registers the controller, public, at /api/chat/delegate", () => {
    expect(read("tanstack-start-nestjs/backend/src/modules/auth/auth.module.ts.hbs")).toMatch(
      /controllers: \[AuthController, DelegateController\]/
    );
    const controller = read("tanstack-start-nestjs/backend/src/modules/auth/delegate.controller.ts.hbs");
    expect(controller).toContain("@Controller('chat')");
    expect(controller).toMatch(/@Post\('delegate'\)\s*@Public\(\)/);
    expect(controller).toContain("from '../../common/app-delegate'");
  });

  it("the .env example documents MOBILE_BRIDGE_SECRET, empty", () => {
    expect(read("tanstack-start-nestjs/backend/.env.example.hbs")).toMatch(/^MOBILE_BRIDGE_SECRET=$/m);
  });
});
