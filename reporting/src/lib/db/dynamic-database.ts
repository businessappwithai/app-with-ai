import type { Kysely } from "kysely";

/**
 * A database whose tables are not known when this code is compiled: a data source a
 * person connected, or a table the platform creates at run time. Every table is a
 * name, every column a name, every value `unknown` until the code that reads it
 * checks what it is.
 */
export type DynamicDatabase = Record<string, Record<string, unknown>>;

/** A connection to a `DynamicDatabase`. */
export type DynamicKysely = Kysely<DynamicDatabase>;
