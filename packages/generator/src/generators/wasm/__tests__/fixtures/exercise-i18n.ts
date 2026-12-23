/**
 * Boots the browser stack's server on a real PGlite and drives its labels and
 * translations through the API. Run by `browser-i18n.test.ts` in a child
 * process, as `exercise-seed.ts` is. Prints one JSON object on its last line.
 */

import { createServer } from "../../../../../templates/wasm/server/index.js";
import { parseModel } from "../../../../pipeline/parse-model";
import { generateWasmApp } from "../../wasm-app.generator";

const { PGlite } = await import("@electric-sql/pglite");

const MODEL = `
%%category name: Selling; description: What is sold; entities: Order
%%category name: Office; entities: Memo
%%enum OrderStatus: new, closed_won
%%entity Order help: An order; icon: package
%%entity Memo help: A memo; icon: file
%%field Order.status enum: OrderStatus
%%field Order.due_on mandatory: @rush@=Y
%%section entity: Order; name: The order; rows: reference, status | rush, due_on
%%rbac role:clerk on Order.read
%%rbac role:boss on Memo.read
erDiagram
    Order {
        string id PK
        string reference "required"
        string status OPTIONAL
        boolean rush OPTIONAL
        date due_on OPTIONAL
    }
    Memo {
        string id PK
        string secret_text
    }

%% ===== order lifecycle =====
stateDiagram-v2
    %%workflow orderFlow entity: Order kind: state
    [*] --> new
    new --> closed_won : win
    closed_won --> [*]
`;

const app = generateWasmApp(parseModel([MODEL]), {
  name: "Words",
  version: "1.0.0",
  description: "probe",
  adminEmail: "admin@admin.com",
  adminPassword: "admin",
  adminName: "admin",
  sampleRecords: 2,
});
const server = await createServer({
  PGlite,
  log: () => {},
  readAsset: async (name: string) => {
    const file = app.files.get(name);
    if (file === undefined) throw new Error(`no asset ${name}`);
    return file;
  },
});

interface Answer {
  status: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- an answer is whatever its route sends
  body: any;
}

async function call(
  method: string,
  path: string,
  options: { token?: string; body?: unknown; headers?: Record<string, string> } = {}
): Promise<Answer> {
  const response = await server.handle(
    new Request(`http://app.local/api${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
        ...options.headers,
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    })
  );
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

const signIn = async (email: string) =>
  (await call("POST", "/auth/login", { body: { email, password: "admin" } })).body.token as string;

const { seededAccounts } = (await call("GET", "/auth/config")).body as {
  seededAccounts: Array<{ email: string; role: string }>;
};
const admin = await signIn("admin@admin.com");
const clerk = await signIn(seededAccounts.find(({ role }) => /clerk/i.test(role))!.email);
const FRENCH = { "Accept-Language": "fr" };

const put = (file: string, key: string, text: string | null, plural?: string) =>
  call("PUT", "/i18n/fr/translations", { token: admin, body: { file, key, text, plural } });
const labels = async (locale: string, token = admin) =>
  (await call("GET", `/i18n/${locale}/dictionary`, { token })).body;

const english = await labels("en");
const fields = (await call("GET", "/bus/order/fields/form", { token: admin })).body;
const grid = (await call("GET", "/bus/order/fields/grid", { token: admin })).body;
const reference = fields.find(
  (field: { column_name: string }) => field.column_name === "reference"
);

const report = {
  english: english.entries,
  fields: Object.fromEntries(
    fields.map((field: Record<string, unknown>) => [
      field.column_name,
      [field.i18n_key, field.group_i18n_key],
    ])
  ),
  statusValues: grid.find((field: { column_name: string }) => field.column_name === "status")
    ?.value_keys,
  clerkKeys: Object.keys((await labels("en", clerk)).entries),
  noSession: (await call("GET", "/i18n/en/dictionary")).status,
  signInWords: await call("GET", "/i18n/fr/ui").then(({ status, body }) => ({
    status,
    locale: body.locale,
    signIn: body.messages["login.signIn"],
  })),
  clerkMayNot: [
    (await call("GET", "/i18n/fr/translations", { token: clerk })).status,
    (await call("POST", "/i18n", { token: clerk, body: { locale: "fr" } })).status,
    (await call("DELETE", "/i18n/fr", { token: clerk })).status,
    (await call("PUT", "/i18n/fr/translations", { token: clerk, body: {} })).status,
  ],
  added: [
    (await call("POST", "/i18n", { token: admin, body: { locale: "fr" } })).status,
    (await call("POST", "/i18n", { token: admin, body: { locale: "fr" } })).status,
    (await call("POST", "/i18n", { token: admin, body: { locale: "not a language" } })).status,
    (await call("DELETE", "/i18n/en", { token: admin })).status,
  ],
  renamed: null as unknown,
  french: null as unknown,
  refusals: null as unknown,
  writes: null as unknown,
  changed: null as unknown,
  sheet: null as unknown,
  removeUsed: 0,
};

await put("dictionary", "window.order", "Commande", "Commandes");
await put("dictionary", reference.i18n_key, "Référence");
await put("dictionary", "state.order.closed_won", "Gagnée");
await put("api", "common.validationFailed", "La validation a échoué");
await put("api", "bus.fieldRequired", "{field} est obligatoire");
await put("api", "bus.requiredWhen", "{field} est obligatoire quand {logic}");
await put("api", "bus.noSuchRecord", "Aucun enregistrement {entity} : {id}");
report.french = {
  labels: (await labels("fr")).entries,
  region: (await labels("fr-CA")).locale,
  unknown: (await labels("de")).locale,
};

const missing = "00000000-0000-4000-8000-000000000000";
const refused = (body: unknown, headers = {}) =>
  call("POST", "/bus/order", { token: admin, body, headers });
report.refusals = {
  english: await refused({}),
  french: await refused({}, FRENCH),
  logic: await refused({ reference: "A", rush: true }, FRENCH),
  record: await call("GET", `/bus/order/${missing}`, { token: admin, headers: FRENCH }),
  unwritten: await call("GET", "/nowhere", { headers: FRENCH }),
};
report.writes = {
  unknownPlaceholder: (await put("api", "bus.fieldRequired", "{fild} manque")).status,
  unknownKey: (await put("ui", "no.suchKey", "x")).status,
  counted: (await call("GET", "/i18n/fr/translations", { token: admin })).body.entries
    .map(({ key }: { key: string }) => key)
    .filter((key: string) => key.startsWith("record.rows_"))
    .sort(),
};

// The dictionary is the source: rename a field and its label follows it.
const renamed = await call("PATCH", `/sys/fields/${reference.sys_field_id}`, {
  token: admin,
  body: { name: "Order number" },
});
report.renamed = {
  status: renamed.status,
  english: (await labels("en")).entries[reference.i18n_key],
  french: (await labels("fr")).entries[reference.i18n_key],
  blank: (
    await call("PATCH", `/sys/fields/${reference.sys_field_id}`, {
      token: admin,
      body: { name: " " },
    })
  ).status,
};
report.changed = (await call("GET", "/i18n/fr/translations", { token: admin })).body.entries.filter(
  (entry: { changed?: boolean }) => entry.changed
);

// A sheet: what can be used is saved, and the rest is answered in the language asked in.
const sheet = (entries: unknown, token = admin) =>
  call("POST", "/i18n/fr/translations", { token, body: { entries }, headers: FRENCH });
await put("api", "i18n.noSuchEntry", "Aucun texte ne s'appelle {key}.");
const answered = await sheet([
  { file: "dictionary", key: "window.memo", text: " Mémo ", plural: "Mémos" },
  { file: "ui", key: "common.save", text: "Enregistrer", source: "Keep" },
  { file: "ui", key: "common.cancel", text: "{who} annule" },
  { file: "ui", key: "no.suchKey", text: "x" },
]);
const { entries: after } = (await call("GET", "/i18n/fr/translations", { token: admin })).body;
report.sheet = {
  answered,
  memo: (await labels("fr")).entries["window.memo"],
  save: after.find((entry: { key: string }) => entry.key === "common.save"),
  clerk: (await sheet([], clerk)).status,
  notAList: (await sheet({})).status,
  tooMany: (await sheet(Array.from({ length: 1001 }, () => ({})))).status,
  notATranslation: (await sheet([{ file: "../x", key: "a", text: "b" }])).status,
};
report.removeUsed = (await call("DELETE", "/i18n/fr", { token: admin })).status;
const clearedByClerk = (await call("DELETE", "/i18n/fr/translations", { token: clerk })).status;
const cleared = await call("DELETE", "/i18n/fr/translations", { token: admin });
report.cleared = {
  clerk: clearedByClerk,
  some: cleared.body.cleared > 0,
  left: (await call("GET", "/i18n/fr/translations", { token: admin })).body.entries.filter(
    (entry: { text?: string }) => entry.text
  ).length,
  removed: (await call("DELETE", "/i18n/fr", { token: admin })).status,
};

console.log(JSON.stringify(report));
process.exit(0);
