/**
 * The screens of the sales and service CRM story. Elements are found by test ids, routes and
 * structure, never by their words, which change with the language.
 */
import type { Page } from "playwright";
import type { Shot, ShowcaseStory } from "../capture";
import { loadCrm } from "../stories/crm";

/** Opens a screen and waits for its records to be drawn. */
async function open(page: Page, route: string, ready = "main"): Promise<void> {
  await page.goto(route);
  await page.locator(ready).first().waitFor();
  await page.waitForLoadState("networkidle");
}

const at = (name: string, route: string, ready?: string): Shot => ({
  name,
  show: (page) => open(page, route, ready),
});

export const crmStory: ShowcaseStory = {
  folder: "crm",
  async prepare(story) {
    const records = await loadCrm(story);
    const rows = "table tbody tr";
    const ruleLink = 'main a[href*="/admin/rules/"][href$="/edit"]';
    return [
      {
        name: "app-home",
        async show(page) {
          // An administrator's dashboard holds the record cards back until asked.
          await open(page, "/dashboard", "main .swiss-card > button");
          await page.locator("main .swiss-card > button").first().click();
        },
      },
      at("app-list-lead", "/lead", rows),
      at("app-list-opportunity", "/opportunity", rows),
      at("home-card", "/opportunity", rows),
      at("app-list-case", "/case", rows),
      at("app-list-campaign", "/campaign", rows),
      at("app-list-invoice", "/invoice", rows),
      at("app-new-lead", "/lead?new=1", "form"),
      at("app-record-account", `/account/${records.account}`),
      at("app-record-case", `/case/${records.case}`),
      at("app-record-invoice", `/invoice/${records.invoice}`),
      at("app-record-opportunity", `/opportunity/${records.opportunity}`),
      at("app-record-quote", `/quote/${records.quote}`),
      {
        name: "app-search-opportunity",
        async show(page) {
          await open(page, "/opportunity", rows);
          await page.locator("main input:not([type=checkbox])").first().fill("cold chain");
          await page.waitForLoadState("networkidle");
        },
      },
      {
        name: "app-filter-opportunity",
        async show(page) {
          await open(page, "/opportunity", rows);
          await page.locator("button:has(svg.lucide-sliders-horizontal)").first().click();
        },
      },
      {
        name: "app-lead-moved",
        async show(page) {
          await open(page, `/lead/${records.lead}`, '[data-testid="record-actions"]');
          const menu = page.getByTestId("record-actions-menu");
          if (await menu.count()) await menu.click();
          await page.getByTestId("record-action-first_contact").click();
          await page.getByTestId("press-moved").waitFor();
        },
      },
      at("app-runs", "/admin/workflows", "main svg.lucide-git-branch"),
      at("app-audit", "/admin/audit", rows),
      at("app-rules", "/admin/rules", ruleLink),
      {
        name: "app-rule-top",
        async show(page) {
          await open(page, "/admin/rules", ruleLink);
          await page.locator(ruleLink).first().click();
          const canvas = page.locator(".react-flow").first();
          await canvas.waitFor();
          await canvas.scrollIntoViewIfNeeded();
        },
      },
      at("app-roles", "/admin/roles", rows),
      at("app-users", "/admin/users", rows),
      at("app-phone-switch", "/admin/windows", rows),
    ];
  },
};
