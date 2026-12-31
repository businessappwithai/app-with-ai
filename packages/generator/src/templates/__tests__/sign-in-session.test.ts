/**
 * Signing in lands on the dashboard, and a failed session read does not sign anyone out.
 *
 * The sign-in page used to await `refreshSession()` and then navigate to
 * /dashboard. The router renders the new route in a transition, and the layout's
 * guard read the context from before the user was committed — it saw nobody
 * signed in and sent a person who had just signed in back to the sign-in page,
 * with every request on the way answering 200. The page now navigates once the
 * context says the person is signed in. And on a fresh
 * page load a rate-limited session read (429) was taken as "no session" and did
 * the same. Found driving a generated application in Chromium
 * (scripts/e2e-generated-app); nothing on the API side could show either.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const FRONTEND = join(import.meta.dirname, "../../../templates/tanstack-start-nestjs/frontend/src");
const context = readFileSync(join(FRONTEND, "contexts/auth-context.tsx"), "utf8");
const session = readFileSync(join(FRONTEND, "lib/auth.ts"), "utf8");
const labels = readFileSync(join(FRONTEND, "lib/labels.tsx"), "utf8");
const login = readFileSync(join(FRONTEND, "routes/auth/login.tsx"), "utf8");

describe("the session after signing in", () => {
  it("applies the user urgently unless asked not to", () => {
    expect(context).toContain(
      "const refreshSession = async (urgent = true): Promise<User | null> => {"
    );
    expect(context).toContain("if (urgent) setUser(next);");
  });

  it("keeps only the first read, made while hydrating, non-urgent", () => {
    expect(context).toContain("await refreshSession(false);");
  });

  it("the sign-in page goes to the dashboard only once the context says signed in", () => {
    // Navigating straight after `await refreshSession()` still lost the race: the
    // router renders the new route in a transition, and its guard read the context
    // from before the user was committed. The move now waits for isAuthenticated.
    expect(login).toContain(
      "if (signedIn && isAuthenticated) void navigate({ to: '/dashboard' });"
    );
    const handler = login.slice(login.indexOf("if (!(await refreshSession())) {"));
    expect(handler.slice(0, 350)).toContain("setSignedIn(true);");
    expect(handler.slice(0, 350)).not.toContain("navigate(");
  });

  it("says so when the session cannot be read, rather than Signing in for good", () => {
    const failed = login.slice(login.indexOf("if (!(await refreshSession())) {"));
    const branch = failed.slice(0, failed.indexOf("return;"));
    expect(branch).toContain("setError(");
    expect(branch).toContain("setIsPending(false);");
  });

  it("gives up an answer that never comes: every page waits for these two", () => {
    expect(session).toMatch(/authFetch\("\/get-session", \{ signal: AbortSignal\.timeout\(/);
    expect(labels).toMatch(/\/dictionary`, undefined, \{\s*signal: AbortSignal\.timeout\(/);
  });

  it("tries a failed read again before deciding nobody is signed in", () => {
    expect(context).toMatch(/for \(let attempt = 1; error && data == null && !userRef\.current/);
  });
});
