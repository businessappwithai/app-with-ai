/** The screens of the hospital story, which the site keeps at the top of showcase-img. */
import type { ShowcaseStory } from "../capture";
import { loadHospital } from "../stories/hospital";
import { at, dashboard, open, ROWS, RULE_LINK, searched, searchPanel } from "./screens";

export const hospitalStory: ShowcaseStory = {
  folder: "",
  async prepare(story) {
    const records = await loadHospital(story);
    return [
      dashboard("app-dashboard-role"),
      at("app-list-appointment", "/appointment", ROWS),
      at("app-list-bed", "/bed", ROWS),
      at("app-new-appointment", "/appointment?new=1", "form"),
      at("app-new-patient", "/patient?new=1", "form"),
      searched("app-quicksearch", "/patient", "Aarav"),
      searchPanel("app-searchpanel", "/patient", "gender"),
      at("app-record-admission-top", `/admission/${records.admission}`),
      at("app-record-appointment", `/appointment/${records.appointment}`),
      at("app-record-patient", `/patient/${records.patient}`),
      at("admin-analysis", "/admin/reports", "main h1"),
      at("admin-ruleslist", "/admin/rules-list", RULE_LINK),
      {
        name: "admin-rule",
        async show(page) {
          await open(page, "/admin/rules-list", RULE_LINK);
          await page
            .locator(RULE_LINK)
            .filter({ hasText: /appointment/i })
            .first()
            .click();
          await page.locator(".react-flow").first().waitFor();
        },
      },
      at("admin-users", "/admin/users", ROWS),
      at("admin-windows", "/admin/windows", ROWS),
      // Last, so the log holds what was read to take the others.
      at("admin-audit", "/admin/audit", ROWS),
    ];
  },
};
