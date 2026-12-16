/**
 * `%%trigger` directives → the generated application's schedules and webhooks.
 *
 *   %%trigger cron:0 6 * * * -> expireStaleQuotes on Quote
 *   %%trigger webhook:payment -> markPaid on Order
 *
 * A `cron:` trigger runs its handler on the schedule; a `webhook:` trigger runs
 * it when `POST /api/hooks/<name>` arrives signed with that webhook's secret.
 * The handler is a function the author writes, in
 * `backend/src/modules/triggers/handlers/<Entity>.ts`, generated once as a
 * stub that starts the workflow of the same name — so a trigger whose handler
 * names a `%%workflow` runs that workflow with no code written at all.
 *
 * A `message:` trigger is read and dropped: the generated application
 * subscribes to no broker, and the checker says so (EML682).
 *
 * The cron expression is read by `common/language/cron.ts`, the same reading the
 * checker refuses an expression with (EML680), so a schedule the checker passes
 * is one the scheduler runs.
 */

import { parseCron } from "../../../../common/language/cron";

export type TriggerKind = "cron" | "webhook";

export interface CompiledTrigger {
  kind: TriggerKind;
  /** The cron expression, or the webhook's name. */
  spec: string;
  /** The handler function, and the workflow its stub starts. */
  handler: string;
  entity: string;
  /** `cron:<spec>` / `webhook:<spec>` — stable, unique per trigger. */
  key: string;
}

const DIRECTIVE_LINE = /^\s*%%+trigger\b/;
const DIRECTIVE = /^\s*%%+trigger\s+(.+?)\s*->\s*([A-Za-z_]\w*)\s+on\s+([A-Za-z_]\w*)\s*$/;
const WEBHOOK_NAME = /^[a-z][a-z0-9-]*$/;

/**
 * Read every `%%trigger` in the document. A trigger naming an entity the model
 * does not declare, a schedule that does not read, or a webhook name already
 * taken is reported and dropped, so it can never break the build.
 */
export function compileTriggers(
  source: string,
  knownEntities: string[] = [],
  onWarn: (message: string) => void = () => {}
): CompiledTrigger[] {
  const known = new Set(knownEntities);
  const out: CompiledTrigger[] = [];
  const keys = new Set<string>();

  for (const raw of (source ?? "").split("\n")) {
    if (!DIRECTIVE_LINE.test(raw)) continue;
    const match = raw.match(DIRECTIVE);
    if (!match) {
      onWarn(`Skipping malformed trigger directive: ${raw.trim()}`);
      continue;
    }
    const [, sourceText, handler, entity] = match as unknown as [string, string, string, string];
    if (known.size && !known.has(entity)) {
      onWarn(`Trigger "${handler}" targets unknown entity "${entity}" — skipped.`);
      continue;
    }

    const colon = sourceText.indexOf(":");
    const kind = colon > 0 ? sourceText.slice(0, colon).trim() : "";
    const spec = colon > 0 ? sourceText.slice(colon + 1).trim() : "";

    if (kind === "message") continue;
    if (kind === "cron") {
      const parsed = parseCron(spec);
      if (!parsed.ok) {
        onWarn(`Trigger "${handler}" has a schedule that does not read (${parsed.error}) — skipped.`);
        continue;
      }
    } else if (kind === "webhook") {
      if (!WEBHOOK_NAME.test(spec)) {
        onWarn(`Trigger "${handler}": webhook name "${spec}" is not a URL segment — skipped.`);
        continue;
      }
    } else {
      onWarn(`Trigger "${handler}" has an unknown source "${sourceText}" — skipped.`);
      continue;
    }

    const key = `${kind}:${spec}`;
    // Two schedules may share an expression; a webhook name is one address.
    const unique = kind === "webhook" ? key : `${key}:${entity}:${handler}`;
    if (keys.has(unique)) {
      onWarn(`Trigger ${key} is declared twice — keeping the first.`);
      continue;
    }
    keys.add(unique);
    out.push({ kind, spec, handler, entity, key: unique });
  }
  return out;
}

/** Group triggers by entity, in declaration order. */
export function triggersByEntity(triggers: CompiledTrigger[]): Map<string, CompiledTrigger[]> {
  const grouped = new Map<string, CompiledTrigger[]>();
  for (const trigger of triggers) {
    const list = grouped.get(trigger.entity);
    if (list) list.push(trigger);
    else grouped.set(trigger.entity, [trigger]);
  }
  return grouped;
}
