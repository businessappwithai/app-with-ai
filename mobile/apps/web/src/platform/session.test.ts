import { describe, expect, it, vi } from "vitest";
import { parseTokenAnswer } from "./nativeBridge.js";
import {
  decodeJwtPayload, ensureSignedIn, tenantFromToken, type NativeAuth, type NativeAuthEvent, type SignInPrompt,
} from "./session.js";

const TENANT = "11111111-1111-7111-8111-111111111111";
const b64url = (o: unknown) => Buffer.from(JSON.stringify(o), "utf8").toString("base64url");
const jwt = (payload: unknown) => `${b64url({ alg: "ES256" })}.${b64url(payload)}.sig`;

describe("reading the tenant from a token", () => {
  it("reads the configured claim", () => {
    expect(tenantFromToken(jwt({ tenant_id: TENANT }), "tenant_id")).toBe(TENANT);
    expect(tenantFromToken(jwt({ "https://lap/tenant": TENANT }), "https://lap/tenant")).toBe(TENANT);
  });

  it.each([
    ["a missing claim", jwt({ sub: "u" })],
    ["a claim that is not a uuid", jwt({ tenant_id: "acme" })],
    ["a claim that is not a string", jwt({ tenant_id: 7 })],
    ["something that is not a JWT", "not-a-token"],
    ["a payload that is not JSON", `a.${btoa("{nope")}.c`],
    ["a payload that is an array", jwt([1])],
  ])("refuses %s", (_name, token) => {
    expect(() => tenantFromToken(token, "tenant_id")).toThrowError(/token/);
  });

  it("decodes url-safe base64 with the padding removed", () => {
    expect(decodeJwtPayload(jwt({ note: "ü??>>" }))["note"]).toBe("ü??>>");
  });
});

describe("the token answer from the shell", () => {
  it("accepts only a well-formed token", () => {
    expect(parseTokenAnswer(JSON.stringify({ status: "token", token: "abc" }))).toBe("abc");
    for (const bad of [
      JSON.stringify({ status: "signed_out" }), JSON.stringify({ status: "unavailable" }),
      JSON.stringify({ status: "token", token: "" }), JSON.stringify({ status: "token" }),
      "ok", "", "{",
    ]) expect(parseTokenAnswer(bad), bad).toBeUndefined();
  });
});

describe("ensureSignedIn", () => {
  function fakeAuth(opts: { signedIn: boolean; token?: string | undefined; startOk?: boolean }) {
    let handler: ((e: NativeAuthEvent) => void) | undefined;
    const state = { signedIn: opts.signedIn };
    const auth: NativeAuth = {
      signedIn: () => state.signedIn,
      startSignIn: vi.fn(() => opts.startOk ?? true),
      accessToken: async () => opts.token,
      signOut: async () => undefined,
      onEvent: (h) => { handler = h; return () => { handler = undefined; }; },
    };
    return { auth, state, emit: (e: NativeAuthEvent) => handler?.(e) };
  }

  it("returns the token without prompting when already signed in", async () => {
    const prompt = vi.fn();
    const { auth } = fakeAuth({ signedIn: true, token: "t1" });
    expect(await ensureSignedIn(auth, prompt)).toBe("t1");
    expect(prompt).not.toHaveBeenCalled();
  });

  it("prompts, starts sign-in on request and returns the token once signed in", async () => {
    const calls: Parameters<SignInPrompt>[0][] = [];
    const { auth, state, emit } = fakeAuth({ signedIn: false, token: "t2" });
    const done = ensureSignedIn(auth, (s) => { calls.push(s); });
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ busy: false });
    expect(calls[0]?.error).toBeUndefined();

    calls[0]?.start();
    expect(auth.startSignIn).toHaveBeenCalledOnce();
    expect(calls[1]).toMatchObject({ busy: true });

    state.signedIn = true;
    emit({ kind: "signed_in", text: "" });
    expect(await done).toBe("t2");
  });

  it("shows the reason and offers another try when sign-in fails", async () => {
    const calls: Parameters<SignInPrompt>[0][] = [];
    const { auth, state, emit } = fakeAuth({ signedIn: false, token: "t3" });
    const done = ensureSignedIn(auth, (s) => { calls.push(s); });
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0]?.start();
    emit({ kind: "error", text: "access_denied" });
    await vi.waitFor(() => expect(calls.at(-1)?.error).toContain("access_denied"));
    expect(calls.at(-1)?.busy).toBe(false);

    calls.at(-1)?.start();                       // "Try again" begins the next attempt itself
    await vi.waitFor(() => expect(auth.startSignIn).toHaveBeenCalledTimes(2));
    expect(calls.at(-1)).toMatchObject({ busy: true });
    state.signedIn = true;
    emit({ kind: "signed_in", text: "" });
    expect(await done).toBe("t3");
  });

  it("reports when the shell cannot open a browser, instead of waiting forever", async () => {
    const calls: Parameters<SignInPrompt>[0][] = [];
    const { auth } = fakeAuth({ signedIn: false, startOk: false });
    void ensureSignedIn(auth, (s) => { calls.push(s); });
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0]?.start();
    await vi.waitFor(() => expect(calls.at(-1)?.error).toContain("not available"));
  });

  it("does not spin when signed in but the issuer is unreachable", async () => {
    const calls: Parameters<SignInPrompt>[0][] = [];
    const { auth } = fakeAuth({ signedIn: true, token: undefined });
    void ensureSignedIn(auth, (s) => { calls.push(s); });
    await vi.waitFor(() => expect(calls.length).toBeGreaterThan(0));
    expect(calls.at(-1)?.error).toContain("connection");
  });
});

describe("starting over while waiting for the browser", () => {
  it("offers cancel only while busy, and cancelling returns to the first screen without an error", async () => {
    let handler: ((e: NativeAuthEvent) => void) | undefined;
    const state = { signedIn: false };
    const auth: NativeAuth = {
      signedIn: () => state.signedIn,
      startSignIn: vi.fn(() => true),
      accessToken: async () => "t3",
      signOut: async () => undefined,
      onEvent: (h) => { handler = h; return () => { handler = undefined; }; },
    };
    const calls: Parameters<SignInPrompt>[0][] = [];
    const done = ensureSignedIn(auth, (s) => { calls.push(s); });
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.cancel).toBeUndefined();

    calls[0]?.start();
    expect(calls[1]).toMatchObject({ busy: true });
    calls[1]?.cancel?.();

    await vi.waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2]).toMatchObject({ busy: false });
    expect(calls[2]?.error).toBeUndefined();

    calls[2]?.start();
    state.signedIn = true;
    handler?.({ kind: "signed_in", text: "" });
    expect(await done).toBe("t3");
  });
});
