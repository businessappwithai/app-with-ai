/**
 * What the live E2E scripts share: a browser, steps that screenshot, the chat's own controls, and
 * the sign-ins. Everything here drives the real thing through the gateway at CHAT_URL.
 */
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

export const base = process.env.CHAT_URL ?? "http://localhost:4080";
/** Messages that mean a page is an error page, not the application. */
export const BAD = ["not answering", "not available", "Not found", "Internal Server Error"];

export const launch = (): Promise<Browser> =>
  chromium.launch({
    ...(process.env.CHROMIUM_PATH
      ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] }
      : {}),
  });

export const newContext = (browser: Browser): Promise<BrowserContext> =>
  browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });

/** A run: its screenshots land in docs/e2e-screenshots/$SHOTS_DIR (default live)/<prefix>*.png, its steps in `results`. */
export function createRun(prefix: string) {
  const shots = join(
    resolve(import.meta.dir, ".."),
    `docs/e2e-screenshots/${process.env.SHOTS_DIR ?? "live"}`
  );
  mkdirSync(shots, { recursive: true });
  const results: Array<{ ok: boolean; name: string; detail: string }> = [];
  async function step(page: Page, name: string, shot: string, body: () => Promise<void>) {
    try {
      await body();
      await page.screenshot({ path: join(shots, `${prefix}${shot}.png`) });
      results.push({ ok: true, name, detail: `${prefix}${shot}.png` });
    } catch (error) {
      await page
        .screenshot({ path: join(shots, `${prefix}${shot}-FAILED.png`) })
        .catch(() => undefined);
      results.push({
        ok: false,
        name,
        detail: (error instanceof Error ? error.message : String(error)).split("\n")[0]!,
      });
    }
    const last = results.at(-1)!;
    console.log(`${last.ok ? "PASS" : "FAIL"}  ${last.name}  ${last.detail}`);
  }
  const finish = (): never => {
    console.log(`\n${results.filter((r) => r.ok).length}/${results.length} steps passed`);
    process.exit(results.every((r) => r.ok) ? 0 : 1);
  };
  return { step, results, finish };
}

/** OpenBot's composer: a rich-text box named "Message", on home and in a conversation alike. */
export const askBox = (page: Page) => page.getByRole("textbox", { name: "Message" });
/**
 * The turn is over: OpenBot shows "Stop the Bot" while a turn runs, and then reveals the answer's
 * text a little at a time after the stream has ended, so also wait until the conversation's text
 * has stopped changing.
 */
export async function idle(page: Page) {
  await page.locator('[data-slot="composer-stop"]').waitFor({ state: "detached", timeout: 240000 });
  let last = "";
  for (let i = 0; i < 60; i += 1) {
    const now = await page
      .locator("main")
      .innerText()
      .catch(() => "");
    if (now === last) return;
    last = now;
    await page.waitForTimeout(1000);
  }
}
export async function ask(page: Page, text: string) {
  await idle(page);
  await askBox(page).click();
  await askBox(page).fill(text);
  await askBox(page).press("Enter");
  // The turn has started once Stop shows (a first message from home first opens its conversation).
  await page
    .locator('[data-slot="composer-stop"]')
    .waitFor({ timeout: 30000 })
    .catch(() => undefined);
}

/** The pages the conversation has opened, each a card in the transcript under its reply. */
export const workspace = (page: Page) => page.locator("main");
export const openPages = (page: Page) => page.locator('[data-appwithai="opened"]');
/** The latest page opened in the conversation. */
export const shownFrame = (page: Page) => openPages(page).last().locator("iframe").contentFrame();
/** The n-th page the conversation has opened. */
export const opened = (page: Page, n = 0) => openPages(page).nth(n);

/** Sign in on OpenBot's sign-in screen, which posts to the application's Better Auth. */
export async function signInViaChat(page: Page, email: string, password: string) {
  await page.goto(`${base}/chat/sign`);
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await askBox(page).waitFor({ timeout: 30000 });
}

/** Sign out from OpenBot's account menu, at the foot of the sidebar; it returns to the sign-in screen. */
export async function signOutViaChat(page: Page) {
  await page.locator('[data-sidebar="footer"] [data-sidebar="menu-button"]').last().click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await page.getByRole("heading", { name: /Sign in/ }).waitFor({ timeout: 15000 });
}

/**
 * Sign in with the application's own auth API (what its login form posts), so the browser holds the
 * application's session and nothing else: no chat embed cookie, as for somebody who never opened the chat.
 * (Not through the login form: in this local setup the generated app's form returns to itself after a
 * successful sign-in, with chat or without. See docs/qa-report-2026-11-27.md.)
 */
export async function signInViaApi(page: Page, email: string, password: string) {
  const response = await page.request.post(`${base}/api/auth/sign-in/email`, {
    data: { email, password },
    headers: { origin: base },
  });
  if (!response.ok()) throw new Error(`the application's sign-in answered ${response.status()}`);
}

/** The application's session cookie, as a `Cookie` header value, and nothing else (no embed cookie). */
export async function sessionCookie(context: BrowserContext): Promise<string> {
  const cookies = await context.cookies(base);
  const session = cookies.filter((c) => c.name.includes("session_token"));
  if (session.length === 0) throw new Error("no application session cookie");
  return session.map((c) => `${c.name}=${c.value}`).join("; ");
}

/** Whether the chat's text says something is unavailable to the person, in any of the ways a model puts it. */
export const saidUnavailable = (text: string): boolean =>
  /(aren't|isn't|is not|are not|not|never|no longer)\s+(\w+\s+){0,3}(available|accessible|permitted|allowed)|can't|cannot|can not|don't have|do not have|no access|unable|not able|couldn't|could not|denied|not permitted|may not/i.test(
    text
  );
