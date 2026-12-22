#!/usr/bin/env bun
/// <reference types="bun" />
/**
 * Remove every rule, workflow and status flow any run of this suite left behind.
 *
 * Each file cleans up after itself, so this is for a run that was interrupted,
 * or one made with E2E_KEEP=1 once you have looked. Status flows go first (so
 * every table is back on the model's flow), then workflows, then rules. Only
 * names starting `hl-` are touched — nothing the model or a person created.
 *
 *   bun run test:e2e:hospital-logic:cleanup
 */

import { admin, deleteRule, deleteWorkflow, type Listing, ready } from "./setup/api";
import { PREFIX } from "./setup/run";

await ready();

async function listAll(path: string): Promise<Array<Record<string, string>>> {
  const items: Array<Record<string, string>> = [];
  for (let offset = 0; ; offset += 200) {
    const page = await admin().get<Listing<Record<string, string>>>(
      `${path}${path.includes("?") ? "&" : "?"}limit=200&offset=${offset}`
    );
    items.push(...(page.data?.items ?? []));
    if (!page.data?.hasMore) return items;
  }
}

const ours = (name: string | undefined) => String(name ?? "").startsWith(PREFIX);
const definitions = (await listAll("/workflow-definitions")).filter((d) => ours(d.name));
const flows = definitions.filter((d) => d.kind === "state");
const workflows = definitions.filter((d) => d.kind !== "state");
for (const d of [...flows, ...workflows]) await deleteWorkflow(d.id!);

const rules = (await listAll("/rules")).filter((r) => ours(r.ruleName));
for (const r of rules) await deleteRule(r.id!);

console.log(
  `Removed ${flows.length} status flows, ${workflows.length} workflows and ${rules.length} rules.`
);
