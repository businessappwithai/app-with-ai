# The assistant reaches both products only through MCP — a recorded run through the chat

Run on 2026-12-21, locally:
- the CRM model generated with `--with-chat`, on :4000 and :4001, on PostgreSQL;
- the reporting platform under `/report` on :3100;
- the assistant (`assistant/`, refreshed from `intelligence/`) on :4200, behind the gateway on
  :4080;
- `scripts/claude-model.ts` as the model.

The assistant's `APP_API_URL` and `REPORT_URL` pointed at two recording proxies. Every request the
**assistant itself** sent to a product was logged, then forwarded unchanged. The browser's framed
pages went straight through the gateway and are not in the log: they are the product's own screens.

All five chat scripts were driven through http://localhost:4080/chat/ in Chromium. The screenshots
are in this folder.

| Script | Steps |
|---|---|
| `e2e/generated.e2e.ts` (administrator: sign in, list, record, propose, confirm, sign out) | 7/7 |
| `e2e/generated-roles.e2e.ts` (Support Agent: Opportunity refused, Account allowed) | 4/4 |
| `e2e/generated-reports.e2e.ts` (reports in the frame; a role refused a report's rows) | 4/4 |
| `e2e/generated-charts.e2e.ts` (charts and a dashboard; a role refused a chart) | 5/5 |
| `e2e/generated-switches.e2e.ts` (chat-only mode, the assistant switched off) | 8/8 |

## Every request the assistant sent: 115, every one answered 200

**Anything other than MCP or a handshake: 0.** A refusal is a 200 too, because MCP carries it as
an `isError` result with a code.

The generated application:

| Count | Request |
|---|---|
| 26 | `POST /api/mcp` `session_me` |
| 26 | `POST /api/mcp` `app_info` |
| 17 | `POST /api/mcp` `catalog_entities` |
| 3 | `POST /api/mcp` `read_account` |
| 3 | `POST /api/mcp` `catalog_admin_pages` |
| 1 | `POST /api/mcp` `list_account` |
| 1 | `POST /api/mcp` `update_account` (the confirmed change) |
| 7 | `POST /api/auth/sign-in/email` (handshake: the browser's sign-in, proxied) |
| 1 | `POST /api/auth/sign-out` (handshake) |

The reporting platform:

| Count | Request |
|---|---|
| 7 | `POST /report/api/mcp` `catalog_search` |
| 5 | `POST /report/api/mcp` `report_preview` |
| 5 | `POST /report/api/mcp` `chart_show` |
| 5 | `POST /report/api/mcp` `chart_get` |
| 4 | `POST /report/api/mcp` `report_get` |
| 2 | `POST /report/api/mcp` `dashboard_get` |
| 2 | `POST /report/api/chat/delegate` (handshake: the person's reporting session) |

No `/api/bus`, `/api/me`, `/api/sys`, `/report/api/search`, `/report/api/reports` or
`/report/api/charts` request was made. The same property is held without a browser by
`src/server/__tests__/mcp-only.test.ts`.
