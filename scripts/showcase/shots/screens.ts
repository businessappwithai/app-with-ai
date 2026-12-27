/**
 * How every story reaches a screen. Elements are found by test ids, routes and structure, never
 * by their words, which change with the language.
 */
import type { Page } from "playwright";
import type { Shot } from "../capture";

export const ROWS = "table tbody tr";
export const RULE_LINK = 'main a[href*="/admin/rules/"][href$="/edit"]';

/** Opens a screen and waits for its records to be drawn. */
export async function open(page: Page, route: string, ready = "main"): Promise<void> {
  await page.goto(route);
  await page.locator(ready).first().waitFor();
  await page.waitForLoadState("networkidle");
}

export const at = (name: string, route: string, ready?: string): Shot => ({
  name,
  show: (page) => open(page, route, ready),
});

/** An administrator's dashboard holds the record cards back until asked. */
export const dashboard = (name: string): Shot => ({
  name,
  async show(page) {
    await open(page, "/dashboard", "main .swiss-card > button");
    await page.locator("main .swiss-card > button").first().click();
  },
});

/** A list narrowed by what is typed into its search box. */
export const searched = (name: string, route: string, words: string): Shot => ({
  name,
  async show(page) {
    await open(page, route, ROWS);
    await page.locator("main input:not([type=checkbox])").first().fill(words);
    await page.waitForLoadState("networkidle");
  },
});

/** A list with its search panel open, empty or with one row asking about a column. */
export const searchPanel = (name: string, route: string, column?: string): Shot => ({
  name,
  async show(page) {
    await open(page, route, ROWS);
    // Inside the page itself: a sidebar entry may carry the same icon.
    await page.locator("main button:has(svg.lucide-sliders-horizontal)").first().click();
    const add = page.locator("main button.h-7:has(svg.lucide-plus)");
    await add.waitFor();
    if (!column) return;
    await add.click();
    await page.locator("main select").first().selectOption(column);
  },
});
