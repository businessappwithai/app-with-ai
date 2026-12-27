/** The screens of the sales and service CRM story. */
import type { ShowcaseStory } from "../capture";
import { loadCrm } from "../stories/crm";
import { at, dashboard, open, ROWS, RULE_LINK, searched, searchPanel } from "./screens";

export const crmStory: ShowcaseStory = {
  folder: "crm",
  async prepare(story) {
    const records = await loadCrm(story);
    return [
      dashboard("app-home"),
      at("app-list-lead", "/lead", ROWS),
      at("app-list-opportunity", "/opportunity", ROWS),
      at("home-card", "/opportunity", ROWS),
      at("app-list-case", "/case", ROWS),
      at("app-list-campaign", "/campaign", ROWS),
      at("app-list-invoice", "/invoice", ROWS),
      at("app-new-lead", "/lead?new=1", "form"),
      at("app-record-account", `/account/${records.account}`),
      at("app-record-case", `/case/${records.case}`),
      at("app-record-invoice", `/invoice/${records.invoice}`),
      at("app-record-opportunity", `/opportunity/${records.opportunity}`),
      at("app-record-quote", `/quote/${records.quote}`),
      searched("app-search-opportunity", "/opportunity", "cold chain"),
      searchPanel("app-filter-opportunity", "/opportunity"),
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
      at("app-audit", "/admin/audit", ROWS),
      at("app-rules", "/admin/rules", RULE_LINK),
      {
        name: "app-rule-top",
        async show(page) {
          await open(page, "/admin/rules", RULE_LINK);
          await page.locator(RULE_LINK).first().click();
          const canvas = page.locator(".react-flow").first();
          await canvas.waitFor();
          await canvas.scrollIntoViewIfNeeded();
        },
      },
      at("app-roles", "/admin/roles", ROWS),
      at("app-users", "/admin/users", ROWS),
      at("app-phone-switch", "/admin/windows", ROWS),
    ];
  },
};
