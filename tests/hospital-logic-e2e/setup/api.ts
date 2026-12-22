/// <reference types="bun" />
/**
 * The calls every suite makes, each one a thin wrapper over the application's API.
 *
 * Nothing here decides an outcome: a wrapper returns the response and the test
 * asserts on it. What the wrappers do add is bookkeeping — every rule, workflow
 * and status flow created is registered, so the file's `afterAll` can remove it
 * and the run report can count it — and the one discipline every press needs,
 * `If-Match` with the record's current version.
 */

import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  generated,
  harness,
  roleAccounts,
  type ApiResponse,
  type EntityMeta,
  type HttpClient,
  type Json,
} from "./app";
import { entityOf, quiet } from "./columns";
import { KEEP, RESULTS_DIR, RUN_TOKEN } from "./run";

/** Column values, as sent to the API or read back from it. */
export type Rec = Record<string, Json>;

/** A record as the API stores it: its id and version, its lifecycle phase, then its columns. */
export interface StoredRecord extends Rec {
  id: string;
  version: number;
  doc_status?: string;
  doc_status_message?: string | null;
}

/** What an action button answers: the record as the move left it, and the phases it ran. */
export interface PressAnswer extends StoredRecord {
  ranWorkflows?: string[];
}

/** One page of a list endpoint. */
export interface Listing<T> {
  items?: T[];
  total?: number;
  hasMore?: boolean;
}

/** What a refusal carries. Every member is optional: an answer is read, never trusted. */
export interface ErrorAnswer {
  message?: string;
  code?: string;
  errors?: unknown[];
  details?: { code?: string; phase?: string; workflow?: string };
}

/** The error answer in a response, or an empty one when the body is not an object. */
export function errorOf(response: ApiResponse): ErrorAnswer {
  const body = response.data;
  return body !== null && typeof body === "object" && !Array.isArray(body)
    ? (body as ErrorAnswer)
    : {};
}

/** A stored row of `sys_rule_definitions`, as `/rules` answers it. */
export interface RuleRow {
  id: string;
  version: number;
  title?: string | null;
  rule_name?: string;
}

/** A stored row of `sys_workflow_definitions`, as `/workflow-definitions` answers it. */
export interface WorkflowDefinitionRow {
  id: string;
  name: string;
  entity_name: string;
  operation: string;
}

/** `/workflows/transitions`: the drawn edges, by table. */
export interface TransitionListing {
  byTable?: Record<string, Array<{ from: string; to: string }>>;
}

/** A value read back from the API that carries a record's id and version. */
const isStored = (value: Rec | null | undefined): value is StoredRecord =>
  typeof value?.id === "string" && value.version !== undefined;

let readyOnce: Promise<void> | null = null;

/** Wait for the backend and sign in as the administrator, once per process. */
export function ready(): Promise<void> {
  readyOnce ??= harness.setup();
  return readyOnce;
}

/** The administrator's client. */
export const admin = (): HttpClient => harness.client;

const ROLE_PASSWORD = process.env.E2E_ROLE_PASSWORD ?? "admin123";
const roleSessions = new Map<string, Promise<HttpClient>>();

/** A client signed in as the seeded account of a model role (`nurse`, `doctor`, …). */
export function signedInAs(role: string): Promise<HttpClient> {
  let session = roleSessions.get(role);
  if (!session) {
    const account = roleAccounts.find((a) => a.declaredAs === role);
    if (!account) throw new Error(`The hospital model has no seeded account for role ${role}`);
    session = (async () => {
      const client = new generated.HttpClient();
      await generated.login(client, account.email, ROLE_PASSWORD);
      return client;
    })();
    roleSessions.set(role, session);
  }
  return session;
}

const loose = { allowFailure: true };

/** Short text for a failed assertion's message: status and the first of the body. */
export const explain = (response: ApiResponse): string =>
  `${response.status} ${response.raw.slice(0, 400)}`;

// ── Records ────────────────────────────────────────────────────────────────

/** A valid record of a table, its parents created as needed. Throws with the API's reason. */
export async function createRecord(table: string, overrides: Rec = {}): Promise<StoredRecord> {
  const entity = entityOf(table);
  overrides = quiet(table, overrides);
  const created = await harness.createWithParents(entity, overrides);
  if (isStored(created)) return created;
  const attempt = await admin().post<StoredRecord>(
    `/bus/${entity.route}`,
    await harness.buildValidRecord(entity, overrides),
    loose
  );
  if (attempt.ok && isStored(attempt.data)) return attempt.data;
  throw new Error(`Could not create a ${table}: ${explain(attempt)}`);
}

/** A create that is allowed to fail: the response is the assertion's subject. */
export async function tryCreate(table: string, overrides: Rec, client: HttpClient = admin()) {
  const entity = entityOf(table);
  const body = await harness.buildValidRecord(entity, quiet(table, overrides));
  return client.post(`/bus/${entity.route}`, body, loose);
}

export const routeOf = (table: string): string => entityOf(table).route;

export const read = (table: string, id: string) =>
  admin().get<StoredRecord>(`/bus/${routeOf(table)}/${id}`, loose);

export async function readRecord(table: string, id: string): Promise<StoredRecord> {
  const response = await read(table, id);
  if (!response.ok) throw new Error(`Could not read ${table}/${id}: ${explain(response)}`);
  return response.data;
}

export const patch = (table: string, id: string, changes: Rec, client: HttpClient = admin()) =>
  client.patch<StoredRecord>(`/bus/${routeOf(table)}/${id}`, changes, loose);

export const remove = (table: string, id: string, client: HttpClient = admin()) =>
  client.delete<Rec>(`/bus/${routeOf(table)}/${id}`, loose);

export interface Press {
  event?: string;
  to?: string;
  data?: Rec;
}

/**
 * Press an action button. `ifMatch` defaults to the record's current version, read
 * fresh; pass a string to send a particular one, or null to send none.
 */
export async function press(
  table: string,
  id: string,
  move: Press,
  options: { ifMatch?: string | null; client?: HttpClient } = {}
) {
  const client = options.client ?? admin();
  let ifMatch = options.ifMatch;
  if (ifMatch === undefined) ifMatch = `"${(await readRecord(table, id)).version}"`;
  return client.post<PressAnswer>(`/bus/${routeOf(table)}/${id}/transition`, move, {
    allowFailure: true,
    headers: ifMatch === null ? {} : { "If-Match": ifMatch },
  });
}

export interface Action {
  event: string;
  to: string;
  /** `move` along a drawn edge, or `reopen` on a Final record. */
  kind?: string;
  restricted?: boolean;
  roles?: string[];
}

export async function actionsOf(
  table: string,
  id: string,
  client: HttpClient = admin()
): Promise<Action[]> {
  const response = await client.get<Action[] | { data?: Action[] }>(
    `/bus/${routeOf(table)}/${id}/actions`,
    loose
  );
  if (!response.ok)
    throw new Error(`Could not list the actions of ${table}/${id}: ${explain(response)}`);
  const body = response.data;
  return Array.isArray(body) ? body : (body?.data ?? []);
}

// ── Workflow runs ──────────────────────────────────────────────────────────

export interface Run {
  workflow_name: string;
  operation: string;
  status: string;
  error_details: string | null;
  mutations_applied: Json;
}

export async function runsOf(table: string, id: string): Promise<Run[]> {
  const response = await admin().get<Run[] | { data?: Run[] }>(
    `/workflows/entity/${table}/${id}?limit=100`,
    loose
  );
  const body = response.data;
  return Array.isArray(body) ? body : (body?.data ?? []);
}

/** The runs of one workflow on one record, waiting briefly for one to finish. */
export async function runsNamed(
  table: string,
  id: string,
  workflow: string,
  waitMs = 4000
): Promise<Run[]> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const runs = (await runsOf(table, id)).filter((r) => r.workflow_name === workflow);
    if ((runs.length > 0 && runs.every((r) => r.status !== "draft")) || Date.now() > deadline)
      return runs;
    await Bun.sleep(150);
  }
}

// ── Rules, workflows and status flows ──────────────────────────────────────

export type Operation = "CREATE" | "UPDATE" | "DELETE" | "ALL";

type Kind = "rule" | "workflow" | "flow";
const created: Array<{ kind: Kind; id: string }> = [];

export async function createRule(input: {
  table: string;
  name: string;
  operation: Operation | "READ";
  jdm: unknown;
  title?: string;
  client?: HttpClient;
}) {
  const response = await (input.client ?? admin()).post<Rec>(
    "/rules",
    {
      entityName: input.table,
      ruleName: input.name,
      operation: input.operation,
      jdmContent: input.jdm,
      ...(input.title ? { title: input.title } : {}),
    },
    loose
  );
  if (response.ok && response.data?.id)
    created.push({ kind: "rule", id: String(response.data.id) });
  return response;
}

/** Create a rule the test needs to exist. Throws with the API's reason. */
export async function mustCreateRule(input: Parameters<typeof createRule>[0]): Promise<string> {
  const response = await createRule(input);
  if (!response.ok) throw new Error(`Rule ${input.name} was refused: ${explain(response)}`);
  return String(response.data.id);
}

export const updateRule = (id: string, changes: Rec) =>
  admin().put<Rec>(`/rules/${id}`, changes, loose);

/** Deactivate a rule, then purge it — the only order the API allows. */
export async function deleteRule(id: string): Promise<void> {
  await admin().put(`/rules/${id}`, { isActive: false }, loose);
  await admin().delete(`/rules/${id}?permanent=true`, loose);
}

export async function createWorkflow(input: {
  name: string;
  table: string;
  operation: string;
  mermaid: string;
  kind?: "automation" | "state";
  triggerType?: "automatic" | "rule";
  isActive?: boolean;
  client?: HttpClient;
}) {
  const response = await (input.client ?? admin()).post<Rec>(
    "/workflow-definitions",
    {
      name: input.name,
      kind: input.kind ?? "automation",
      entityName: input.table,
      operation: input.operation,
      mermaid: input.mermaid,
      ...(input.triggerType ? { triggerType: input.triggerType } : {}),
      ...(input.isActive === undefined ? {} : { isActive: input.isActive }),
    },
    loose
  );
  if (response.ok && response.data?.id) {
    created.push({
      kind: input.kind === "state" ? "flow" : "workflow",
      id: String(response.data.id),
    });
  }
  return response;
}

export async function mustCreateWorkflow(
  input: Parameters<typeof createWorkflow>[0]
): Promise<string> {
  const response = await createWorkflow(input);
  if (!response.ok) throw new Error(`Workflow ${input.name} was refused: ${explain(response)}`);
  return String(response.data.id);
}

export const updateWorkflow = (id: string, changes: Rec) =>
  admin().put<Rec>(`/workflow-definitions/${id}`, changes, loose);

export const deleteWorkflow = (id: string) =>
  admin().delete<Rec>(`/workflow-definitions/${id}`, loose);

/** Create a status flow — a `kind: state` definition — from a diagram. */
export const createFlow = (table: string, name: string, diagram: string, client?: HttpClient) =>
  createWorkflow({ name, table, operation: "UPDATE", mermaid: diagram, kind: "state", client });

export interface Lifecycle {
  column: string;
  hasMachine: boolean;
  afterDraft: string;
  terminal: string[];
  edges: Array<{ from: string; to: string; event: string; label: string }>;
  values: string[];
}

export async function lifecycleOf(table: string): Promise<Lifecycle | undefined> {
  const response = await admin().get<Record<string, Lifecycle>>("/lifecycles", loose);
  return response.data?.[table];
}

/** Remove everything this process created, unless the run keeps it. Flows first. */
export async function cleanup(): Promise<void> {
  if (KEEP) return;
  const order: Kind[] = ["flow", "workflow", "rule"];
  for (const kind of order) {
    for (const item of created.filter((c) => c.kind === kind)) {
      if (kind === "rule") await deleteRule(item.id);
      else await deleteWorkflow(item.id);
    }
  }
  created.length = 0;
}

// ── The run report ─────────────────────────────────────────────────────────

export type Category = "rule" | "workflow" | "status-flow" | "edge-case";

export interface Outcome {
  category: Category;
  scenario: string;
  table: string;
  kind: string;
  /** What the test did to a record to see the rule, workflow or flow act. */
  exercised: string;
}

const shard = join(RESULTS_DIR, `${process.pid}.jsonl`);

/** Record that a scenario created its artifact and saw it act on a real record. */
export function recordOutcome(outcome: Outcome): void {
  mkdirSync(RESULTS_DIR, { recursive: true });
  appendFileSync(
    shard,
    `${JSON.stringify({ ...outcome, token: RUN_TOKEN, at: new Date().toISOString() })}\n`
  );
}

export type { EntityMeta, HttpClient };
