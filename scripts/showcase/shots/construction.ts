/** The screens of the construction story. */
import type { ShowcaseStory } from "../capture";
import { loadConstruction } from "../stories/construction";
import { at, dashboard, moved, moveMenu, press, ROWS, RULE_LINK, rule, searched } from "./screens";

export const constructionStory: ShowcaseStory = {
  folder: "construction",
  async prepare(story) {
    const records = await loadConstruction(story);
    const rfiRoute = `/rfi/${records.rfi}`;
    return [
      dashboard("app-home"),
      at("home-card", "/project", ROWS),
      at("app-list-contract", "/contract", ROWS),
      at("app-list-daily_log", "/daily_log", ROWS),
      at("app-list-inspection", "/inspection", ROWS),
      at("app-list-material_delivery", "/material_delivery", ROWS),
      at("app-list-payment_application", "/payment_application", ROWS),
      at("app-list-project", "/project", ROWS),
      at("app-list-punch_item", "/punch_item", ROWS),
      at("app-list-purchase_order", "/purchase_order", ROWS),
      at("app-list-rfi", "/rfi", ROWS),
      at("app-list-safety_incident", "/safety_incident", ROWS),
      at("app-new", "/rfi?new=1", "form"),
      at("app-record-account", `/account/${records.account}`),
      at("app-record-changeorder", `/change_order/${records.changeOrder}`),
      at("app-record-contract", `/contract/${records.contract}`),
      at("app-record-dailylog", `/daily_log/${records.dailyLog}`),
      at("app-record-ncr", `/nonconformance/${records.ncr}`),
      at("app-record-permit", `/permit_to_work/${records.permit}`),
      at("app-record-project", `/project/${records.project}`),
      at("app-record-rfi", rfiRoute),
      searched("app-search", "/rfi", "drawing"),
      moveMenu("app-moveto", rfiRoute),
      moved("app-moved", rfiRoute, "answer"),
      {
        name: "app-runs",
        async show(page) {
          await press(page, `/rfi/${records.otherRfi}`, "answer");
          await at("app-runs", "/admin/workflows", "main svg.lucide-git-branch").show(page);
        },
      },
      at("app-rules", "/admin/rules", RULE_LINK),
      rule("app-rule", "bus_change_order"),
      at("app-roles", "/admin/roles", ROWS),
      at("app-users", "/admin/users", ROWS),
      at("app-phone-switch", "/admin/windows", ROWS),
      at("app-audit", "/admin/audit", ROWS),
    ];
  },
};
