# Assistant — the chat front door

A chat workspace through which a signed-in person reaches the generated
application (`/app`) and the reporting platform (`/report`) by asking for
things, and works on the real pages inside the chat. Its web interface is
[OpenBot](https://github.com/CopilotKit/OpenBot)'s web app (MIT), and its server
the open-source CopilotKit runtime (1.88.0, MIT) — nothing else from CopilotKit:
no Intelligence, no cloud, no licence key, telemetry off. See `NOTICE`.

**Status.** The service runs, is tested, and is wired into the orchestrator behind
`./start.sh --with-chat`. It has been run against a real generated application
and the real reporting platform, outside Docker. A composed run has not been
made, and no real language model has been used yet. [`intelligence.md`](intelligence.md) is the
plan: what is built, and the next shape (OpenBot's client over an open
Intelligence interface on Buzz).

## What holds today

- **Identity is the application's.** The assistant reads the generated
  application's session cookie (same origin) and forwards it on every call. It
  has no accounts, roles or passwords of its own; the application's guards
  decide everything.
- **The model never sees or writes an address.** Tools return an *intent*
  (`product`, `kind`, `object`, `id`); `src/server/registry.ts` is the only
  place a path is written, after the product confirmed the person may read the
  target.
- **The chat holds a ticket, not a URL.** `src/server/tickets.ts`: 256 random
  bits, single use, 60 seconds, bound to the person. The frame loads
  `/chat/open/<ticket>` and is redirected.
- **"Forbidden" and "does not exist" are one answer.**
- **Every tool call is audited** (tool, target, outcome — never contents).
- **Conversations belong to whoever started them** (CopilotKit's `identifyUser`).

## The web interface: OpenBot's app

`bun run build` (`scripts/build-openbot.ts`) fetches OpenBot at the commit pinned in `deps.json` into
`.checkouts/openbot` (git-ignored), applies `openbot-app/overlay.patch` (8 files, 20 lines), copies our
own files from `openbot-app/appwithai/` beside OpenBot's, runs OpenBot's own `bun install
--frozen-lockfile`, type-checks our files against OpenBot's types (`bun check`), and builds it for the
base path (`CHAT_BASE_PATH`) into `dist/client`. It needs git and the network once.

| Ours, inside OpenBot | What it does |
|---|---|
| `base.ts`, `boot.ts` | OpenBot is written for the root of its origin; its `/api/...` requests and socket are moved under `/chat` |
| `password-sign-in.tsx` | Sign in on OpenBot's screen with the application's own e-mail and password (its Better Auth) |
| `tools.tsx` | The tool lines, the "Opened: …" line that opens a page, the proposal card (Confirm / Decline), the switched-off banner |
| `workspace.tsx` | An opened page, drawn in the conversation under the reply that opened it — the application's real list or form (editable there, saved with the application's own checks) or the reporting platform's report, chart or dashboard — as a ticketed frame (`/chat/open/<ticket>`); Expand grows it in place, so nothing typed is lost |
| `scope.ts` | Only conversations with the one assistant, and Memory. Bots, Agents, Routines, Skills, Connections, Settings, attachments, voice and computers are hidden, and their addresses go home |

The server answers the part of OpenBot's API those screens use (`src/openbot/`); the rest is quiet
or 501. Conversations, their turns and read marks are kept by this service, listed in OpenBot's
sidebar and reopened from it. Every message goes to the one assistant, whose tools reach only the
generated application and the reporting platform, through their MCP servers; anything else gets
one sentence saying so.

The assistant can open pages, records, reports and charts, run reports, and propose moving a record
(an action button), changing a record found by a search, or creating one. A proposal is written only
when the person presses Confirm.

## Skills

`CHAT_SKILLS_DIR` names the generated application's `assistant-skills/` folder (one Markdown file per
record type, written by the generator). `read_skill` gives the model one of them, or the index, only
for record types the person's own session lists. Without the folder the tool says no skills were
provided.

## Still to do

| Where | What |
|---|---|
| Orchestrator | a composed run on a machine with room for the images (`build-and-run.yml` does it, with `common/build/chat-smoke.sh`) |
| Here | a run with a real model; pending write proposals in the database, if more than one replica is wanted |

## Run it

```bash
bun install                 # Bun 1.4.5
bun run check:all           # type-check (bun check) and tests
bun run build               # fetches and builds OpenBot's app (git and network, once)
bun scripts/preview.ts      # http://localhost:4300/chat/ with stand-in products and model
bun e2e/client.e2e.ts       # drives that preview in Chromium (CHROMIUM_PATH if needed)
```

`scripts/preview.ts` signs any e-mail and password in as the Support Agent and
plays a three-step script (search, open, answer); it shows the interface, not a
model's judgement.

## Configuration

| Variable | Default | |
|---|---|---|
| `CHAT_BASE_PATH` | `/chat` | Build-time and run-time; the prefix everything is served under |
| `APP_API_URL` | `http://127.0.0.1:4001` | The generated backend, reached directly |
| `REPORT_URL` | `http://127.0.0.1:3000` | The reporting platform, reached directly |
| `CHAT_BRIDGE_SECRET` | required in production | Shared with both products; signs delegation and the embed cookie. Generate once |
| `PUBLIC_ORIGIN` | `http://localhost` | The origin a browser sees |
| `AI_BASE_URL`, `AI_MODEL`, `AI_API_KEY` | the local endpoint | Any OpenAI-compatible endpoint whose model supports tool calling |
| `CHAT_DATABASE_URL` | unset | The audit trail's database, created if missing; in memory without the variable |
