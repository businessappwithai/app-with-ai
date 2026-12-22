/**
 * SQL AST Validator with RBAC Checks
 *
 * Uses pgsql-ast-parser to:
 * 1. Parse generated SQL into AST
 * 2. Extract all accessed tables/views
 * 3. Validate RBAC permissions for accessed entities
 * 4. Provide detailed access violation reports
 */

import { astVisitor, parse } from "pgsql-ast-parser";
import { checkEntityAccess } from "@/lib/permissions/ds-rbac";
import { getLogger } from "@/lib/logging/logger";

export interface SQLAccessValidation {
  isValid: boolean;
  accessAllowed: boolean;
  tablesAccessed: string[];
  deniedTables: string[];
  warnings: string[];
  error?: string;
}

/**
 * There is one implementation of "may this user read this table", and it is not
 * in here.
 *
 * This module used to answer that question itself, against
 * `permission_level in ("read", "write", "admin")` — and **no permission the
 * product can create has ever been one of those three**. `checkEntityAccess` in
 * `@/lib/permissions/ds-rbac`, which the execution paths actually gate on,
 * reads the union the type declares and the permissions screen writes:
 * `select | insert | update | delete | all`. Two readings of one fact, and they
 * drifted, exactly as two readings of one fact do.
 *
 * Nothing noticed because nothing had ever *created* a `ds_entity_permissions`
 * row outside a manual test, and with no rows at all this function refuses on
 * the earlier "user has no roles in this data source" branch — the same denial,
 * for a different and entirely plausible reason. Seeding roles from a model's
 * `%%rbac` produced the first rows and with them the real behaviour.
 *
 * So the second implementation is gone. This delegates, which also buys the
 * system-admin bypass and the column restrictions it never had.
 */

/**
 * The tables and views a statement reads, as `name` or `schema.name`. A common table expression
 * is the statement's own name, not a table, so an unqualified reference to one is left out.
 *
 * Throws when the SQL does not parse: a statement this cannot read is one whose tables are not
 * known, and an access check over "no tables" would let it through.
 */
export function extractTablesFromSQL(sql: string): string[] {
  const tables = new Set<string>();
  const cteNames = new Set<string>();
  const visitor = astVisitor((v) => ({
    tableRef: (ref) => {
      tables.add(ref.schema ? `${ref.schema}.${ref.name}` : ref.name);
    },
    with: (statement) => {
      for (const binding of statement.bind) cteNames.add(binding.alias.name);
      v.super().with(statement);
    },
    withRecursive: (statement) => {
      cteNames.add(statement.alias.name);
      v.super().withRecursive(statement);
    },
  }));
  for (const statement of parse(sql)) visitor.statement(statement);
  return [...tables].filter((table) => !cteNames.has(table));
}

/**
 * Validate SQL RBAC access for a user on a data source
 *
 * Checks that the user's role has permission to access all tables
 * mentioned in the generated SQL
 */
export async function validateSQLRBACAccess(
  userId: string,
  dataSourceId: string,
  sql: string
): Promise<SQLAccessValidation> {
  try {
    // Step 1: Extract tables from SQL. A statement that does not parse throws, and the catch
    // below refuses it.
    const tablesAccessed = extractTablesFromSQL(sql);

    if (tablesAccessed.length === 0) {
      return {
        isValid: true,
        accessAllowed: true,
        tablesAccessed: [],
        deniedTables: [],
        warnings: [],
      };
    }

    // Step 2: Ask the one implementation which of them this user may read.
    const results = await checkEntityAccess(
      userId,
      dataSourceId,
      tablesAccessed.map((qualified) => {
        const dot = qualified.indexOf(".");
        return dot < 0
          ? { name: qualified, schema: undefined, type: "table" as const }
          : {
              name: qualified.slice(dot + 1),
              schema: qualified.slice(0, dot),
              type: "table" as const,
            };
      })
    );

    const deniedTables = results.filter((r) => !r.hasAccess).map((r) => r.entity);

    // Step 5: Return validation result
    return {
      isValid: true,
      accessAllowed: deniedTables.length === 0,
      tablesAccessed,
      deniedTables,
      warnings:
        deniedTables.length > 0
          ? [
              `Access denied to tables: ${deniedTables.join(", ")}. These tables are not accessible in your role.`,
            ]
          : [],
      ...(deniedTables.length > 0 && {
        error: `Permission denied for tables: ${deniedTables.join(", ")}`,
      }),
    };
  } catch (error) {
    getLogger("nlquery").event("nlquery.translate.failed", {
      what: "RBAC validation error",
      err: error,
    });
    return {
      isValid: false,
      accessAllowed: false,
      tablesAccessed: [],
      deniedTables: [],
      warnings: [],
      error: `Failed to validate RBAC access: ${error instanceof Error ? error.message : "Unknown error"}`,
    };
  }
}

/**
 * Check if table exists in accessible schema for a data source
 */
export async function isTableAccessible(
  userId: string,
  dataSourceId: string,
  tableName: string
): Promise<boolean> {
  try {
    // Delegated for the same reason as above: one answer to one question.
    const [result] = await checkEntityAccess(userId, dataSourceId, [
      { name: tableName, schema: undefined, type: "table" as const },
    ]);
    return !!result?.hasAccess;
  } catch (error) {
    getLogger("nlquery").event("nlquery.translate.failed", {
      what: "Table access check failed",
      err: error,
    });
    return false;
  }
}
