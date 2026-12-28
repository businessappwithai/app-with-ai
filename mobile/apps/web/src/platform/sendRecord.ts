import type { RemoteAgentStore, Result } from "@lap/agent-domain";
import { ok } from "@lap/agent-domain";
import type { EditScope, EditTarget } from "./editRecord.js";

/**
 * ADR-0021 — sending a record to a colleague or to a role, and finishing one that was sent here.
 *
 * Who is offered (`send_recipients`) is the application's answer: the roles that may open this type
 * of record, and the people who hold one. Sending (`send_record`) and Mark as done
 * (`finish_received`) take the save route, as the signed-in person, and the application judges both.
 */

/** The application's own limit on a note. */
export const MAX_NOTE = 2_000;

export interface Recipients {
  roles: { key: string; name: string; people?: number }[];
  people: { id: string; name: string; roles: string[] }[];
  /** More people match than are listed. */
  more: boolean;
}

export type Recipient = { kind: "role"; key: string; name: string } | { kind: "person"; id: string; name: string };

export async function findRecipients(
  remote: RemoteAgentStore, scope: EditScope, target: EditTarget, search: string,
): Promise<Result<Recipients>> {
  const words = search.trim();
  const result = await remote.fetchBusinessData({
    ...scope, service: "appwithai", operation: "send_recipients",
    arguments: { entity: target.entity, id: target.id, ...(words === "" ? {} : { search: words }) },
  });
  if (!result.ok) return result;
  const rows = (v: unknown): Record<string, unknown>[] =>
    (Array.isArray(v) ? v : []).filter((r): r is Record<string, unknown> => r !== null && typeof r === "object");
  const { roles, people, more } = result.value.data;
  return ok({
    roles: rows(roles).flatMap((r) => typeof r["key"] === "string" && typeof r["name"] === "string"
      ? [{ key: r["key"], name: r["name"], ...(typeof r["people"] === "number" ? { people: r["people"] } : {}) }] : []),
    people: rows(people).flatMap((r) => typeof r["id"] === "string" && typeof r["name"] === "string"
      ? [{ id: r["id"], name: r["name"],
        roles: (Array.isArray(r["roles"]) ? r["roles"] : []).filter((n): n is string => typeof n === "string") }] : []),
    more: more === true,
  });
}

/** Sends it, and says who it went to as the application named them. */
export async function sendRecord(
  remote: RemoteAgentStore, scope: EditScope, target: EditTarget, to: Recipient, note: string,
): Promise<Result<string>> {
  const words = note.trim();
  const result = await remote.updateBusinessData({
    ...scope, service: "appwithai", operation: "send_record",
    arguments: {
      entity: target.entity, id: target.id,
      ...(to.kind === "role" ? { toRole: to.key } : { to: to.id }),
      ...(words === "" ? {} : { note: words }),
    },
  });
  if (!result.ok) return result;
  const name = result.value.data["sentTo"];
  return ok(typeof name === "string" ? name : to.name);
}

/** Takes a record off the person's Pending list. */
export async function finishReceived(
  remote: RemoteAgentStore, scope: EditScope, target: EditTarget,
): Promise<Result<EditTarget>> {
  const result = await remote.updateBusinessData({
    ...scope, service: "appwithai", operation: "finish_received",
    arguments: { entity: target.entity, id: target.id },
  });
  return result.ok ? ok(target) : result;
}
