import { describe, expect, it } from "vitest";
import {
  appSessionClient, appWithAIEnv, ensureAppSession,
  type AppSessionClient, type AppSignInPrompt, type RememberedSubject, type SessionState,
} from "./appSession.js";

/** ADR-0015: the phone web app's sign-in against an AppWithAI deployment. */

function remembered(initial?: string): RememberedSubject & { value: string | undefined } {
  const r = {
    value: initial,
    get: () => r.value,
    set: (s: string) => { r.value = s; },
    clear: () => { r.value = undefined; },
  };
  return r;
}

/** A client whose `check` answers from a queue, and whose sign-in accepts one password. */
function client(states: SessionState[], password = "pw"): AppSessionClient & { signIns: string[] } {
  const signIns: string[] = [];
  return {
    signIns,
    check: async () => states.shift() ?? { kind: "signed_out" },
    signIn: async (email, pw) => {
      signIns.push(email);
      return pw === password ? { ok: true } : { ok: false, message: "That e-mail and password were not accepted." };
    },
    signOut: async () => undefined,
  };
}

/** A prompt that answers each form with the next pair of credentials and records the errors shown. */
function typist(answers: [string, string][]) {
  const errors: (string | undefined)[] = [];
  const prompt: AppSignInPrompt = ({ error, busy, submit }) => {
    if (busy) return;
    errors.push(error);
    const next = answers.shift();
    if (next !== undefined) setTimeout(() => submit(...next), 0);
  };
  return { prompt, errors };
}

describe("ensureAppSession", () => {
  it("opens straight away for a person already signed in, and remembers them", async () => {
    const r = remembered();
    let wiped = 0;
    const out = await ensureAppSession(client([{ kind: "signed_in", subjectId: "u-ada" }]), r, typist([]).prompt, async () => { wiped++; });
    expect(out).toEqual({ subjectId: "u-ada", offline: false });
    expect(r.value).toBe("u-ada");
    expect(wiped).toBe(0);
  });

  it("shows the form, retries a refused password, then opens", async () => {
    const c = client([{ kind: "signed_out" }, { kind: "signed_out" }, { kind: "signed_in", subjectId: "u-ada" }]);
    const t = typist([["ada@example.com", "wrong"], ["ada@example.com", "pw"]]);
    const out = await ensureAppSession(c, remembered(), t.prompt, async () => undefined);
    expect(out.subjectId).toBe("u-ada");
    expect(t.errors).toEqual([undefined, "That e-mail and password were not accepted."]);
    expect(c.signIns).toEqual(["ada@example.com", "ada@example.com"]);
  });

  it("wipes the device when the remembered person is signed out (expired or deactivated)", async () => {
    const r = remembered("u-ada");
    let wiped = 0;
    const t = typist([["ada@example.com", "pw"]]);
    await ensureAppSession(client([{ kind: "signed_out" }, { kind: "signed_in", subjectId: "u-ada" }]), r, t.prompt, async () => { wiped++; });
    expect(wiped).toBe(1);
  });

  it("wipes the device when a different person signs in on it", async () => {
    let wiped = 0;
    const r = remembered("u-ada");
    await ensureAppSession(client([{ kind: "signed_in", subjectId: "u-bob" }]), r, typist([]).prompt, async () => { wiped++; });
    expect(wiped).toBe(1);
    expect(r.value).toBe("u-bob");
  });

  it("I-13: unreachable is not signed out — the last person opens offline, nothing is wiped", async () => {
    let wiped = 0;
    const out = await ensureAppSession(client([{ kind: "unreachable" }]), remembered("u-ada"), typist([]).prompt, async () => { wiped++; });
    expect(out).toEqual({ subjectId: "u-ada", offline: true });
    expect(wiped).toBe(0);
  });

  it("says why when the password was taken but the account may not use the app", async () => {
    const t = typist([["bob@example.com", "pw"], ["bob@example.com", "pw"]]);
    const c = client([{ kind: "signed_out" }, { kind: "signed_out" }, { kind: "signed_in", subjectId: "u-bob" }]);
    await ensureAppSession(c, remembered(), t.prompt, async () => undefined);
    expect(t.errors[1]).toMatch(/can't use this app/);
  });
});

describe("appSessionClient", () => {
  const recorder = (answer: (url: string) => Response) => {
    const calls: { url: string; init: RequestInit }[] = [];
    return {
      calls,
      fetchImpl: async (url: string, init: RequestInit) => { calls.push({ url, init }); return answer(url); },
    };
  };

  it("reads the server's three answers", async () => {
    const states: Response[] = [
      new Response(JSON.stringify({ subjectId: "u-1", email: "a@b.c" }), { status: 200 }),
      new Response("{}", { status: 401 }),
      new Response("{}", { status: 503 }),
    ];
    const r = recorder(() => states.shift() ?? new Response("", { status: 500 }));
    const c = appSessionClient({ apiBase: "https://m.example.com/", fetchImpl: r.fetchImpl });
    expect(await c.check()).toEqual({ kind: "signed_in", subjectId: "u-1", email: "a@b.c" });
    expect(await c.check()).toEqual({ kind: "signed_out" });
    expect(await c.check()).toEqual({ kind: "unreachable" });
    expect(r.calls[0]?.url).toBe("https://m.example.com/api/v1/session");
  });

  it("a network failure is unreachable", async () => {
    const c = appSessionClient({ apiBase: "", fetchImpl: async () => { throw new TypeError("offline"); } });
    expect(await c.check()).toEqual({ kind: "unreachable" });
  });

  it("signs in at the application's own /api/auth/sign-in/email, same origin", async () => {
    const r = recorder(() => new Response("{}", { status: 200 }));
    const c = appSessionClient({ apiBase: "", fetchImpl: r.fetchImpl });
    expect(await c.signIn(" ada@example.com ", "pw")).toEqual({ ok: true });
    expect(r.calls[0]?.url).toBe("/api/auth/sign-in/email");
    expect(r.calls[0]?.init.credentials).toBe("same-origin");
    expect(JSON.parse(String(r.calls[0]?.init.body))).toEqual({ email: "ada@example.com", password: "pw" });
  });

  it("gives one answer for a wrong password and an unknown address", async () => {
    const c = appSessionClient({ apiBase: "", fetchImpl: async () => new Response("{}", { status: 401 }) });
    expect(await c.signIn("x@y.z", "no")).toEqual({ ok: false, message: "That e-mail and password were not accepted." });
  });
});

describe("appWithAIEnv", () => {
  // Found against a real generated application: with no AGENT_API_URL the platform called
  // http://localhost:8787, a different origin, carried no session cookie and every question was refused.
  it("sends the platform's calls to this origin when no agent URL is configured", () => {
    for (const unset of [{}, { AGENT_API_URL: "" }, { AGENT_API_URL: "  " }]) {
      expect(appWithAIEnv({ AUTH_MODE: "appwithai", ...unset }, "https://app.example.com"))
        .toEqual({ AUTH_MODE: "appwithai", AGENT_API_URL: "https://app.example.com" });
    }
  });

  it("keeps an agent URL the deployment configured", () => {
    expect(appWithAIEnv({ AGENT_API_URL: "https://m.example.com" }, "https://app.example.com")["AGENT_API_URL"])
      .toBe("https://m.example.com");
  });
});
