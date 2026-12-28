/** The screens of the manufacturing story. */
import type { ShowcaseStory } from "../capture";
import { loadManufacturing } from "../stories/manufacturing";
import { at, dashboard, moved, moveMenu, press, ROWS, RULE_LINK, rule, searched } from "./screens";

export const manufacturingStory: ShowcaseStory = {
  folder: "manufacturing",
  async prepare(story) {
    const records = await loadManufacturing(story);
    const caseRoute = `/service_case/${records.case}`;
    return [
      dashboard("app-home"),
      at("home-card", "/asset", ROWS),
      at("app-list-inventory_balance", "/inventory_balance", ROWS),
      at("app-list-order", "/order", ROWS),
      at("app-list-service_case", "/service_case", ROWS),
      at("app-list-shipment", "/shipment", ROWS),
      at("app-list-telemetry_event", "/telemetry_event", ROWS),
      at("app-list-warranty_claim", "/warranty_claim", ROWS),
      at("app-list-work_order", "/work_order", ROWS),
      at("app-new-case", "/service_case?new=1", "form"),
      at("app-record-account", `/account/${records.account}`),
      at("app-record-agreement", `/sales_agreement/${records.agreement}`),
      at("app-record-asset", `/asset/${records.asset}`),
      at("app-record-case", caseRoute),
      at("app-record-claim", `/warranty_claim/${records.claim}`),
      at("app-record-order", `/order/${records.order}`),
      at("app-record-workorder", `/work_order/${records.workOrder}`),
      searched("app-search", "/service_case", "vibration"),
      // The case is photographed before it moves, then moved, and the history read after.
      moveMenu("app-moveto", caseRoute),
      moved("app-moved", caseRoute, "start_diagnosis"),
      {
        name: "app-runs",
        async show(page) {
          for (const id of records.openCases)
            await press(page, `/service_case/${id}`, "start_diagnosis");
          await at("app-runs", "/admin/workflows", "main svg.lucide-git-branch").show(page);
        },
      },
      at("app-rules", "/admin/rules", RULE_LINK),
      rule("app-rule", "bus_asset_warranty"),
      at("app-roles", "/admin/roles", ROWS),
      at("app-users", "/admin/users", ROWS),
      at("app-phone-switch", "/admin/windows", ROWS),
      // Last, so the log holds what was done to take the others.
      at("app-audit", "/admin/audit", ROWS),
    ];
  },
};
