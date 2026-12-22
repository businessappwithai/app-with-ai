/**
 * A protocol-faithful stand-in for Electric's HTTP shape endpoint, backed by real PostgreSQL.
 *
 * It exists to answer one question the unit tests cannot: does the device's sync client complete a
 * real round-trip over the wire — initial snapshot, incremental changes, offsets, handles,
 * `must-refetch` — against a server that is the actual system of record?
 *
 * What it is: the documented `GET /v1/shape` contract (table, where, offset, handle, live) served
 * from a change log maintained by triggers on the synced tables — which is what a CDC stream is.
 * What it is NOT: Electric. Electric's own implementation, its shape storage, its scaling
 * behavior and its exact ordering guarantees are not under test here, and ADR-0001 says so.
 */
import { createServer, type Server } from "node:http";
import pg from "pg";

export interface ShapeServer {
  port: number;
  /** Rows appended to the change log so far, for assertions. */
  logSize(): Promise<number>;
  close(): Promise<void>;
}

const SYNCED_TABLES = [
  "agent", "agent_type", "agent_memory", "conversation", "conversation_turn",
  "document_chunk", "local_business_cache",
] as const;

/** Creates the change log and one trigger per synced table. Idempotent. */
export async function installChangeLog(client: pg.Client): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS _shape_log (
      seq        bigserial PRIMARY KEY,
      table_name text NOT NULL,
      operation  text NOT NULL,
      row_key    text NOT NULL,
      value      jsonb NOT NULL,
      logged_at  timestamptz NOT NULL DEFAULT now()
    );

    CREATE OR REPLACE FUNCTION _shape_log_write() RETURNS trigger AS $$
    DECLARE
      payload jsonb;
      op text;
    BEGIN
      IF (TG_OP = 'DELETE') THEN
        payload := to_jsonb(OLD);
        op := 'delete';
      ELSIF (TG_OP = 'INSERT') THEN
        payload := to_jsonb(NEW);
        op := 'insert';
      ELSE
        payload := to_jsonb(NEW);
        op := 'update';
      END IF;

      INSERT INTO _shape_log (table_name, operation, row_key, value)
      VALUES (
        TG_TABLE_NAME,
        op,
        coalesce(payload ->> 'id', concat(payload ->> 'tenant_id', ':', payload ->> 'key')),
        payload
      );
      RETURN NULL;
    END;
    $$ LANGUAGE plpgsql;
  `);

  for (const table of SYNCED_TABLES) {
    await client.query(`
      DROP TRIGGER IF EXISTS ${table}_shape_log ON ${table};
      CREATE TRIGGER ${table}_shape_log
        AFTER INSERT OR UPDATE OR DELETE ON ${table}
        FOR EACH ROW EXECUTE FUNCTION _shape_log_write();
    `);
  }
}

interface LogRow {
  seq: string;
  operation: string;
  row_key: string;
  value: Record<string, unknown>;
}

export interface ShapeServerOptions {
  connectionString: string;
  /** Force the next request to be answered with `must-refetch`, as Electric does on compaction. */
  refetchOnce?: boolean;
}

export async function startShapeServer(options: ShapeServerOptions): Promise<ShapeServer> {
  const client = new pg.Client({ connectionString: options.connectionString });
  await client.connect();
  await installChangeLog(client);

  // The shape handle identifies one server-side shape instance; a client presenting a stale
  // handle is told to refetch, exactly as Electric does after compaction.
  const handle = `h${Date.now()}`;
  let refetchPending = options.refetchOnce === true;

  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://localhost");
      if (url.pathname !== "/v1/shape") {
        res.writeHead(404).end();
        return;
      }

      const table = url.searchParams.get("table") ?? "";
      const where = url.searchParams.get("where") ?? "";
      const offset = url.searchParams.get("offset") ?? "-1";
      const clientHandle = url.searchParams.get("handle");

      if (!SYNCED_TABLES.includes(table as (typeof SYNCED_TABLES)[number])) {
        res.writeHead(400, { "content-type": "application/json" })
          .end(JSON.stringify({ error: `unknown table ${table}` }));
        return;
      }

      if (refetchPending || (clientHandle !== null && clientHandle !== handle)) {
        refetchPending = false;
        res.writeHead(409, { "electric-handle": handle }).end();
        return;
      }

      try {
        const body: unknown[] = [];
        let nextOffset = offset;

        if (offset === "-1") {
          // Initial snapshot: the shape's current rows, filtered by its predicate.
          const snapshot = await client.query<Record<string, unknown>>(
            `SELECT * FROM ${table}${where === "" ? "" : ` WHERE ${where}`}`,
          );
          for (const row of snapshot.rows) {
            body.push({
              key: String(row["id"] ?? `${String(row["tenant_id"])}:${String(row["key"])}`),
              value: row,
              headers: { operation: "insert" },
            });
          }
          const head = await client.query<{ seq: string | null }>(
            "SELECT max(seq)::text AS seq FROM _shape_log",
          );
          nextOffset = `${head.rows[0]?.seq ?? "0"}_0`;
        } else {
          // Incremental: everything logged after the client's offset that still matches the shape.
          const since = Number.parseInt(offset.split("_")[0] ?? "0", 10);
          const changes = await client.query<LogRow>(
            `SELECT seq::text, operation, row_key, value FROM _shape_log
              WHERE table_name = $1 AND seq > $2 ORDER BY seq ASC LIMIT 500`,
            [table, since],
          );
          for (const change of changes.rows) {
            if (where !== "" && !(await matchesPredicate(client, table, change.value, where))) continue;
            body.push({
              key: change.row_key,
              value: change.value,
              headers: { operation: change.operation },
            });
          }
          const last = changes.rows[changes.rows.length - 1]?.seq;
          if (last !== undefined) nextOffset = `${last}_0`;
        }

        body.push({ headers: { control: "up-to-date" } });

        const payload = JSON.stringify(body);
        res.writeHead(200, {
          "content-type": "application/json",
          "electric-offset": nextOffset,
          "electric-handle": handle,
          "content-length": Buffer.byteLength(payload),
        });
        res.end(payload);
      } catch (e) {
        res.writeHead(500, { "content-type": "application/json" })
          .end(JSON.stringify({ error: String(e) }));
      }
    })();
  });

  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;

  return {
    port,
    logSize: async () => {
      const r = await client.query<{ n: string }>("SELECT count(*)::text AS n FROM _shape_log");
      return Number(r.rows[0]?.n ?? 0);
    },
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((e) => (e ? reject(e) : resolve()));
      });
      await client.end();
    },
  };
}

/**
 * Applies the shape's WHERE clause to a logged row. Evaluating it in the database keeps the
 * predicate semantics identical to the snapshot query rather than reimplementing SQL in JS.
 */
async function matchesPredicate(
  client: pg.Client,
  table: string,
  row: Record<string, unknown>,
  where: string,
): Promise<boolean> {
  // `table` is checked against SYNCED_TABLES before it reaches here, so it is not caller-shaped
  // input; the row itself is always bound as a parameter.
  const result = await client.query<{ ok: boolean }>(
    `SELECT (${where}) AS ok FROM jsonb_populate_record(NULL::${table}, $1::jsonb)`,
    [JSON.stringify(row)],
  ).catch(() => undefined);
  return result?.rows[0]?.ok ?? true;
}
