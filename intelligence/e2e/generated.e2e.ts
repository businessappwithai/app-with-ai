#!/usr/bin/env bun
/**
 * Browser E2E against a REAL generated application with the chat assistant, run locally, through
 * OpenBot's web app: the application on :4000/:4001 (PostgreSQL), the assistant and gateway from
 * `assistant/scripts/run-chat.ts` on :4080, and a model on AI_BASE_URL (Claude Code through
 * `scripts/claude-model.ts` when testing).
 *
 *   CHAT_URL=http://localhost:4080 CHAT_EMAIL=admin@admin.com CHAT_PASSWORD=admin123 bun e2e/generated.e2e.ts
 *
 * Screenshots go to `docs/e2e-screenshots/$SHOTS_DIR/`. Exit code 1 when a step fails.
 */
import type { Page } from "playwright";
import {
  ask,
  askBox,
  base,
  BAD,
  createRun,
  launch,
  newContext,
  opened,
  shownFrame,
  signOutViaChat,
  workspace,
} from "./lib";

/** What the application itself says about Account 1, read through the gateway with the browser's own session. */
async function website(page: Page): Promise<string | null> {
  const response = await page.request.get(`${base}/api/bus/bus_account?search=Account%201&limit=5`);
  const rows = ((await response.json()) as { data?: Array<Record<string, unknown>> }).data ?? [];
  const row = rows.find((r) => r.name === "Account 1");
  return row ? String(row.website) : null;
}

const run = createRun("");
const browser = await launch();
try {
  const page = await (await newContext(browser)).newPage();
  await page.goto(`${base}/chat/`);
  await run.step(
    page,
    "OpenBot asks for the application's own sign-in",
    "g01-sign-in",
    async () => {
      await page.getByRole("heading", { name: /Sign in/ }).waitFor({ timeout: 20000 });
    }
  );
  await run.step(
    page,
    "the application's administrator signs in on OpenBot's screen",
    "g02-signed-in",
    async () => {
      await page.getByLabel("E-mail").fill(process.env.CHAT_EMAIL ?? "admin@admin.com");
      await page.getByLabel("Password").fill(process.env.CHAT_PASSWORD ?? "admin123");
      await page.getByRole("button", { name: "Sign in" }).click();
      await askBox(page).waitFor({ timeout: 30000 });
    }
  );
  await run.step(
    page,
    "ask for a list: the real application page opens beside the conversation, without its own chrome",
    "g03-list-open",
    async () => {
      await ask(page, "Open the list of accounts.");
      await opened(page).waitFor({ timeout: 180000 });
      const src = (await workspace(page).locator("iframe").first().getAttribute("src")) ?? "";
      if (!/\/chat\/open\/[A-Za-z0-9_-]{20,}/.test(src))
        throw new Error(`iframe src is not a ticket: ${src}`);
      // The real application's list, not an error page: wait for its own content, and refuse every
      // message the gateway or the ticket redemption could answer with instead.
      const frame = shownFrame(page);
      await frame
        .getByText(/account/i)
        .first()
        .waitFor({ timeout: 90000 });
      const text = (await frame.locator("body").innerText()).trim();
      for (const bad of [...BAD, "Sign in"]) {
        if (text.includes(bad)) throw new Error(`the frame shows "${bad}"`);
      }
      await page.waitForTimeout(2000);
    }
  );
  await run.step(
    page,
    "ask for one record: a second tab opens on that record in the real application",
    "g04-record-open",
    async () => {
      await ask(page, "Open the account named Account 1.");
      await opened(page, 1).waitFor({ timeout: 240000 });
      const frame = shownFrame(page);
      // The seed names the number ACC-0001 or ACC-<initials>-0001, by model version.
      await frame
        .getByText(/^ACC-([A-Z]+-)?0001$/)
        .first()
        .waitFor({ timeout: 90000 });
      const text = (await frame.locator("body").innerText()).trim();
      for (const bad of BAD) if (text.includes(bad)) throw new Error(`the frame shows "${bad}"`);
      await page.waitForTimeout(2000);
    }
  );
  let before: string | null = null;
  await run.step(
    page,
    "ask for a change after a search: a card waits with Confirm and Decline, and the application is unchanged",
    "g05-proposal",
    async () => {
      before = await website(page);
      if (before === null) throw new Error("Account 1 was not found");
      const target = before === "example.org" ? "example.com" : "example.org";
      await ask(page, `Find the account Account 1 and change its website to ${target}.`);
      await page
        .getByRole("group", { name: "Proposed change" })
        .last()
        .waitFor({ timeout: 240000 });
      await page.getByRole("button", { name: "Confirm" }).last().waitFor();
      await page.getByRole("button", { name: "Decline" }).last().waitFor();
      if ((await website(page)) !== before)
        throw new Error("the application changed before the person confirmed");
    }
  );
  await run.step(
    page,
    "confirm: the person's own press saves it through the application",
    "g06-confirmed",
    async () => {
      await page.getByRole("button", { name: "Confirm" }).last().click();
      await page.getByRole("status").filter({ hasText: "Saved." }).waitFor({ timeout: 30000 });
      const after = await website(page);
      if (after === before || !/^example\.(org|com)$/.test(after ?? "")) {
        throw new Error(`the application holds "${after}" (was "${before}")`);
      }
    }
  );
  await run.step(
    page,
    "the conversation is listed in OpenBot's sidebar, and reopening it shows its turns",
    "g07-sidebar",
    async () => {
      const link = page.locator('[data-sidebar="content"] a[href*="/channel/"]').first();
      await link.waitFor({ timeout: 15000 });
      await page.goto(`${base}/chat/`);
      await link.click();
      await page
        .locator("main")
        .getByText("Open the list of accounts.")
        .first()
        .waitFor({ timeout: 30000 });
    }
  );
  await run.step(page, "sign out returns to the sign-in screen", "g08-signed-out", async () => {
    await signOutViaChat(page);
  });
} finally {
  await browser.close();
}
run.finish();
