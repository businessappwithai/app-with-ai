#!/usr/bin/env bun
/**
 * Working in the application from inside the conversation, live, through OpenBot's web app against a
 * real generated CRM. The chat finds the place; the person does the work there:
 *
 *  1. a list opens IN the conversation, under the reply that opened it;
 *  2. a record found by name opens in its own form there, and the person edits and saves it in that
 *     form (the application's own save, checks and rules);
 *  3. asked to add a record, the chat opens the application's empty New form, which the person fills
 *     in and creates;
 *  4. a report opens in the conversation too, and Expand grows it to fill the conversation.
 *
 *   CHROMIUM_PATH=… bun e2e/generated-inline.e2e.ts
 */
import type { Page } from "playwright";
import {
  ask,
  BAD,
  base,
  createRun,
  launch,
  newContext,
  openPages,
  opened,
  shownFrame,
  signInViaChat,
} from "./lib";

const ADMIN = {
  email: process.env.ADMIN_EMAIL ?? "admin@admin.com",
  password: process.env.ADMIN_PASSWORD ?? "admin123",
};
const PHONE = `555-${Date.now().toString().slice(-4)}`;
const NAME = `Inline ${Date.now().toString(36)}`;
const run = createRun("");

async function account(page: Page, name: string): Promise<Record<string, unknown> | null> {
  const response = await page.request.get(
    `${base}/api/bus/bus_account?search=${encodeURIComponent(name)}&limit=5`
  );
  const rows = ((await response.json()) as { data?: Array<Record<string, unknown>> }).data ?? [];
  return rows.find((row) => row.name === name) ?? null;
}

/** Ask, then wait for the n-th page the conversation opens and for its own content. */
async function openedInConversation(page: Page, prompt: string, expect: RegExp | string) {
  const before = await openPages(page).count();
  await ask(page, prompt);
  await opened(page, before).waitFor({ timeout: 240000 });
  await opened(page, before).scrollIntoViewIfNeeded();
  const frame = shownFrame(page);
  await frame.getByText(expect).first().waitFor({ timeout: 120000 });
  const text = (await frame.locator("body").innerText()).trim();
  for (const bad of [...BAD, "Sign in"])
    if (text.includes(bad)) throw new Error(`the page shows "${bad}"`);
  return frame;
}

const browser = await launch();
try {
  const page = await (await newContext(browser)).newPage();
  await page.setViewportSize({ width: 1280, height: 1000 });
  await signInViaChat(page, ADMIN.email, ADMIN.password);

  await run.step(
    page,
    "ask for a list: the application's real list opens inside the conversation",
    "i01-list-inline",
    async () => {
      await openedInConversation(page, "Open the list of accounts.", "Account 1");
      // In the conversation: the page is inside the transcript, under the reply, not in a panel beside it.
      const inMain = await page.locator("main [data-appwithai='opened'] iframe").count();
      if (inMain === 0) throw new Error("the page is not inside the conversation");
    }
  );

  await run.step(
    page,
    "ask for one record: its form opens in the conversation, and the person edits and saves it there",
    "i02-record-edited",
    async () => {
      const frame = await openedInConversation(
        page,
        "Open the account called Account 3.",
        /Account 3/
      );
      // The application shows a record first and edits it on Edit, as it does outside the chat.
      await frame
        .getByRole("button", { name: /^Edit$/ })
        .first()
        .click();
      const phone = frame.getByLabel(/^Phone/).first();
      await phone.waitFor({ timeout: 60000 });
      // The form fills itself from the record once it has loaded; typing before that is overwritten.
      for (let i = 0; i < 30 && (await phone.inputValue()) === ""; i++)
        await page.waitForTimeout(500);
      await phone.fill(PHONE);
      if ((await phone.inputValue()) !== PHONE)
        throw new Error("the phone field did not take the new value");
      const save = frame.getByRole("button", { name: "Save Changes" });
      await save.waitFor({ timeout: 10000 });
      for (let i = 0; i < 20 && (await save.isDisabled()); i++) await page.waitForTimeout(250);
      await save.click();
      for (let i = 0; i < 30 && (await account(page, "Account 3"))?.phone !== PHONE; i++)
        await page.waitForTimeout(1000);
      const row = await account(page, "Account 3");
      if (row?.phone !== PHONE)
        throw new Error(`the application holds phone ${String(row?.phone)}, not ${PHONE}`);
      await page.waitForTimeout(1500);
    }
  );

  await run.step(
    page,
    "ask to add a record: the application's empty New form opens in the conversation",
    "i03-new-form",
    async () => {
      const frame = await openedInConversation(page, "I want to add a new account.", /New Account/);
      if ((await frame.getByLabel(/^Name/).first().inputValue()) !== "")
        throw new Error("the New form is not empty");
    }
  );

  await run.step(
    page,
    "the person fills in the New form and creates the record: the application holds it",
    "i04-created",
    async () => {
      const frame = shownFrame(page);
      await frame.getByLabel(/^Name/).first().fill(NAME);
      await frame
        .getByLabel(/^Account Type/)
        .first()
        .selectOption({ label: "Customer" });
      await frame
        .getByLabel(/^Status/)
        .first()
        .selectOption({ label: "Active" });
      await frame
        .getByLabel(/^Owner/)
        .first()
        .selectOption({ index: 1 });
      await frame
        .getByRole("button", { name: /^Create$/ })
        .first()
        .click();
      for (let i = 0; i < 30 && !(await account(page, NAME)); i++) await page.waitForTimeout(1000);
      if (!(await account(page, NAME))) throw new Error("the application has no such account");
      await page.waitForTimeout(2000);
    }
  );

  await run.step(
    page,
    "ask for a report: the reporting platform's report opens in the conversation",
    "i05-report-inline",
    async () => {
      await openedInConversation(page, "Show me the Accounts at risk report.", /Accounts at risk/);
      await page.waitForTimeout(2000);
    }
  );

  await run.step(
    page,
    "Expand grows the same page to fill the conversation, without reloading it",
    "i06-expanded",
    async () => {
      const card = openPages(page).last();
      await card.scrollIntoViewIfNeeded();
      const before = (await card.boundingBox())?.height ?? 0;
      const src = await card.locator("iframe").getAttribute("src");
      await card.getByRole("button", { name: "Expand" }).click({ timeout: 10000 });
      await page.waitForTimeout(1500);
      const after = (await card.boundingBox())?.height ?? 0;
      if ((await card.getAttribute("data-expanded")) !== "true" || after <= before) {
        throw new Error(`the page did not grow (${before}px, then ${after}px)`);
      }
      if ((await card.locator("iframe").getAttribute("src")) !== src)
        throw new Error("expanding reloaded the page");
      await shownFrame(page)
        .getByText(/Accounts at risk/)
        .first()
        .waitFor({ timeout: 10000 });
    }
  );
  await run.step(page, "Shrink puts it back in the conversation", "i07-shrunk", async () => {
    const card = openPages(page).last();
    await card.getByRole("button", { name: "Shrink" }).click({ timeout: 10000 });
    if ((await card.getAttribute("data-expanded")) !== "false")
      throw new Error("the page did not shrink");
  });
} finally {
  await browser.close();
}
run.finish();
