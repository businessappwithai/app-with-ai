/**
 * A record sent to somebody, with a note, and the Pending list it appears on.
 *
 * The same contract as the NestJS stack's `record-send.service.ts`: a record goes
 * to one person or to one role, only to somebody who may read it, and stays on
 * their Pending list until they mark it done or move the record. A send to a role
 * ends for the whole role with the first who does. Sending gives nobody access.
 *
 * `sys_role` has no key here, so a role is kept under its folded name
 * (`roleKey`), the way `%%rbac` matches one.
 */

import { badRequest, conflict } from "./http.js";
import { ident } from "./db.js";
import { checkOperationAccess, holdsRole, roleKey } from "./guards.js";
import { isLocked, lifecycleOf, mayPress, movesFrom } from "./lifecycle.js";
import { say } from "./say.js";

const SHOWN = 50;
const NOTE_LIMIT = 2000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Everybody but `me` who may read the table, with the roles they hold. */
async function readers(db, tableName, me) {
  const allowed = (
    await db.query(
      `SELECT role_name FROM sys_operation_access
        WHERE table_name = $1 AND operation IN ('read', '*') AND is_active = true`,
      [tableName]
    )
  ).map((row) => row.role_name);
  const held = await db.query(
    `SELECT u.sys_user_id AS id, u.name, u.email, r.name AS role, r.is_admin
       FROM sys_user u
       LEFT JOIN sys_user_roles ur ON ur.user_id = u.sys_user_id AND ur.is_active = true
       LEFT JOIN sys_role r ON r.sys_role_id = ur.role_id
      WHERE u.is_active IS NOT FALSE AND u.sys_user_id <> $1
      ORDER BY u.name, u.email, r.name`,
    [me]
  );
  const mayRead = (roles, isAdmin) => allowed.length === 0 || holdsRole({ roles, isAdmin }, allowed);

  const people = new Map();
  const roles = new Map();
  for (const row of held) {
    const person = people.get(row.id) ?? {
      id: row.id, name: row.name, email: row.email, roles: [], isAdmin: false,
    };
    people.set(row.id, person);
    if (!row.role) continue;
    person.roles.push(row.role);
    if (row.is_admin) person.isAdmin = true;
    if (!mayRead([row.role], row.is_admin === true)) continue;
    const key = roleKey(row.role);
    const role = roles.get(key) ?? { key, name: row.role, people: 0 };
    role.people += 1;
    roles.set(key, role);
  }
  return {
    people: [...people.values()]
      .filter((person) => mayRead(person.roles, person.isAdmin))
      .map(({ isAdmin: _isAdmin, ...person }) => person),
    roles: [...roles.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/** Who this record can be sent to: people (`data`) and roles, but never the caller. */
export async function recipients(db, tableName, user, search = "") {
  const wanted = search.trim().toLowerCase();
  const has = (...texts) => texts.some((text) => String(text ?? "").toLowerCase().includes(wanted));
  const { people, roles } = await readers(db, tableName, user.id);
  const found = people.filter((person) => has(person.name, person.email, ...person.roles));
  return {
    data: found.slice(0, SHOWN),
    more: found.length > SHOWN,
    roles: roles.filter((role) => has(role.name)),
  };
}

/** Send `record` to `{ to }` or `{ toRole }`, with a `{ note }`. */
export async function sendRecord(db, model, tableName, record, user, body) {
  const to = typeof body?.to === "string" ? body.to.toLowerCase() : "";
  const toRole = typeof body?.toRole === "string" ? body.toRole : "";
  // One or the other: a send to both would be two, each finished on its own.
  if (toRole ? to : !UUID.test(to)) throw badRequest(say("bus.sendChooseSomeone"));
  if (to === user.id) throw badRequest(say("bus.sendNotToYourself"));
  const note = typeof body?.note === "string" ? body.note.trim() : "";
  if (note.length > NOTE_LIMIT) throw badRequest(say("bus.sendNoteTooLong", { limit: NOTE_LIMIT }));
  const lifecycle = lifecycleOf(model, tableName);
  if (lifecycle && isLocked(lifecycle, record[lifecycle.column])) {
    throw conflict(say("bus.sendRecordClosed"));
  }

  const open = await readers(db, tableName, user.id);
  const role = toRole ? open.roles.find((item) => item.key === toRole) : null;
  if (toRole && !role) throw badRequest(say("bus.sendRoleCannotOpen"));
  const person = toRole ? null : open.people.find((item) => item.id === to);
  if (!toRole && !person) throw badRequest(say("bus.sendPersonCannotOpen"));

  await db.insert("sys_record_send", {
    table_name: tableName,
    record_id: record.id,
    note: note || null,
    sent_by: user.id,
    sent_by_name: user.name ?? null,
    sent_to: person?.id ?? null,
    sent_to_role: role?.key ?? null,
    sent_to_role_name: role?.name ?? null,
  });
  return { sentTo: role ? { role: role.key, name: role.name } : { id: person.id, name: person.name } };
}

/** SQL for "open, and sent to this person or by somebody else to a role they hold". */
function openTo(tableName, user, parameters) {
  const bind = (value) => `$${parameters.push(value)}`;
  const me = bind(user.id);
  const roles = (user.roles ?? []).map((role) => bind(roleKey(role)));
  const theirs = roles.length ? ` OR (sent_by <> ${me} AND sent_to_role IN (${roles.join(", ")}))` : "";
  return `(table_name = ${bind(tableName)} AND done_at IS NULL AND (sent_to = ${me}${theirs}))`;
}

/** What was sent to this person about these records and is still open, newest first, by record id. */
export async function received(db, tableName, ids, user) {
  const byRecord = new Map();
  if (ids.length === 0) return byRecord;
  const parameters = [];
  const open = openTo(tableName, user, parameters);
  const rows = await db.query(
    `SELECT record_id, sent_by_name, sent_to_role_name, note, created_at FROM sys_record_send
      WHERE ${open} AND record_id IN (${ids.map((id) => `$${parameters.push(id)}`).join(", ")})
      ORDER BY created_at DESC`,
    parameters
  );
  for (const row of rows) {
    const list = byRecord.get(row.record_id) ?? [];
    list.push({
      from: row.sent_by_name,
      role: row.sent_to_role_name,
      note: row.note,
      at: new Date(row.created_at).toISOString(),
    });
    byRecord.set(row.record_id, list);
  }
  return byRecord;
}

/** Close everything open for this person on this record. */
export async function receivedDone(db, tableName, id, user) {
  const parameters = [];
  const open = openTo(tableName, user, parameters);
  const rows = await db.query(
    `UPDATE sys_record_send SET done_at = NOW()
      WHERE ${open} AND record_id = $${parameters.push(id)} RETURNING record_id`,
    parameters
  );
  return { done: rows.length };
}

/**
 * The Pending list (`?awaiting=me`) as one SQL condition: a record sent to this
 * person, or one in a status they have a move out of. Never one in its last
 * status, whoever sent it: it is closed and nothing is left to do on it.
 */
export async function pendingCondition(db, model, tableName, user, parameters) {
  const either = [`id IN (SELECT record_id FROM sys_record_send WHERE ${openTo(tableName, user, parameters)})`];
  const lifecycle = lifecycleOf(model, tableName);
  if (!lifecycle?.hasMachine) return either[0];

  const column = ident(lifecycle.column);
  const list = (values) => values.map((value) => `$${parameters.push(value)}`).join(", ");
  const mayUpdate = () =>
    checkOperationAccess(db, user, tableName, "update").then(() => true, () => false);
  const states = [];
  for (const from of new Set(lifecycle.edges.map((edge) => edge.from))) {
    for (const move of movesFrom(lifecycle, from)) {
      if (move.kind !== "move") continue;
      if (!(await mayPress(user, model, tableName, move, mayUpdate)).allowed) continue;
      states.push(from);
      break;
    }
  }
  if (states.length) either.push(`${column} IN (${list(states)})`);
  const closed = lifecycle.terminal.length
    ? `COALESCE(${column}, '') NOT IN (${list(lifecycle.terminal)}) AND `
    : "";
  return `(${closed}(${either.join(" OR ")}))`;
}
