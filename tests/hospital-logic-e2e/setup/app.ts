/// <reference types="bun" />
/**
 * The generated hospital application, as this suite sees it.
 *
 * Everything model-shaped — the entities, their fields, the 51 status machines,
 * the role accounts the seed created, a factory that satisfies foreign keys and
 * unique indexes — already exists in the generated application's own
 * `tests/harness/`, written by the generator from the same model. This module
 * loads that harness at runtime instead of keeping a second copy here: a second
 * factory would be a second answer to "what is a valid Admission", and the two
 * would drift the first time the model changed.
 *
 * The path is `HOSPITAL_APP_DIR` (default: `hospital-app` beside this
 * repository). The harness is imported dynamically, so this repository's own
 * type-check never needs the generated tree to exist; the interfaces below
 * describe the part of it the suite uses.
 */

import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

/** Where the generated hospital application lives. */
export const APP_DIR = resolve(
  process.env.HOSPITAL_APP_DIR ?? join(import.meta.dir, "..", "..", "..", "..", "hospital-app")
);

const HARNESS = join(APP_DIR, "tests", "harness", "index.ts");

export interface FieldMeta {
  name: string;
  displayName: string;
  type: string;
  required: boolean;
  unique: boolean;
  isForeignKey: boolean;
  maxLength?: number;
  enumValues?: string[];
}

export interface EntityMeta {
  name: string;
  tableName: string;
  route: string;
  displayName: string;
  fields: FieldMeta[];
}

export interface StateEdge {
  from: string;
  to: string;
  trigger: string;
}

export interface StateMachine {
  entity: string;
  tableName: string;
  statusField: string;
  initial: string;
  terminal: string[];
  edges: StateEdge[];
}

export interface RoleAccount {
  email: string;
  declaredAs: string;
  isAdmin: boolean;
}

export interface RequestOptions {
  headers?: Record<string, string>;
  allowFailure?: boolean;
  absolute?: boolean;
}

export interface ApiResponse<T = Json> {
  status: number;
  ok: boolean;
  data: T;
  headers: Headers;
  raw: string;
}

/** A JSON value the API answered with; read with the helpers in `api.ts`. */
// A response body is untyped data by nature; every read narrows it.
export type Json = unknown;

export interface HttpClient {
  get<T = Json>(path: string, options?: RequestOptions): Promise<ApiResponse<T>>;
  post<T = Json>(path: string, body?: unknown, options?: RequestOptions): Promise<ApiResponse<T>>;
  put<T = Json>(path: string, body?: unknown, options?: RequestOptions): Promise<ApiResponse<T>>;
  patch<T = Json>(path: string, body?: unknown, options?: RequestOptions): Promise<ApiResponse<T>>;
  delete<T = Json>(path: string, options?: RequestOptions): Promise<ApiResponse<T>>;
}

export interface GeneratedHarness {
  harness: {
    client: HttpClient;
    setup(): Promise<void>;
    createWithParents(
      entity: EntityMeta,
      overrides?: Record<string, unknown>
    ): Promise<Record<string, Json> | null>;
    buildValidRecord(
      entity: EntityMeta,
      overrides?: Record<string, unknown>
    ): Promise<Record<string, Json>>;
  };
  HttpClient: new () => HttpClient;
  login(client: HttpClient, email: string, password: string): Promise<unknown>;
  entities: EntityMeta[];
  stateMachines: StateMachine[];
  roleAccounts: RoleAccount[];
  transforms: Array<{ tableName: string; column: string }>;
  getEntity(name: string): EntityMeta;
  columnsNamedByRefusals(tableName: string): Set<string>;
  firstUnruledNumericField(entity: EntityMeta): FieldMeta | undefined;
  /** The roles the model admits to an operation on a route; null when it names none. */
  rolesFor(route: string, operation: "create" | "read" | "update" | "delete"): string[] | null;
}

if (!existsSync(HARNESS)) {
  throw new Error(
    `No generated hospital application at ${APP_DIR} (looked for ${HARNESS}).\n` +
      "Generate one first — see tests/hospital-logic-e2e/README.md — or set HOSPITAL_APP_DIR."
  );
}

/** The generated harness, loaded once per test process. */
export const generated = (await import(HARNESS)) as GeneratedHarness;

export const { harness, entities, stateMachines, roleAccounts } = generated;

/** The entity a table name, route or model name refers to. */
export const entity = (name: string): EntityMeta => generated.getEntity(name);
