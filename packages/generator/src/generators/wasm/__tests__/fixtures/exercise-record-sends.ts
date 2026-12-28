/**
 * Drives Send and the Pending list of the browser stack over its own routes and a
 * real PGlite. Run by `record-sends.test.ts` in a child process, because PGlite
 * will not load under jsdom. Prints one JSON object on its last line.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Database } from "../../../../../templates/wasm/server/lib/db.js";
import { busRoutes } from "../../../../../templates/wasm/server/modules/bus.routes.js";

const { PGlite } = await import("@electric-sql/pglite");
const { pgcrypto } = await import("@electric-sql/pglite/contrib/pgcrypto");
const templates = join(import.meta.dirname, "../../../../../templates/wasm");

const db = new Database(await PGlite.create({ extensions: { pgcrypto } }));
await db.exec(readFileSync(join(templates, "app/schema.sys.sql"), "utf-8"));
const managed = `version INT DEFAULT 1, doc_status TEXT, doc_status_message TEXT, created_by UUID, updated_by UUID,
  created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ, deleted_at TIMESTAMPTZ, deleted_by UUID`;
await db.exec(`
  CREATE TABLE bus_order (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), title TEXT, status TEXT, ${managed});
  CREATE TABLE bus_note (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), title TEXT, ${managed});
`);

const text = (columnName: string) => ({ columnName, type: "string", displayName: columnName });
const model = {
  entities: [
    {
      name: "Order",
      tableName: "bus_order",
      routeName: "order",
      attributes: [text("title"), text("status")],
    },
    { name: "Note", tableName: "bus_note", routeName: "note", attributes: [text("title")] },
  ],
  workflows: [],
  sagas: [],
  hooks: [],
  rbac: {
    transitions: [
      { tableName: "bus_order", roles: ["Head Nurse"], edges: [{ from: "new", to: "done" }] },
    ],
  },
  lifecycle: {
    bus_order: {
      hasMachine: true,
      column: "status",
      draft: "draft",
      terminal: ["done"],
      edges: [{ from: "new", to: "done", event: "finish", label: "Done" }],
    },
  },
};

type User = { id: string; name: string; roles: string[]; isAdmin: boolean };
const role = async (name: string, isAdmin = false) =>
  (await db.insert("sys_role", { name, is_admin: isAdmin })).sys_role_id;
const roles: Record<string, string> = {
  Admin: await role("Admin", true),
  "Head Nurse": await role("Head Nurse"),
  Nurse: await role("Nurse"),
  Porter: await role("Porter"),
};
const person = async (name: string, held: string): Promise<User> => {
  const row = await db.insert("sys_user", {
    name,
    email: `${name.toLowerCase()}@example.com`,
    password_hash: "x",
  });
  await db.insert("sys_user_roles", { user_id: row.sys_user_id, role_id: roles[held] });
  return { id: row.sys_user_id, name, roles: [held], isAdmin: held === "Admin" };
};
const ada = await person("Ada", "Admin");
const head = await person("Hana", "Head Nurse");
const nia = await person("Nia", "Nurse");
const noor = await person("Noor", "Nurse");
const paul = await person("Paul", "Porter");
for (const role_name of ["Head Nurse", "Nurse"]) {
  await db.insert("sys_operation_access", {
    table_name: "bus_order",
    entity_name: "Order",
    operation: "read",
    role_name,
  });
}

const router = busRoutes(model);
const call = async (user: User, method: string, path: string, body?: unknown, version?: number) => {
  const response = await router.handle(
    new Request(`http://app${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        ...(version === undefined ? {} : { "if-match": `"${version}"` }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    { db, user }
  );
  return { status: response.status, body: await response.json() };
};
const pending = async (user: User, entity = "order") =>
  (await call(user, "GET", `/${entity}?awaiting=me&sort=title&order=asc`)).body.data?.map(
    (row: { title: string }) => row.title
  );
const order = async (title: string, status: string) =>
  (await db.insert("bus_order", { title, status })).id as string;

const waiting = await order("waiting", "new");
const draft = await order("draft", "draft");
const closed = await order("closed", "done");
const note = (await db.insert("bus_note", { title: "plain" })).id as string;

const offered = (await call(nia, "GET", `/order/${draft}/recipients`)).body;
const searched = (await call(nia, "GET", `/order/${draft}/recipients?search=noor`)).body;
const status = async (body: unknown, id = draft, by = nia) =>
  (await call(by, "POST", `/order/${id}/send`, body)).status;

const report = {
  people: offered.data.map((item: User) => item.name),
  roles: offered.roles,
  searched: searched.data.map((item: User) => item.name),
  before: { head: await pending(head), nia: await pending(nia) },
  refused: {
    nobody: await status({}),
    both: await status({ to: noor.id, toRole: "nurse" }),
    self: await status({ to: nia.id }),
    cannotOpen: await status({ to: paul.id }),
    roleCannotOpen: await status({ toRole: "porter" }),
    longNote: await status({ to: noor.id, note: "x".repeat(2001) }),
    closed: await status({ to: noor.id }, closed),
    senderCannotOpen: await status({ to: noor.id }, draft, paul),
  },
  sent: await status({ to: noor.id, note: " Please check " }),
  toRole: await status({ toRole: "nurse" }, waiting, head),
  after: { nia: await pending(nia), noor: await pending(noor) },
  why: (await call(noor, "GET", `/order/${draft}/received`)).body.map(
    ({ from, role: to, note: said }: Record<string, unknown>) => ({ from, role: to, note: said })
  ),
  roleDone: (await call(nia, "POST", `/order/${waiting}/received/done`, {})).body,
  afterRoleDone: { nia: await pending(nia), noor: await pending(noor) },
  // A table with no flow has no last status: only what was sent is waiting.
  noteSent: (await call(nia, "POST", `/note/${note}/send`, { to: paul.id })).status,
  notes: { paul: await pending(paul, "note"), noor: await pending(noor, "note") },
  moved: {},
  sendsOpen: 0,
};
// Whoever moves a record they were sent has done what was asked.
await call(ada, "POST", `/order/${waiting}/send`, { to: head.id });
report.moved = {
  status: (await call(head, "POST", `/order/${waiting}/transition`, { event: "finish" }, 1)).status,
  pending: await pending(head),
};
report.sendsOpen = await db.value(
  "SELECT COUNT(*)::int FROM sys_record_send WHERE done_at IS NULL AND record_id = $1",
  [waiting]
);
await db.close();
console.log(JSON.stringify(report));
// PGlite leaves its own exit code behind on close; reaching here is success.
process.exit(0);
