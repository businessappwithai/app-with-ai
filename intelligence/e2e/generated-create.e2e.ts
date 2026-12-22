#!/usr/bin/env bun
/**
 * Creating a record through the assistant, in OpenBot's web app, against a real generated CRM: the
 * assistant proposes the new record (read off the record type's skill, so it asks for or fills the
 * required fields), nothing is written until the person presses Confirm, and then the application
 * itself holds the record — created through its MCP server's `create_bus_account`, as that person.
 *
 *   CHROMIUM_PATH=… bun e2e/generated-create.e2e.ts
 */
import type { Page } from "playwright";
import { ask, base, createRun, launch, newContext, signInViaChat } from "./lib";

const ADMIN = {
  email: process.env.ADMIN_EMAIL ?? "admin@admin.com",
  password: process.env.ADMIN_PASSWORD ?? "admin123",
};
const NAME = `E2E Created ${Date.now().toString(36)}`;
const run = createRun("");

/** The application's own answer for the new account, read with the browser's session. */
async function created(page: Page): Promise<Record<string, unknown> | null> {
  const response = await page.request.get(
    `${base}/api/bus/bus_account?search=${encodeURIComponent(NAME)}&limit=5`
  );
  const rows = ((await response.json()) as { data?: Array<Record<string, unknown>> }).data ?? [];
  return rows.find((row) => row.name === NAME) ?? null;
}

/** A real person in the CRM to own the account: the model declares owner_id required. */
async function anOwner(page: Page): Promise<{ id: string; label: string }> {
  const response = await page.request.get(`${base}/api/bus/bus_user?limit=1`);
  const row = ((await response.json()) as { data?: Array<{ id: string; _label?: string }> })
    .data?.[0];
  if (!row?._label) throw new Error("the application lists no user to own the account");
  return { id: row.id, label: row._label };
}

const browser = await launch();
try {
  const page = await (await newContext(browser)).newPage();
  await signInViaChat(page, ADMIN.email, ADMIN.password);
  const owner = await anOwner(page);
  await run.step(
    page,
    "ask for a new account: a card proposes it, and the application does not have it yet",
    "c01-proposed",
    async () => {
      await ask(
        page,
        `Create a new account named "${NAME}", account type customer, website example.net, owned by the user ${owner.label}. Propose it for me to confirm.`
      );
      await page
        .getByRole("group", { name: "Proposed change" })
        .last()
        .waitFor({ timeout: 300000 });
      const card = await page.getByRole("group", { name: "Proposed change" }).last().innerText();
      if (!card.includes("Create a new"))
        throw new Error(`the card does not propose a create: ${card.slice(0, 200)}`);
      if ((await created(page)) !== null)
        throw new Error("the application has the account before the person confirmed");
    }
  );
  await run.step(
    page,
    "confirm: the application now holds the account, with the values asked for",
    "c02-created",
    async () => {
      await page.getByRole("button", { name: "Confirm" }).last().click();
      await page
        .getByRole("status")
        .filter({ hasText: /Created/ })
        .waitFor({ timeout: 30000 });
      const row = await created(page);
      if (!row) throw new Error("the application has no such account");
      if (row.account_type !== "customer")
        throw new Error(`account_type is ${String(row.account_type)}`);
      if (row.owner_id !== owner.id)
        throw new Error(`owner_id is ${String(row.owner_id)}, not ${owner.label}'s`);
    }
  );
} finally {
  await browser.close();
}
run.finish();
