/**
 * What a rule or workflow runs on, in the reader's language. The stored code
 * (CREATE, UPDATE, DELETE, ALL, ENTER:<state>) is what the engine reads and is
 * never shown.
 */

import { stateKey, useLabels } from "@/lib/labels";
import { lifecycleOf } from "@/lib/lifecycle";
import { formatLocale, t } from "@/lib/translate";

const ENTER = "ENTER:";

/** The key of the sentence "when a record of this entity …", one for each operation. */
export function operationSentenceKey(operation: string | undefined) {
  if (operation === "CREATE") return "operation.whenCreated" as const;
  if (operation === "UPDATE") return "operation.whenUpdated" as const;
  if (operation === "DELETE") return "operation.whenDeleted" as const;
  if (operation?.startsWith(ENTER)) return "operation.whenEnters" as const;
  return "operation.whenWritten" as const;
}

interface DescribedWorkflow {
  name: string;
  entity_name: string;
  operation?: string;
  trigger_type?: string;
  source?: string;
  description?: string;
}

/** The key of an entity's own label; src/common/i18n-catalogue.ts writes it. */
function entityKey(tableName: string): string {
  return `window.${tableName.replace(/^bus_/, "")}`;
}

export function useOperationLabels() {
  const labels = useLabels();

  /** The status an `ENTER:<state>` operation is bound to, as its button names it. */
  const status = (operation: string | undefined, tableName: string | undefined): string => {
    if (!operation?.startsWith(ENTER) || !tableName) return "";
    const bound = operation.slice(ENTER.length);
    // The operation holds the state in capitals; the labels hold it as the model wrote it.
    const state = lifecycleOf(tableName)?.values.find(
      (value) => value.toUpperCase() === bound.toUpperCase()
    );
    return labels.name(stateKey(tableName, state ?? bound), bound);
  };

  /** The short name, for a column or a badge. */
  const name = (operation: string | undefined, tableName?: string): string => {
    switch (operation) {
      case "CREATE":
        return t("operation.create");
      case "UPDATE":
        return t("operation.update");
      case "DELETE":
        return t("operation.delete");
      case "ALL":
        return t("operation.all");
      default:
        return operation?.startsWith(ENTER)
          ? t("operation.enters", { status: status(operation, tableName) })
          : (operation ?? "");
    }
  };

  /**
   * What a workflow does, under its name. One written in the application shows
   * its author's words; one the model declared was described in English when
   * the database was seeded, so it is said again here from what it is.
   */
  const summary = (workflow: DescribedWorkflow): string => {
    if (workflow.source !== "model") return workflow.description ?? "";
    const table = workflow.entity_name;
    if (/-on-(create|update)-workflow$/.test(workflow.name)) {
      const lifecycle = lifecycleOf(table);
      if (!lifecycle?.hasMachine) {
        return t("workflowSummary.noStateMachine", { entity: labels.name(entityKey(table), table) });
      }
      const word = (state: string) => labels.name(stateKey(table, state), state);
      const states = lifecycle.values.filter(
        (value) => value !== lifecycle.draft && value !== "error"
      );
      return t("workflowSummary.lifecycle", {
        count: states.length,
        first: word(lifecycle.afterDraft),
        last: new Intl.ListFormat(formatLocale() ?? "en", { type: "disjunction" }).format(
          lifecycle.terminal.map(word)
        ),
      });
    }
    return workflow.trigger_type === "rule"
      ? t("workflowSummary.byRule")
      : t("workflowSummary.onOperation", { operation: name(workflow.operation, table) });
  };

  return { name, status, summary };
}
