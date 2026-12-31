/**
 * Drives the browser stack's list search over its own routes and a real PGlite, on a record
 * named only after its parents. Run by `record-search.test.ts` in a child process, because
 * PGlite will not load under jsdom. Prints one JSON object on its last line.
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
const managed = `created_at TIMESTAMPTZ DEFAULT NOW(), deleted_at TIMESTAMPTZ`;
await db.exec(`
  CREATE TABLE bus_student (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), first_name TEXT, last_name TEXT, ${managed});
  CREATE TABLE bus_course (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), title TEXT, room TEXT, ${managed});
  CREATE TABLE bus_enrolment (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), student_id UUID, course_id UUID, ${managed});
`);

const declare = async (table: string, columns: Array<[string, string | null, boolean]>) => {
  const owner = await db.insert("sys_table", { name: table, table_name: table });
  let seq_no = 0;
  for (const [column_name, ref_table_name, is_identifier] of columns) {
    seq_no += 10;
    await db.insert("sys_column", {
      sys_table_id: owner.sys_table_id,
      name: column_name,
      column_name,
      ref_table_name,
      is_identifier,
      is_key: column_name === "id",
      seq_no,
      sys_reference_id: 10,
    });
  }
};
await declare("bus_student", [
  ["id", null, false],
  ["first_name", null, true],
  ["last_name", null, true],
]);
await declare("bus_course", [
  ["id", null, false],
  ["title", null, true],
  ["room", null, false],
]);
await declare("bus_enrolment", [
  ["id", null, false],
  ["student_id", "bus_student", true],
  ["course_id", "bus_course", true],
]);

const attribute = (columnName: string, type = "string") => ({ columnName, type });
const model = {
  entities: [
    {
      name: "Student",
      tableName: "bus_student",
      routeName: "student",
      attributes: [attribute("first_name"), attribute("last_name")],
    },
    {
      name: "Enrolment",
      tableName: "bus_enrolment",
      routeName: "enrolment",
      attributes: [attribute("student_id", "uuid"), attribute("course_id", "uuid")],
    },
  ],
  workflows: [],
  sagas: [],
  hooks: [],
  rbac: {},
  lifecycle: {},
};

const student = async (first_name: string, last_name: string) =>
  (await db.insert("bus_student", { first_name, last_name })).id;
const course = async (title: string) =>
  (await db.insert("bus_course", { title, room: "Attic" })).id;
const [ada, alan] = [await student("Ada", "Lovelace"), await student("Alan", "Turing")];
const [maths, music] = [await course("Maths"), await course("Music")];
await db.insert("bus_enrolment", { student_id: ada, course_id: maths });
await db.insert("bus_enrolment", { student_id: alan, course_id: music });

const router = busRoutes(model);
const user = { id: crypto.randomUUID(), name: "Admin", roles: ["Admin"], isAdmin: true };
const found = async (entity: string, search: string): Promise<number> => {
  const url = `http://app/${entity}?search=${encodeURIComponent(search)}`;
  return (await (await router.handle(new Request(url), { db, user })).json()).total;
};

console.log(
  JSON.stringify({
    wholeName: await found("student", "Ada Lovelace"),
    parent: await found("enrolment", "lovelace"),
    parentWhole: await found("enrolment", "Alan Turing"),
    either: await found("enrolment", "maths"),
    both: await found("enrolment", "a"),
    notShown: await found("enrolment", "Attic"),
    nobody: await found("enrolment", "Grace"),
  })
);
process.exit(0);
