/**
 * The assistant reaches the two products' data through their MCP servers and nothing else
 * (docs/mcp-only-migration-plan.md, a hard cutover).
 *
 * Read off the source rather than a list of files, so a client added tomorrow is held tomorrow:
 *
 *   - no source file names a product's REST data route (`/api/bus`, `/api/me`, `/api/sys`, or the
 *     reporting platform's `/api/search`, `/api/reports`, `/api/charts`, …);
 *   - every `fetch(` that is not the MCP client's own goes to one of the handshakes that carry no
 *     data: the browser's sign-in proxy (`/api/auth/`) and the reporting delegation
 *     (`/api/chat/delegate`) — or is not a product at all (the Buzz relay). `scripts/` is local
 *     tooling (the stand-in model, the gateway, the preview server) and is not read.
 *
 * And over the stand-in products, which answer no REST data route: a whole conversation's worth of
 * tools reaches them only as `POST …/api/mcp`, apart from the two handshakes.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { ActionStore } from "../actions";
import { createAssistant } from "../app";
import { MemoryAuditLog } from "../audit";
import { loadConfig } from "../config";
import { AppClient, ReportClient, delegateReportSession } from "../products";
import { buildTools } from "../tools";
import { MemoryTicketStore, TicketService } from "../tickets";
import { SECRET, productRequests, startFakeApp, startFakeReport, writes } from "./fakes";
import { callTool, proposalOf } from "./tool-call";

const root = resolve(import.meta.dir, "../../..");
const sources = [...new Bun.Glob("src/**/*.{ts,tsx}").scanSync({ cwd: root })]
  .concat([...new Bun.Glob("openbot-app/appwithai/**/*.{ts,tsx}").scanSync({ cwd: root })])
  .concat(["server.ts"])
  .filter((path) => !/(^|\/)__tests__\//.test(path) && !/\.test\.tsx?$/.test(path));

const PRODUCT_REST =
  /\/api\/(bus|me|sys|search|reports|charts|dashboards|queries|saved-queries|records|datasets|jobs|data-sources)\b/;

describe("the assistant reaches product data only through MCP", () => {
  test("there are sources to read (a glob that matched nothing would pass everything)", () => {
    expect(sources.length).toBeGreaterThan(20);
    expect(sources).toContain("src/server/products.ts");
    expect(sources).toContain("openbot-app/appwithai/api.ts");
  });

  test("no source names a product's REST data route", () => {
    const found: string[] = [];
    for (const path of sources) {
      readFileSync(join(root, path), "utf8")
        .split("\n")
        .forEach((line, index) => {
          if (PRODUCT_REST.test(line)) found.push(`${path}:${index + 1}  ${line.trim()}`);
        });
    }
    expect(found).toEqual([]);
  });

  test("every fetch is the MCP client, a handshake that carries no data, or not a product", () => {
    const allowed = [
      /^this\.endpoint\b/, // McpClient: <product>/api/mcp
      /\/api\/auth\//, // the browser's sign-in, proxied to the application's Better Auth
      /\/api\/chat\/delegate/, // the reporting session's delegation
    ];
    const notProducts = new Set(["src/providers/buzz/relay.ts"]);
    // The browser's own calls, from our files inside OpenBot: to this assistant, never a product.
    const ownServer = /^`\$\{BASE\}\/(api\/(session|tickets|actions|auth)\b|open\/)/;
    const strays: string[] = [];
    for (const path of sources) {
      const text = readFileSync(join(root, path), "utf8");
      for (const match of text.matchAll(/\bfetch\(\s*([^,)]*)/g)) {
        const target = match[1]!.trim();
        if (notProducts.has(path)) continue;
        if (path.startsWith("openbot-app/")) {
          if (!ownServer.test(target)) strays.push(`${path}: fetch(${target}`);
          continue;
        }
        if (!allowed.some((pattern) => pattern.test(target))) {
          strays.push(`${relative(root, join(root, path))}: fetch(${target}`);
        }
      }
    }
    expect(strays).toEqual([]);
  });

  test("the MCP client is pointed at each product's /api/mcp", () => {
    const products = readFileSync(join(root, "src/server/products.ts"), "utf8");
    expect(products).toContain("new McpClient(`${config.appApiUrl}/api/mcp`");
    expect(products).toContain(
      "new McpClient(`${config.reportUrl}${config.reportBasePath}/api/mcp`"
    );
  });
});

describe("a conversation's worth of tools, over stand-in products that answer only MCP", () => {
  const app = startFakeApp();
  const report = startFakeReport();
  afterAll(() => {
    app.stop(true);
    report.server.stop(true);
  });
  const config = loadConfig({
    CHAT_BRIDGE_SECRET: SECRET,
    APP_API_URL: `http://127.0.0.1:${app.port}`,
    REPORT_URL: `http://127.0.0.1:${report.server.port}`,
    PUBLIC_ORIGIN: "http://localhost",
  });

  test("every request the products saw is POST …/api/mcp or a handshake", async () => {
    productRequests.length = 0;
    writes.length = 0;
    const email = "sales.manager@crm.example.com";
    const cookie = "crm_app.session_token=tok-sales";
    const audit = new MemoryAuditLog();
    const actions = new ActionStore(config.actionTtlSeconds);
    const person = { email, name: email, roles: ["sales_manager"], isMaster: false };
    const session = await delegateReportSession(config, person);
    const tools = buildTools({
      config,
      person,
      clients: {
        app: new AppClient(config, cookie),
        report: async () => new ReportClient(config, session),
      },
      audit,
      actions,
    });
    const call = (name: string, args: unknown) => callTool(tools, name, args);
    /** A list an answer's data carries under `key`; empty when it carries none. */
    const listOf = async (name: string, args: unknown, key: string): Promise<unknown[]> => {
      const value = (await call(name, args)).data?.[key];
      return Array.isArray(value) ? value : [];
    };

    expect((await listOf("search_records", { query: "acme" }, "matches")).length).toBeGreaterThan(
      0
    );
    await call("get_record", { object: "bus_opportunity", id: "o1" });
    await call("list_my_work", {});
    await call("get_record_actions", { object: "bus_opportunity", id: "o1" });
    expect(await listOf("search_reports", { query: "accounts" }, "matches")).toHaveLength(1);
    expect(await listOf("run_report", { id: "r1" }, "rows")).toHaveLength(1);
    const proposed = await call("propose_move", {
      object: "bus_opportunity",
      id: "o1",
      event: "approve",
      title: "Acme",
    });

    const handle = createAssistant({
      config,
      audit,
      actions,
      tickets: new TicketService(new MemoryTicketStore(), 60),
    });
    const confirmed = await handle(
      new Request(`http://localhost/chat/api/actions/${proposalOf(proposed).id}/confirm`, {
        method: "POST",
        body: "{}",
        headers: { cookie, origin: "http://localhost", "content-type": "application/json" },
      })
    );
    expect(confirmed.status).toBe(200);
    expect(writes).toHaveLength(1);

    const seen = new Set(productRequests);
    expect(seen).toContain("POST /api/mcp");
    expect(seen).toContain("POST /report/api/mcp");
    const handshakes = ["POST /report/api/chat/delegate"];
    const strays = [...seen].filter(
      (request) => !/^POST (\/report)?\/api\/mcp$/.test(request) && !handshakes.includes(request)
    );
    expect(strays).toEqual([]);
  });
});
