---
name: generate-and-run-app
description: Generate, build and run an application from an EML model — locally on Bun and PostgreSQL first, then under docker compose — and check it. Never the WASM/browser stack unless the user names it. Use when asked to run "the full application", to see what a model generates, or when a change touches packages/generator.
---

# The generated application

The modelling tool turns one `.eml.mmd` into an application through a **single path**: `packages/generator/src/pipeline/generate-application.ts`. Type-checking this repo says nothing about whether a generated app compiles — generate one and build it.

## Which way to run it — in this order, and never WASM unless asked

1. **Local (the default, always first):** the real NestJS + TanStack stack on Bun against a local PostgreSQL, started with the app's own `start.sh`.
2. **docker compose (second):** the same project under `docker compose up --build`, once it works locally or when the task is about the deployment, the zip or the containers.
3. **WASM / browser stack — only when the user names it** ("the WASM build", "the browser demo", "standalone"). Never `bun run wasm …`, `appwithai-wasm` or `--standalone` otherwise, and never as a quicker way to "just see it". The instruction holds for that task only.

## 1. Local (default)

PostgreSQL needs `pgvector` (`apt-get install -y postgresql-16-pgvector` on Debian/Ubuntu, then `CREATE EXTENSION vector`).

```bash
bun packages/generator/src/cli/generate.ts generate \
  -i common/language/examples/<model>.eml.mmd -o ../<app> --force \
  --database-url postgresql://<user>:<pass>@127.0.0.1:5432/<db> --records-per-entity 25
cd ../<app> && ./start.sh      # migrates, backend :4001, frontend :4000, waits for health
cd ../<app> && ./stop.sh       # stops both
```

Sign in as `admin@admin.com` / `admin123`. `start.sh` then starts the reporting platform (:3100), the chat assistant (:4080, with `--with-chat`) and the phone app (:4090); `./start.sh --compiled` runs the application and the reports as single executables. For the generated suite: `./start.sh --test` inside the project starts every application, tests all of it and stops it again (`--test-fast` leaves out the volume test); `generate … --run-tests` does the same after generating. Or attach with `bun tests/run.ts --no-server` to a backend started with `THROTTLE_LIMIT=1000000`. CI generates `common/language/examples/drug-discovery.eml.mmd` with `--records-per-entity 25`, builds backend and frontend, type-checks the generated `tests/`, and runs them with `bun run.ts --no-server` against Postgres with pgvector.

**ALWAYS use the startup scripts** to run a generated application locally. Never `bun run dev` or start backend/frontend by hand: the scripts handle migrations, ports, health checks, PID tracking and clean shutdown. Logs are `.backend.log` and `.frontend.log` in the project root.

## 2. docker compose (second)

```bash
cd ../<app> && ./start.sh --docker              # builds the images one at a time, then starts all of them
docker compose --profile test run --rm e2e      # API suites against the running stack
docker compose run --rm e2e-ui                  # the browser layer
./start.sh --docker --test                      # or all of it in one: start, test, stop
docker compose down -v
```

See the CLAUDE.md section on its three must-holds: `COPY . .` before install, `run-app.sh` migrates, and health checks probe `127.0.0.1`. For the downloaded zip and the reporting platform, use the `qa-app-with-ai` skill.

## 3. WASM / browser stack — only when the user asks for it

Run it only on an explicit request. Then:

```bash
bun run wasm generate -i common/language/examples/crm.eml.mmd -o /tmp/crm --standalone --force
cd /tmp/crm && npm install            # the generated browser app uses npm on purpose
mkdir -p vendor/pglite && cp -r node_modules/@electric-sql/pglite/dist/* vendor/pglite/
node serve.mjs --port 4000            # sign in admin@admin.com / admin
```

The `vendor/pglite` copy is needed offline: the page looks for `/vendor/pglite/index.js`, then falls back to a CDN that a sandboxed container blocks ("Could not load PGlite"). Reporting is a separate sign-in at `#/report`.

## If you touched the generator

Five committed bundles must match their sources byte for byte on Linux with the pinned bun; run all of them before pushing (they fail fast one at a time in CI):

```bash
bun run build:wasm-runtime -- --check && bun run build:fullstack-browser --check \
 && bun run build:wasm-browser -- --check && bun run build:language-tools --check && bun run build:viewers --check
```

If `--check` says the runtime differs from CI's, rebuild in `oven/bun:1.5.0`, not locally. A formatting-only edit also stales them. Editing `templates/wasm/**` needs `bun run build:wasm-runtime` — that is a source rebuild, not a reason to run the WASM stack.

## What a rule becomes in the app

`%%rule … event:` → a row in `sys_rule_definitions`, judged by the generated `rules-engine.service` on create/update/delete/any; `validation-error` is stored as `prevent`; `transform` and `trigger-workflow` run after commit. A state machine's edges are enforced by `entity-access.guard` for every caller.
