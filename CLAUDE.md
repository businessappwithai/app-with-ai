# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## gstack

Install once per machine:
```bash
git clone --single-branch --depth 1 https://github.com/garrytan/gstack.git ~/.claude/skills/gstack && cd ~/.claude/skills/gstack && ./setup
```

- Use the `/browse` skill from gstack for all web browsing. **Never** use `mcp__claude-in-chrome__*` tools.

---

## Package Manager Rule

**MANDATORY — Bun 1.5.0 for everything in this repository, always. Never Node.** Not `node`, `npm`, `npx`,
`pnpm` or `yarn`: not to run, install, build, test, check, seed, script, drive a browser or start a server, and
not in CI, an image, a skill, a generated project or a command you type yourself.

- **A tool from npm is started with `bun --bun`** (`bun --bun vitest run`, `bunx --bun playwright test`). Without it the
  tool's own `#!/usr/bin/env node` line wins on any machine that has Node, silently: the unit tests ran on Node that way.
- **A script starts `#!/usr/bin/env bun`** and is documented, and run, as `bun <script>`.
- **Held by `packages/core/src/config/__tests__/bun-only.test.ts`**, which reads every manifest, workflow, image and
  shell script and fails on Node. Fix what it names; never add an exception to it.
- **The WASM browser build is the one exception**, and the user's own: a tab has only Node's API, so the applications
  `appwithai-wasm` generates, and the jobs that test them, use Node and `npm`. Nothing else does.

---

## Run locally, and never on WASM, unless told otherwise

**CRITICAL**: Anything you run — the modelling tool, a generated application, the chat assistant, tests —
runs **locally on this machine**, on Bun with a real local PostgreSQL and the local model endpoint. That is
the default for every task, and it holds until the user says something else for that task.

- **Not WASM.** Never use `bun run wasm …`, `appwithai-wasm`, `--standalone`, `build:wasm-*`, the WebAssembly
  Postgres or the browser stack unless the user names it ("the WASM build", "the browser demo"). Those
  paths exist and are maintained; they are never the default, and "run the app" does not mean them.
- **Not Docker.** `docker compose` and image builds are for a deployment or when the user asks for them.
  Locally the application is two Bun processes (NestJS :4001, TanStack Start :4000) on `DATABASE_URL`.
- **Generating an application:** `bun packages/generator/src/cli/generate.ts generate -i <model> -o <dir> --force`
  (the `appwithai` CLI: the real NestJS + TanStack stack on PostgreSQL). Add `--database-url <url> --run` to
  set up and start it, `--with-chat` to include the chat assistant (see "The chat assistant" below).
- **The chat assistant locally:** `cd <generated>/assistant && bun run build`, then `bun scripts/run-chat.ts`
  from the project: one origin at http://localhost:4080 (`/` the application, `/chat/` the assistant).
- **Specified otherwise** means the user's own words for that task. Do not carry an exception to the next one.

---

## Generated Application Startup Scripts

**MANDATORY**: Every generated application ships `start.sh` and `stop.sh` at its root.
**Always use these scripts** to start and stop a generated application — never `bun run dev`,
`concurrently`, or manual process management.

- **Start:** `cd <generated-dir> && ./start.sh` — runs migrations, starts the backend on
  port **4001** and the frontend on port **4000**, waits for both to be ready, writes a PID
  file for clean shutdown. Then, one after another, the reporting platform (:3100, `reporting/run-reporting.ts`),
  the chat assistant (:4080) and the phone app (:4090), whichever the project has; `REPORTING=off`,
  `CHAT=off` and `MOBILE=off` leave one out.
- **`./start.sh --docker`** builds the images one at a time and starts all of them with compose.
  **`./start.sh --compiled`** runs every server from one executable, `bin/app` (`compile.ts`,
  `bun build --compile`). **`bun compile.ts --zip`** packs it into `release/`: a zip that runs on a
  machine with no Bun and no source (see "One executable, and a zip that runs without Bun").
- **Stop:** `cd <generated-dir> && ./stop.sh` — stops what either of them started; `--volumes` also
  deletes the containers' database, after asking.
- **Ports are fixed:** frontend **4000**, backend **4001**. These are hardcoded in
  `app-meta.ts` and in the proxy routes. Do not change them.
- **Logs:** `.backend.log`, `.frontend.log`, `.reporting.log`, `.chat.log` and `.mobile.log` in the generated project root.
- **The root `README.md`** (`generators/project-readme.ts`) explains all of this to the person who has the
  project. The part between its `servers` markers is what the WASM overlay strips.
- After generating an application and running `bun install`, always use `./start.sh` to
  bring it up and `./stop.sh` to bring it down.

---

## Bun 1.5.0, and only Bun 1.5.0

**Every repository in this project uses Bun 1.5.0 and no other version** —
`app-with-ai-tanstack`, `app-and-report-with-ai-rust` (the orchestrator),
`enterprise_reporting_tanstack` and `businessappwithai.github.io`. That is the
rule for every runtime, install, build, test, type-check, lint and format, in CI,
in Docker images and locally. There are no exceptions: the WASM build and the
`appwithai-wasm` CLI run on 1.5.0 too.

**Why 1.5.0.** It was published on 2026-12-18 (npm, `bun.sh/install`, GitHub
releases and `oven/bun:1.5.0`, `-alpine` and `-slim` all answer), and checked
before it was written anywhere, as the move to a new Bun always has to be
(`curl -sI https://hub.docker.com/v2/repositories/oven/bun/tags/<v>`): a pin on a
version that is not published fails every CI job at `setup-bun`. Moving to 1.5.0
changed no lockfile resolution but `@types/bun`/`bun-types` (now `^1.5.0`), and
the committed bundles by a few lines each.

**Getting it: `bun upgrade`.** `bun upgrade` moves the Bun already installed to the
latest stable release in place, and 1.5.0 is that release. It takes no version, so
whatever it lands on is compared with `.bun-version` afterwards: the session hook
(`.claude/hooks/session-start.sh`) and `scripts/setup/setup.sh` run `bun upgrade`
first, then install exactly `bun-v1.5.0` from `bun.sh/install` (or the GitHub
release) if the result is anything else. `scripts/require-bun.ts` refuses every
other version before a check runs. Confirm with `bun --version` → `1.5.0`.

- **Never use another Bun.** No older release and no newer one: 1.5.0 is mandatory. Bun's
  bundler output depends on the exact version, so a committed bundle built on
  another one is byte-wrong for CI.
- **The static checks are Bun's own: `bun check`, `bun lint` and `bun fmt`.**
  `bun check` is the type checker (TypeScript 7.1 since 1.5); `bun lint` the
  linter and `bun fmt` the formatter, both built into Bun 1.5. Their settings are
  the `[lint]` and `[fmt]` sections of each project's `bunfig.toml`. No repository
  carries Biome, ESLint, Prettier or any other linter or formatter as a
  dependency, and none runs `tsc` as its static check.
- **A `lint` script runs `bun lint --no-script --max-warnings=0`.** Every project
  is at zero warnings — the root, `reporting/`, `intelligence/` and
  `common/app_and_report/intelligence/` — and the ceiling stays at 0: a change that
  adds a warning fixes it rather than raising the number. An error always fails.
- **Formatting is held on what a change touches.** `format:check` is
  `bun fmt --check --changed=origin/main` over the code files a branch changed,
  so style converges file by file rather than in one commit that rewrites the
  tree. `bun run format` fixes them.
- **No `package.json` may have a script named `check`, `fmt` or `compile`, and a
  script named `lint` must call `bun lint --no-script`.** Bun runs a package
  script of the same name in place of its built-in command, silently. Measured in
  the orchestrator: its `lint` (`bun check`) ran the whole `check` chain, which ran
  `lint` again. Name an aggregate script `check:all`; `--no-script` runs the
  built-in whatever the manifest holds.
- **Never use npm, pnpm or yarn** as the package manager.
- **Never run anything with Node.** See "Package Manager Rule" at the top: mandatory, and held by a test. The published
  `check-model.mjs` and `audit-model.mjs` run on both, because the chats that download them have Node and no Bun; here
  they too are run with `bun`.
- **Pin it exactly** wherever a version is stated: `BUN_VERSION: "1.5.0"` in CI,
  `bun-version: 1.5.0` in a `setup-bun` step, `oven/bun:1.5.0` in Dockerfiles,
  `"bun": ">=1.5.0"` in `engines`, `1.5.0` in `.bun-version`. Moving to a
  different Bun is one deliberate change made in all four repositories together,
  never in one alone.
- **What 1.5 changed that this project depends on.** `Bun.build` and `bun build`
  build for production by default (every bundle here now states
  `process.env.NODE_ENV` as `"production"`); `Bun.serve()` is in production mode
  unless `--hot` or `--watch`, and its 10-second idle timeout now runs before the
  first request too, so every server that waits on a model sets
  `idleTimeout: 255`; `--frozen-lockfile` names the dependency that moved; an
  async `.resolves`, `.rejects` or `toThrow` in `bun test` must be awaited; and in
  a script, `A=1 cmd` sets `A` for that one command.
- **A generated project runs on Bun 1.5.0 alone** — the application, the reporting platform, the
  chat assistant, the phone app, the tests and every image. No Node, npm or pnpm. The one exception
  is the browser (WASM) application, which is Bun-free by design: a tab has only Node's API, and its
  overlay swaps bun for node.

**Here:** `BUN_VERSION` in `.github/workflows/ci.yml` (every job, the WASM ones
included), `engines` in every manifest, and `scripts/require-bun.ts`, which
every `type-check`, `lint` and `format:check` script runs first and which refuses
anything but exactly 1.5.0. The *Type-check and unit tests* job runs `bun run lint`
and `bun run format:check` after the type-check. `reporting/`, `intelligence/` and
`common/app_and_report/intelligence/` each carry their own `[lint]` and `[fmt]`.
The NestJS + TanStack application the generator writes pins 1.5.0 too — its
`engines`, its CI (`bun-version: 1.5.0`) and its Dockerfiles — and its backend's
`bunfig.toml` holds the `[lint]` its `bun lint` reads (its `.prettierrc` is what
`bun fmt` reads); it ships no ESLint config. The five committed bundles must be
rebuilt on 1.5.0 on `linux-x64`, or CI rejects their bytes.

---

## Skill routing

When the user's request matches an available skill, invoke it via the Skill tool,
FIRST, before any other tool. When in doubt, invoke the skill.

| Request | Skill |
|---------|-------|
| Product ideas / brainstorming | `/office-hours` |
| Strategy / scope | `/plan-ceo-review` |
| Architecture | `/plan-eng-review` |
| Design system / plan review | `/design-consultation` or `/plan-design-review` |
| Full review pipeline | `/autoplan` |
| Bugs / errors | `/investigate` |
| **Any QA / testing request** (modelling tool, generated app, recent changes) | `qa-lifecycle-workflows` — **mandatory**; never `/qa` or `/qa-only` |
| CRUD and reports on the generated app and the generated reporting platform | `qa-app-with-ai` — run with `qa-lifecycle-workflows` |
| Code review / diff check | `/review` |
| Visual polish | `design:design-critique` and `design:accessibility-review` (gstack removed `/design-review`) |
| Ship / deploy / PR | `/ship` or `/land-and-deploy` |
| Docs after shipping | `/document-release` |
| Save progress | `/context-save` |
| Resume context | `/context-restore` |
| Author a backlog-ready spec/issue | `/spec` |
| Run the modelling tool, screenshot it | `run-modelling-tool` |
| Rule editor (GoRules graph, constraints, Monaco) | `rule-editor` |
| Workflows on the Logic step, attaching rules to hooks | `workflow-editor` |
| Playwright specs for the rule/workflow editors | `rule-editor-e2e` |
| Build and test a business rule in a generated app, browser only | `browser-rule-builder` |
| Build and test a workflow in a generated app, browser only | `browser-workflow-builder` |
| Write a new EML model, or change an existing `.mmd` | `model-working-session` |
| Generate, build or run an application from a model | `generate-and-run-app` |
| QA lifecycle, workflows, rules, RBAC end-to-end | `qa-lifecycle-workflows` (same skill — it is the only QA skill) |
| Before committing, pushing or merging | `ship-checks` |
| Design or bulk-generate AnkaReport layouts for a generated app | `ankareport` |

Use `/browse` for all web browsing. Never use `mcp__claude-in-chrome__*` tools.

---

# APPWITHAI

**Project**: AI-powered ERD design + full-stack code generation  
**Version**: 5.1.1 | **Runtime**: Bun.js 1.5.0 (pinned — see below)

## Generated Application Stack Rule

**MANDATORY**: When asked to build, generate, or run an application from a `.eml.mmd` model, ALWAYS use the full NestJS + TanStack stack on PostgreSQL, run locally (`bun packages/generator/src/cli/generate.ts generate -i <model> -o <dir>`). Never use `bun run wasm generate` or `--standalone` (a browser-only demo on WebAssembly Postgres) unless the user explicitly asks for the browser/WASM build. The real application runs NestJS on port 4001 and TanStack Start on port 4000.

## Templates First, Then Regenerate

**MANDATORY — no exceptions**: For **any** change to a generated application, always
update the **template** first (`packages/generator/templates/`), then regenerate the
application. Never fix the generated output directly — it will be overwritten on
the next generation, and the fix is lost. The template is the source of truth.

**The workflow, every time, in this order:**

1. **Update the template** (`packages/generator/templates/`) or the generator source (`packages/generator/src/`)
2. **Update the CLI** if the change adds a flag, a generation setting, or a new template file
3. **Regenerate** the active generated project (the command is in "Regenerate After Design Changes" below)
4. **Test the change works** — start the generated app, open a browser, verify the fix or feature is correct

**The database is part of the output.** Regeneration must bring the database up to date through the seeders
(`appwithai generate` runs migrations and seeds against the project's `DATABASE_URL`). Never patch a row by
hand. A change to anything seeded (dictionary, help, labels, translations, settings) is changed in the
template, CLI or seed first, then tested by regenerating over an existing database and querying it.

A change that skips any step is incomplete: a template left behind a running app fix is overwritten on the next generation; a regeneration left untested may not compile; a CLI left behind a template produces the wrong output for every future user. **Do not report a task as done until step 4 passes.**

## Regenerate After Design Changes

**MANDATORY — no exceptions**: After **any** change to generator templates (`packages/generator/templates/`) or the generator source (`packages/generator/src/generators/`), immediately regenerate the active generated project:
```bash
bun packages/generator/src/cli/generate.ts generate -i packages/web/generated/proj_1793092671630_17aoi4dli/model/model.eml.mmd -o packages/web/generated/proj_1793092671630_17aoi4dli --force
```
The active generated project is `packages/web/generated/proj_1793092671630_17aoi4dli` (runs on ports 4008/4009). Never leave a generated project running code the templates no longer produce. This applies to every kind of template change — routes, components, admin pages, backend controllers, services, migrations, seeds, and the generator logic itself.

## Commands

| Command | Purpose |
|---------|---------|
| `bun run dev` | Web app → http://localhost:3000 |
| `bun run dev:mastra` | Mastra AI → http://localhost:4111 |
| `./scripts/start-llm.sh` | Local model server → :8000 |
| `bun run build` | Build all packages |
| `bun run lint` | `bun lint` with the `[lint]` rules in `bunfig.toml`; fails on any error or warning |
| `bun run format:check` | `bun fmt --check` on the code files this branch changed (`bun run format` fixes them) |
| `bun run type-check` | TypeScript (root tsconfig only) — `bun check`, Bun's own type checker, after `scripts/require-bun.ts` refuses anything but Bun 1.5.0 |
| `bun run type-check:language` | Type-check `common/language/**` (separate config) |
| `bun run test` | Vitest unit tests (runs `packages/web/vitest.config.ts`) |
| `bun run test:e2e:server` | Playwright E2E with server startup |
| `bun run test:wasm` | WASM stack end-to-end |
| `bun run test:e2e:rules-workflows` | The rule and workflow editors, driven in Chromium (`-- --generated` adds the generated app) |
| `bun run seed:admin -- --email you@example.com` | Run migrations + make admin |
| `bun packages/generator/src/cli/generate.ts generate -i <model> -o <dir> --force` | Generate NestJS/TanStack on PostgreSQL (the default; add `--with-chat` for the chat assistant) |
| `bun run wasm generate -i <model> -o <dir>` | **Only when WASM is asked for:** NestJS/TanStack on WebAssembly Postgres |
| `bun run wasm generate … --standalone` | **Only when asked:** self-contained browser app |
| `bun run build:wasm-runtime` | Re-inline `templates/wasm/**` after editing |
| `bun run build:wasm-browser` | Rebuild `website/html/assets/appwithai-wasm.js` + `website/html/wasm-app/sw.js` |
| `bun run build:fullstack-browser` | Rebuild `website/html/assets/appwithai-fullstack.js` |
| `bun run build:language-tools` | Rebuild `website/html/checker.js` + `website/html/fixer.js` |
| `bun run test:language-tools` | The published `checker.js`/`fixer.js` still agree with the CLI |
| `bun run build:viewers` | Rebuild `website/viewers/eml-model.js` (the model viewers' reader) |
| `bun run test:llmtext` | Hold `website/llmtext/llms.txt` to what the checker, the fixer and the dictionary actually do, its examples to 0 errors and 0 warnings, and `website/llmtext/` to holding the controller and its named chunks and nothing else |
| `bun run vendor:pglite` | Put PGlite beside `html/` (the wasm E2E job needs it) |
| `bun run build:stack-templates` | Put the stack templates beside `run-real-stack.html`, and refresh the site's committed copy (`website/assets/vendor/stack-templates.json`); `--check` holds the committed one |

**Run a single test:**
```bash
bun --filter @appwithai/web test -- path/to/file.spec.ts
bunx --bun playwright test tests/e2e/specific.e2e.spec.ts
```

### Run `bun install` first — the failure mode is silent

In a tree with no `node_modules`, the command you would reach for to check your
work lies to you:

| Command | What it does with no `node_modules` |
|---|---|
| `bun run type-check` | Reports **thousands of phantom errors**: every `node:` builtin and `process` is unresolvable. Indistinguishable from a broken repository |

It has been mistaken for a real result and wasted a CI cycle. `bun install`
fixes it; if you cannot install, do not trust `type-check` at all.

### The committed build artifacts, and why CI is the only judge of them

Eight files are built from sources and committed, and CI rebuilds each one and
compares byte for byte. Editing a source without rebuilding fails the
`Type-check and unit tests` job — after the type-check and the unit tests
have both passed, which is a long way to walk to find out.

| Rebuild with | Artifact | Stale when you edit |
|---|---|---|
| `build:wasm-runtime` | `runtime-assets.generated.ts`, `overlay-assets.generated.ts` | `templates/wasm/**`, `templates/wasm-overlay/**` |
| `build:wasm-browser` | `website/html/assets/appwithai-wasm.js`, `website/html/wasm-app/sw.js` | the standalone generator, or the service worker |
| `build:fullstack-browser` | `website/html/assets/appwithai-fullstack.js` | **anything the real pipeline reaches** — `packages/generator/src/{rules,hooks,workflows,templates,parsers,rbac}/**` included |
| `build:language-tools` | `website/html/checker.js`, `website/html/fixer.js` | `common/language/**` |
| `build:viewers` | `website/viewers/eml-model.js` | `common/language/**`, and the parser, compilers, RBAC and `viewers/` under `packages/generator/src` |

**A change to the checker stales three more files**, which CI compares in other
steps: `website/assets/vendor/stack-templates.json` (`bun run build:stack-templates`,
checked in *Type-check and unit tests*), and the page-carried validators and one-file
checkers under `website/html/` (`bun website/scripts/build-validator-source-page.mjs`
and `bun website/scripts/build-standalone-checker.mjs`, checked in *Check the
website*). Rebuild them after `build:language-tools`, and run each with `--check`.

`build:fullstack-browser` is the one that catches people out: it inlines the
whole NestJS + TanStack pipeline over a memory filesystem, so a change anywhere
under `packages/generator/src` can stale it even when nothing browser-facing was
touched.

**The two kinds are not equally portable.** `runtime-assets.generated.ts`,
`overlay-assets.generated.ts` and `sw.js` are verbatim copies — byte-identical
anywhere. The `.js` bundles come from `Bun.build`, whose output depends on the
bun version **and the platform**: the full-stack bundle is 807407 bytes built on
macOS and 807697 on Linux, same bun, same frozen lockfile. CI builds with
the `BUN_VERSION` pinned in `.github/workflows/ci.yml` on `linux-x64`, so
rebuilding a bundle anywhere else commits bytes CI will reject.

Run `--check` before pushing, and read what it says — it compares your runtime
and platform against CI's and tells you which case you are in rather than just
"out of date":

```bash
bun run build:wasm-runtime -- --check
bun run build:fullstack-browser --check
bun run build:wasm-browser -- --check
bun run build:language-tools --check
bun run build:viewers --check
```

Two traps worth knowing. The job's steps **fail fast**, so the first stale
artifact hides the rest — run all five locally or you will fix one per CI cycle.
And if `--check` reports your runtime differs from CI's, do not rebuild locally:
build where CI builds, e.g.
`docker run --rm -v "$PWD":/w -w /w oven/bun:1.5.0 sh -c 'bun install --frozen-lockfile && bun run build:fullstack-browser'`.

### `bun run dev` builds the workspace packages first
`packages/web` imports `@appwithai/core`, `@appwithai/generator` and
`@appwithai/ai` by bare specifier, and their `exports` point at `dist/`. On a
tree that has never been built those do not exist, so `dev` runs
`scripts/ensure-packages-built.ts` first. It builds only what is missing or older than its `src/` — 26ms
and nothing rebuilt on a warm tree. A `dist/` left over from before a pull is rebuilt: the
dry-run imports the generator by bare specifier, so a stale one answered for a compiler the
source no longer has ("is empty" stopped matching `""`). Editing `packages/core` mid-session still
needs `bun run build:core`.

Before building, it checks every workspace's declared dependencies against what
is installed and stops with `run "bun install" first` if one is missing or out of
range. A pull that bumps a dependency otherwise surfaces as a Vite import error
naming a path that "does not exist" — `monaco-editor/editor/editor.worker` when
`packages/editors` moved monaco from 0.52 to 0.57. Platform-specific binaries
bun.lock marks for another os/cpu are skipped.

### Known-broken scripts
All of the entries that used to be here have been **removed** rather than
documented: `migrate`, `test:app`, `test:e2e`, `test:generator`, `test:complete`
and `setup:gstack` pointed at files that do not exist, the root
`vitest.config.ts` referenced a missing `./test/setup.ts`, and `packages/web`'s
`lint` ran eslint, which is not a dependency anywhere. A
script that has never worked is worse than no script: it costs every new reader
the time to find out.

One remains, and it is not ours to fix here:
- `bun run build && bun run start` — the **production server does not work**.
  With a reachable `DATABASE_URL` it loads `@ag-ui/mcp-apps-middleware`, which
  `require()`s the ESM-only `eventsource` through the MCP SDK; Bun refuses, and
  the server answers 204 to everything including `/api/health`. Predates this
  work and reproduces on `main`. It is why the E2E suite drives `bun run dev`

### What `type-check` does NOT cover
- `common/language/**` → `bun run type-check:language`
- Templates (`packages/generator/templates/**`) → generate an app and build it

### What CI runs, and what each job is there to catch

`.github/workflows/ci.yml` runs these jobs on every pull request. The first
is reproducible from a plain `bun run`, and the phone app's from `bun run qa` in `mobile/`; the others generate an application
and then use it, which is the whole point: type-checking *this* repository says
nothing about whether a generated one compiles.

| Job | What it does that nothing else does |
|---|---|
| **Type-check and unit tests** | `bun check` on the root and on `common/language/**`, `bun lint`, `bun fmt --check` on what changed, the five `--check` artifact comparisons, `test:language-tools` and `test:llmtext` |
| **Generate a browser application and run its backend** | Generates the stack twice (with and without the overlay) and diffs; asserts the overlay's exact footprint; asserts **no `bun`/`bunx` survives** in any generated `package.json`; migrates and seeds on WebAssembly Postgres with no Postgres on the runner |
| **Drive the browser stack in Chromium** | The only job that *opens* the result — Service Worker, Node-API shim, worker host |
| **The phone app's own checks** | `mobile/`'s gates on Bun: layering, types, Kotlin, Robolectric, unit, integration, evals and its browser suite. GitHub never runs a workflow nested under `mobile/`, so this is the copy that does; keep the two in step |
| **Generate an application and build it** | Builds the generated backend **and** frontend, builds the phone app and signs in through it, type-checks the generated `tests/`, then runs that suite against real Postgres (pgvector) with `bun run.ts --no-server` |

Two details of the last job worth copying locally when reproducing a failure: it
generates from `common/language/examples/drug-discovery.eml.mmd` with `--records-per-entity 25`,
and it runs the suite via the generator's own `run.ts`, never `bun test` — the
suites are ordered and stateful, and running them in one parallel process makes
failures move around between runs.

### The static checks are Bun's: `bun check`, `bun lint`, `bun fmt`

Three commands, all built into Bun 1.5, all configured in `bunfig.toml`, and no
linter or formatter installed as a dependency:

| Script | Runs | Fails on |
|---|---|---|
| `bun run type-check` | `bun check` — Bun's type checker (TypeScript 7.1), about 1 second at the root | any type error |
| `bun run lint` | `bun lint --no-script --max-warnings=0` over everything `[lint].ignorePatterns` leaves | any error or any warning |
| `bun run format:check` | `bun fmt --check --changed=origin/main` over the changed code files | a touched file that is not formatted |

`[lint]` runs Bun's default rule set with one rule off, `no-regex-spaces`: the
tests match generated source by its literal indentation (`/\n  # <e2e>/`), and two
typed spaces read as what they match. Templates, the website, the committed bundles
and `dist/` are ignored, as are the three projects with their own config
(`reporting/`, `intelligence/`, `common/app_and_report/`). It started with 208
warnings (`no-explicit-any`, `react-hooks/exhaustive-deps` and values assigned and
never read); all are fixed, and the `lint` script runs with `--max-warnings=0`.
Turning on the linter found and fixed: errors
rethrown without their `cause`, suppression comments on the wrong line, and in
both copies of the assistant a hook called in a loop (`useRenderTool`, now one
component per tool).

`[fmt]` is the house style — 2 spaces, LF, 100 columns, double quotes,
semicolons, ES5 trailing commas — and is held only on the code a change touches,
so style converges without one commit that rewrites the tree. `bun run format`
writes it. The suppression comments that remain keep their reasons as plain
comments (`// <reason>`): why an `any`, an index key or a
`dangerouslySetInnerHTML` is acceptable at that spot is still worth reading.

**A formatting-only change stales the browser bundles.** `Bun.build` keeps
comments and whitespace in these bundles, so re-wrapping two lines in
`manual/index.ts` left `appwithai-wasm.js` and `appwithai-fullstack.js`
byte-different from their sources. Re-run the five `--check` comparisons after
formatting, not just after a change you think of as behavioural.

---

## Tech Stack

| Layer | Technology |
|-------|------------|
| Runtime | Bun.js 1.5.0 (pinned) |
| AI Orchestration | Mastra.ai v1.59+, CopilotKit v1.68+ |
| AI Model | Local OpenAI-compatible endpoint (:8000) |
| Retrieval | `@mastra/pg` PgVector (HNSW) |
| Frontend | TanStack Start v1.168, TanStack Router v1.170, Vite 8, React 19, Tailwind CSS v4, Zustand 5 |
| Rules | `@gorules/zen-engine` + `@gorules/jdm-editor` |
| Auth | Better Auth + custom session routes |
| Backend (generated) | NestJS 10+, Fastify, Kysely |
| Database | PostgreSQL via Kysely + `pg`; LibSQL/SQLite for Mastra |
| Testing | Vitest 4, Playwright 1.62, `bun test` (generated apps) |
| Static checks | `bun check`, `bun lint`, `bun fmt` — Bun's own type checker, linter and formatter |

---

## AI Model Configuration

**No Anthropic API** — `ANTHROPIC_API_KEY` is dead config. All AI config in `packages/ai/src/config.ts`.

**Never hard-code model strings or base URLs.** Import `mastraModelConfig` from `../config`.

```ts
export const AI_BASE_URL = process.env.LOCAL_AI_BASE_URL ?? "http://127.0.0.1:8000/v1";
export const AI_MODEL    = process.env.LOCAL_AI_MODEL    ?? "mlx-community/Qwen3.8-27B-4bit";
export const mastraModelConfig = { id: `openai/${AI_MODEL}`, url: AI_BASE_URL, apiKey: "local" };
```

---

## Monorepo Structure

```
app-with-ai-tanstack/
├── packages/
│   ├── core/       # Types, hooks, services, auth, rules, workflow, config
│   ├── generator/  # Code generation engine, CLI, Handlebars templates
│   ├── ai/         # Mastra.ai agents, workflows, converter, RAG
│   └── web/        # TanStack Start app (Vite 8 + React 19)
├── common/
│   ├── language/   # EML modeling language + `eml` CLI, and the example models
│   └── app_and_report/  # The orchestrator: the app and its reporting platform, composed
├── reporting/      # tanstack-enterprise_reporting, the reporting platform
├── database/       # Migrations (001–010)
├── website/        # The published site (appwithai.org): pages, assets, demo, specifications
│   ├── html/       #   The guide, published at /guide/ (the site plugin maps html → guide)
│   ├── llmtext/    #   llms.txt — the ~1k-token controller, plus the chunks (served at the site root)
│                   #   it names and a model loads lazily
│   └── viewers/    #   The model viewers — served at appwithai.org/viewers
├── tests/          # Playwright E2E suites
```

### Shared files live once and are synced, not copied

The language, the checker, the fixer, the CLI and the example models live in
`common/language/`. The guide's screenshots and shared stylesheet and scripts live in
`website/html/`, and the model viewers and llmtext chunks in `website/`. Those are the
**only** copies. The trees that serve them need the files on disk: the guide's `models/`, the
orchestrator's `common/app_and_report/common/html/`, and the site's `assets/js/` generator
bundles. `scripts/sync-common.ts` (`bun run sync:common`) writes them and rewrites a managed
block of `.gitignore`; `-- --check` fails if one differs. `bun run test` and `bun run test:wasm`
run it first; run it yourself before building the site in `website/`. Edit the file at its
home, never the synced copy — a change to the copy is overwritten and, because the copy is
ignored, never reaches a commit. A new shared file is added to the lists at the top of the
script.

### Package Aliases

| Alias | Resolves to |
|-------|-------------|
| `@appwithai/core` | `packages/core/src` |
| `@appwithai/generator` | `packages/generator/src` |
| `@appwithai/ai` | `packages/ai/src` |
| `@appwithai/web` | `packages/web/src` |
| `@/*` or `#/*` | `packages/web/src/*` |

Adding a new subdir to core requires an `exports` entry **and** a `bun build` step in `packages/core/package.json`.

---

## Key Architecture

### Generation pipeline

`packages/generator/src/pipeline/generate-application.ts` is the **single generation path** — both the `appwithai` CLI and `/api/generate` go through it. One stack is supported: `tanstackjs-nestjs`. Generated apps listen on frontend:4000 / backend:4001 (off 3000 where the modelling tool runs).

**Adding a migration to generated backend:** write template under `templates/tanstack-start-nestjs/backend/src/migrations/`, then **add its slug to the `scaffold` array** in `generateMigrations` in `nestjs-backend.generator.ts` — nothing scans that directory. A template that is not in that array is simply never run, and the seeds that need its tables fail. Verify with `bun run db:setup`.

### Every directive parser anchors at `^%%`

A `%%` line is either a directive or prose, and the language promises prose is
inert. A parser that searches for `%%hook` *anywhere* in a line compiled a
comment that merely mentioned a hook into a real one. Match `^%%<keyword>` —
`hooks/index.ts` allows a run of them (`^%%+hook`) because older generated
flowcharts emitted `%%%%hook`, but it is still an anchor. `rules/index.ts` and
`workflows/steps.ts` do the same for `%%action` and `%%step`; a new parser that
does not will silently compile documentation.

### EML's vocabulary is not the runtime's — the generator translates

`%%action` names an intent in EML's words; the generated rules engine reads its
own union (`RuleAction["type"]` in `rules-engine.service.ts`), which is the
vocabulary the in-app rule editor already writes. Where the two differ,
`packages/generator/src/rules/index.ts` is what converts — a row written in the
wrong vocabulary still *matches*, is handed to both readers, and is dropped by
each, so the failure is silent rather than an error:

| EML writes | Runtime reads | Why the gap matters |
|---|---|---|
| `validation-error` | `prevent` | `validate()` rejects on `prevent`; an untranslated row let every write through |
| `transform field: … value: …` | one `transformData` object | The executor skips a transform that arrives with none (`field`/`value` are kept beside it for the table editor to display) |
| `trigger-workflow` | `trigger-workflow` | Already matches — which is why sagas fired while the rules around them did not |

When adding an action type, change both ends and the translation, and assert the
compiled row against the runtime's union — not against the compiler's own output.

### A rule compares dates only because `prepare` rewrites it

zen has no order for text, and a date reaches it as text, so `when: due_on < loaned_on` was never a match and
the rule refused nothing. `compareDates` in `rules-engine.service.ts.hbs` rewrites each such comparison to use zen's
`d()` when both sides are text; every reader goes through `prepare`. An empty date is no match on either stack
(`expr.js` in the browser one). Held by `templates/__tests__/rules-compare-dates.test.ts`, which runs both.

### Seeds honour the model's `%%enum`

The `seedValue` helper in `packages/generator/src/templates/loader.ts` takes the
column's declared enum values and, when there are any, picks from **those**
before any of its generic guesses. Without it the seeder wrote its own words
("Active", "Pending") into every `status` column: the rows contradicted the
application's own dictionary, every state machine was dead on them because the
guard finds no edge out of a state the model never declared, and every rule
keyed on a real status value never fired. A generated application could not
demonstrate the workflows it was generated from.

### A record's display value is declared, else derived

`sys_column.is_identifier` is what a record is called — the columns, joined in field order,
that a dropdown lists and a grid shows in place of a foreign key; the running application reads
it on every request, so an administrator changes it in the Column window without regenerating.
A model declares it with `%%entity <E> identifier: <column>, <column>` (parser:
`attachIdentifiers`; `Entity.identifierColumns`), and `identifierColumnNames` takes a declaration
over every step of its derivation. For an entity with no name, person's name or code the
derivation is a guess (two parents, the first text column, a parent and a date), and the checker
says which as `EML165` (info); `EML163` refuses a column the entity lacks, `EML164` warns on the
key or an enum column. The checker's copy of the derivation (`derivedDisplayValue`) is held to
the real one over every example model by `generators/__tests__/display-value-check.test.ts`.
`llms.txt` (M7), §3.7.3 of `eml-dictionary.txt`, Gate C and checklist item 13 tell a model to
answer every `EML165`.

### Every entity has an icon that explains it

`%%entity <E> icon:` is drawn on the dashboard card, the window heading and the navigation, so it says
what an entity is before its name is read. `common/language/icons.ts` holds every lucide id of the
release a generated application installs, and `suggestIcon`, which picks one from the entity's name.
`EML169` reports an entity with none and `EML179` a name lucide lacks (it drew a placeholder,
silently); the fixer writes both, and both are dictionary gaps. Moving `lucide-react` means
regenerating the list: `templates/__tests__/icon-names.test.ts` fails until it matches.

### A required reference with no parent takes a uuid, not null

`Document.document_type_id` marked `FK` and required, with no `DocumentType` in the model, is
what the checker reports as `EML502` and the generator accepts. The seed's `fk()` (`templates/common/
seeds/business-data.ts.hbs`) found no `bus_document_type` pool and returned null; the `NOT NULL` the
model asked for refused the insert, one failed insert fails seed 03, and the backend retried five
times and never started. `fk()` now takes `required` from the attribute: a required column with no
parent at all gets a stable uuid from a per-column pool, an optional one stays null, and a parent that
exists is still used. `wasm/sample-data.ts` does the same for the browser stack (where the symptom was
the entity's rows silently skipped), but only when the parent entity is *not declared* — a declared parent
that is merely not seeded yet (a cycle) stays null, because a uuid there would fail a real foreign key.
Held by `templates/__tests__/seed-unresolved-fk.test.ts` and the last block of `sample-data.test.ts`.

### A line item of a line item is generated as a top-level entity

`%%entity CargoItem parent: Shipment` beside `%%entity DangerousGoods parent: CargoItem`
checks clean — the checker has no rule against a chain — and the NestJS dictionary seed then
named `cargoItemWindowId`, a variable it declares only for top-level entities, so the generated
backend did not compile (found by generating `common/language/examples/shipping-management-system.eml.mmd`).
The tab model has two levels: a child's tab is one level inside a top-level entity's window,
and `use-bus-entity-level.ts` lists a window's level-1 tabs for the open record. So
`attachParents` in `parsers/mermaid.parser.ts` (`flattenNestedLineItems`) drops `parent:` from
an entity whose parent is itself a child, shallowest first: the deeper one keeps its foreign key
and gets a window and a dashboard card of its own; in a chain of three the third re-attaches to
the second. Held by `parsers/__tests__/nested-line-items.test.ts`. The checker says so too:
`EML155` (info — the result is well defined and may be what the author wants) reports the
entity the parser makes top-level, by the same algorithm in `checkLineItems`; the two have to
stay in step, and `generators/__tests__/nested-line-items-check.test.ts` holds them against
each other. It is a language change: the canonical copy in `app-and-report-with-ai-tanstack` does not
have it until it is brought level. The reporting platform (`reporting/`) and the orchestrator
vendored here read this copy, so they already do.

### A table whose name ends in "s" is not a plural

`BusService.getTableName` and `EntityAccessGuard.getTableName` map a bare entity name to
`bus_<singular>` so a plural REST path still works. The front end sends the bare table name, so
`dangerous_goods` became `bus_dangerous_good`: the list answered "Entity not found" and the
guard checked access against a table nothing declares. Both templates now carry
`MODEL_TABLES` and prefer an exact match before singularizing. Held by
`templates/__tests__/model-table-names.test.ts`.

### Three things in the generated app that look harmless to undo

- **`optimizeDeps` lives under `routers.client.vite`, never top-level `vite`** (`frontend/app.config.ts.hbs`).
  TanStack Start 1.97 merges top-level `vite` into all four vinxi routers, so the browser dependency
  optimiser ran four times in one esbuild process and was OOM-killed at 13 GB; under the client
  router it peaks at 3.3 GB.
- **The process environment wins over `.env`.** Backend entry points load `.env.local` then `.env`
  with no `override` (dotenv never overwrites a set variable). With `override: true` in
  `better-auth.ts`, `PORT=4011 bun run start` bound 4001 and every `CACHE_TTL_*`/`LOG_LEVEL` set in a
  shell was ignored. The generator's own `runSetup` therefore passes `backend/.env` over its
  inherited environment explicitly (`cli/setup-env.ts`).
- **A grid resolves labels by id, not by `limit=500`.** `GET /bus/:e?filter.id=in:a,b,c` (at most
  500 values) is what `dynamic-table.tsx` sends per referenced table; the old full-list read gave
  no label to a parent past its table's first 500 rows. `bus.service` reads identifier columns for
  all referenced tables in one join (`refLabelFieldsFor`) — per-table lookups were an N+1 on every
  cold metadata cache. `scripts/qa/sql-profile-requests.ts` measures statements per request
  (`docs/qa-reports/qa-findings-log-hospital-2026-12-11.md`).

### The generated suites vary what a model's constraints make unique, and repair what its rules reconcile

Three things the shipping model needed of `tests/harness/`, each of which failed whole suites
before it was taught:

- **`%%index E(a, b) unique`** is a property of the pair. The factory gives a non-reference
  member a distinct value (`distinctValue`), and `createWithParents` / `buildValidRecord` use a
  fresh parent for the first reference when every member is a reference — or when the caller
  pinned a plain member (`distinctParentColumns`). `uniqueTogether` comes from
  `BunE2ETestGenerator.withUniqueTogether`.
- **`repairEqualities` reaches through `or` as well as `and`.** A model writes "these reconcile"
  as `gross_amount != net_amount + tax_amount or open_amount < 0 or …`; looking only through
  `and` left the equality alone and every update of the stored record was refused by the rule
  under test.
- **A suite never pins a column a refusing rule reads** — `firstUnruledNumericField`, as
  `firstTextField` already did for text. On a delivery line all four quantities are in one rule.
- **A suite never edits a column the model fixes at create.** `%%field … updatable: false`
  reaches `FieldMeta.updatable` (`withDeclaredBounds`), and both pickers skip it; the factory
  still fills it on create. The API refuses an update that changes such a column and accepts it
  sent back unchanged, so a suite that stamped a marker into `PATIENT.medical_record_number`
  failed every update of a patient (`value-ceilings.test.ts` runs the generated harness).
- **A suite that leaves a row behind never writes a constant into a unique column, and never
  lists more than it filters.** Suite 09 wrote `42` into the second text column of the first
  entity that had two — `Branch.code`, which is unique — so the first run passed and every re-run
  on that database was refused (`pickColumns` takes a non-unique one). Suite 23 listed
  `/rules?limit=200` and looked for its rule in it; past 200 rules, whether it was there depended
  on the order they came back in, so it now filters by its own entity. Both passed on a fresh
  database, which is why the full run did: **run the suite twice on one database** before
  calling a harness change done.

### Field logic — Compiere's Display, Read Only and Mandatory Logic

`%%field <E>.<c> display: | readonly: | mandatory: <logic>` in Compiere's own syntax
(`@column@=value`, `!` not equal, `>`/`<`/`>=`/`<=`, `&`/`|` read left to right, no
parentheses; `Y`/`N` for booleans, `''` for empty). `common/language/field-logic.ts` is the one
reading — parse, evaluate, `fieldLogicState`, and `logicViolations` (what the API refuses).

| Reader | Copy |
|---|---|
| checker (EML156–EML159), parser, dictionary | `common/language/field-logic.ts` itself |
| NestJS backend + frontend | `templates/common/field-logic.ts` — **byte-identical**, copied to `backend/src/common/` and `frontend/src/lib/` |
| browser stack (server and form) | `templates/wasm/server/lib/field-logic.js` — the JS twin, held to the same cases |

`generators/__tests__/field-logic.test.ts` fails if a copy drifts. Edit the TypeScript,
`cp` it to `templates/common/`, and regenerate the twin with
`bun build common/language/field-logic.ts --format esm --no-bundle` under its header comment.

Display logic lands on `sys_field`; read-only and mandatory on `sys_column` **and**
`sys_field` (the field's wins). The form re-evaluates on every change; `bus.service`
(`enforceFieldLogic`) and `bus.routes.js` refuse a write — mandatory judged on the record
as it will be saved and only while displayed, read-only on the record **as stored** and
only for a real change (`sameValue`: `12.50` = `12.5`, a Date = its ISO text). Workflows
write directly and are not judged. The admin Field and Column windows refuse logic that
does not parse (400 with the reason).

Two things learned driving the CRM: the checker's `%%field` scan was anchored at column 0,
so every **indented** `%%field` line (the reference models indent all of them) skipped
EML140–145 — it is `^\s*%%field` now; and the admin detail shell drew a record from its
list endpoint, which for `/sys/fields` returned nine of thirty columns, so Same Line,
Heading, Obscure Type and the logics showed "—" — it now reads the record by id.

### Roll-ups and calculated fields — computed on screen, never stored

`%%field <E>.<c> rollup: sum(<Child>.<col>)` and `calculated: <formula>`
(`common/language/field-compute.ts`, the one reading; byte copy in `templates/common/`, JS twin in
`templates/wasm/server/lib/`). They land on `sys_column.computed_kind` / `computed_expression`, have no
table column, and only the browser computes them. So nothing the server evaluates may read one:
`EML197` covers rules and their graphs, `%%action`, saga steps, guards and loops, `%%tab` clauses and
reports (`serverColumnReads` in `checker.ts`; a new directive the server evaluates is added there).
Design and limits: `docs/roll-up-and-calculated.md`.

**A header total is a rollup unless a business rule reads it** (the owner's rule). `EML198` warns on a
total-named column of an entity with `parent:` line items that carry money and that no rule or workflow
reads; a report is not a reason to store it (it adds up the child table, under a `rolled_<column>` name).

### The Field window — every property does something, and there is no X/Y

Admin → Windows, Tabs & Fields → **Field** edits `sys_field`, and every column of it is read
by the generated NestJS application. `bus.service` `getEntityMetadata` serves them;
`dynamic-form.tsx` and `dynamic-table.tsx` draw them; the API enforces the ones that decide
what may be saved. `generators/__tests__/field-properties.test.ts` fails if a `sys_field`
column is neither served nor listed (with a reason) as not about the screen.

| Property | Effect |
|---|---|
| Sequence, Same Line, Column Span | **The whole layout.** Fields in Sequence order; in a section of more than one column each starts a new row unless Same Line (beside the one before it); Column Span widens it |
| Description | The line under the field (the field's, else the column's); the list heading's tooltip |
| Reference Type Override | Replaces the column's `sys_reference_id` before anything reads it (the column was added by migration `021_field_dictionary`, which the window had been writing to without) |
| Display Length / Num Lines | Input and list column width in characters / a text field drawn that many lines tall |
| Heading / Field Only / Encrypted | A heading with no input / no label (`sr-only`, still read out) / a password input, masked in view and list |
| Obscure Type | 904, 944, A04, A44, as iDempiere masks: view mode and the list, never while typing |
| Default Value | The field's, else the column's: a literal, `Y`/`N`, `@#Date@`. Filled by the form on create **and** by `create` in the API |
| Sort Number | The list's default order (smallest magnitude, negative descending); below a window Order By the administrator declared, above the seeded `updated_at DESC` |
| Read Only | Editable on create, refused on update (400) unless sent back unchanged (`sameValue`) |
| Included Tab | Another tab's rows for this record, listed at the field's place, linked by the tab's link column else `<table>_id` |
| Active | Off: on no form and in no list; the column keeps its data |
| Entity Type | Recorded only |

Default Value and Obscure Type are one module, `templates/common/field-values.ts`, copied to
`backend/src/common/` and `frontend/src/lib/` like `field-logic.ts`. **X and Y Position were
removed** — from both stacks' schemas (an existing database drops them), the seed, the
dictionary generator, the section parser, `model.json` and the admin window. A `%%section`
row is now `is_same_line` on its right-hand field and `column_span` 2 on a field alone.

### Labels come from `i18n/<language>/dictionary.json`, never from the dictionary's names

Every window, tab, field, section heading, list value, category and status in a generated NestJS + TanStack
application is called what the label file says. The dictionary's `name` is the **source** the default language's file
(`i18n/en/`) is written from: at generation, at start, and before the answer to any change of the dictionary. Names
only: help and descriptions stay in the dictionary, and **an address is never made from a label**. Plan and
limits: `docs/plans/i18n-resource-files.md`.

The words around those names are in two more files: `i18n/en/ui.json`, the screens', and `i18n/en/api.json`, the API's
messages and MCP titles. An administrator adds a language and translates in **Admin → Translations**, the header's
picker chooses one, and a text with no translation is shown in English. English is the default; Chinese, Hindi, Spanish, French and Arabic are shipped (`templates/tanstack-start-nestjs/i18n/`).

| Piece | Where |
|---|---|
| Keys, the file's shape, both merges | `generator/src/i18n/catalogue.ts`, **byte copy** `templates/common/i18n-catalogue.ts` (edit the first, then `cp`) |
| The first file, from the model | `src/i18n/model-catalogue.ts`, written by `writeI18n` in `generate-application.ts` with its baseline in `model/i18n/` |
| `i18n_key` on seven dictionary tables, `sys_i18n_label` | migration `030_i18n_keys` |
| Renames kept over the seed, which truncates the dictionary on every start | seeds `00b_i18n_remember` and `99_i18n_labels`, `common/i18n-store.ts` |
| Writing and serving | `backend/src/modules/i18n/`: `I18nInterceptor` on every controller that changes the dictionary, `GET /api/i18n/:locale/dictionary` (only what the caller may read) |
| Reading | `frontend/src/lib/labels.tsx` |
| The screens' words | `frontend/src/i18n/ui.en.json`, read with `t` and `rich` (`lib/translate.ts`); the language's own come from the public `GET /api/i18n/:locale/ui` (`lib/translations.tsx`) |
| The API's words | `backend/src/common/api.en.json`, read with `say` (`common/say.ts`) in the caller's language (`common/languages.ts`: the `app_language` cookie, else `Accept-Language`); written into an application as `common/api-en.ts` together with the error catalogue's messages |
| Translating | `routes/admin/translations.tsx` and `GET`/`PUT /api/i18n/:locale/translations`, administrator only. `i18n/<language>/source.json` holds the English each text was translated from, which is how a changed one is marked |

**A model carries its own languages.** `%%meta languages: es, ar` and one
`%%translate <language>: <English label> = <translation> | <plural>` line per label
(`common/language/translations.ts`, the one reading). The generator writes those
languages (`--languages` overrides) and the model's word wins over the shipped
`labels.json`. The checker lists every label with no line (`EML692`), from
`modelLabels`, which `i18n/__tests__/model-labels.test.ts` holds to what an
application is really labelled. `llms.txt` M18 asks the user which languages. The
published models carry zh, hi, es, fr and ar.

**Every language but English is in the database**: `sys_translation` and `sys_language` (migration `032`). The
generator writes `i18n/<language>/` from the model and the shipped words, and seed `99b_i18n_translations` loads it on
every setup (`templates/common/i18n-translations.ts`). The application reads and Admin → Translations writes the tables
only. `delivered` is what the files said: a row whose text no longer matches it was changed in the application and is
never overwritten; a removed language stays removed.

**A language can be translated in a spreadsheet**, in both stacks' Translations window: download the listed texts as Excel or CSV,
fill in the column beside each default text, upload, look at what would change, save. `frontend/src/lib/translation-sheet.ts` reads and
writes the files with no library and is carried by the browser stack as `ui/sheet.js` (its header says how to make it; held by
`generators/__tests__/translation-sheet.test.ts`). Columns are found by what they hold, never by heading, so a two-column sheet of
somebody's own works; an empty cell never removes a translation. It is saved by `POST /i18n/:locale/translations`, which
answers 200 with `{ saved, refused }`: one bad row does not stop the others. A text a sheet gives two translations is named before saving, and the one furthest down is used. `DELETE
/i18n/:locale/translations` (**Clear all translations**, two presses) is the bulk undo, after which the language can be removed. A language
named inside a sentence goes through `languageNameIn`, so an untranslated sentence names it in English.

Things to keep true:

- **`model-catalogue.ts` must say exactly what the running application derives.** A difference is a label that
  changes the first time the application starts. Checked over every example model; change what the
  dictionary seed names and check it again.
- **A screen names a row by its `i18n_key`.** The hooks put the label in the row's `name` through react-query's `select`,
  so a component reads `field.name` as before. A new endpoint that hands a dictionary row to a screen must return
  `i18n_key`. A missing label shows the key and warns once; never fall back to the dictionary's name.
- **The administrator's Window, Tab, Field and layout screens show the dictionary's own names**: they edit the source.
- **A new controller that changes the dictionary needs `@UseInterceptors(I18nInterceptor)`.**
- **One direction: dictionary → default file → screen.** Nothing reads a name back from the file into the dictionary.
  The application writes only the default language's dictionary file; another language is written to the database;
  a status's words and a corrected plural, which the dictionary has no place for, are kept from the default one.
- **No text of its own in a screen, and no message of its own in the API.** Add the key to `ui.en.json` or
  `api.en.json` and call `t` or `say` **while drawing or answering**, never while a module loads: that is before the
  language is known. `packages/editors` reads `src/i18n/en.json` (served as `editors.<key>` in `ui.json`); the reporting platform, the assistant and the phone app keep their own words.

**The browser (`--standalone`) stack does the same from tables**, a tab having no files: `sys_i18n` holds the default
labels and every translation, `sys_language` the languages. `model.json` carries `i18n.labels` and an `i18nKey` on each
dictionary row (`browserCatalogue`); `server/lib/catalogue.js` writes the labels in the seed, and in the same transaction as
`PATCH /sys/fields/:id`. A screen calls `t` (`ui/translate.js`, words in `ui/words.en.js`) and names things with
`ui/labels.js`; a route throws `say(key, values)` (`server/lib/say.js`, words in `server/words.en.js`), which is English in every
log and is put into the language of `Accept-Language` once, in `handleApi`. A refusal is therefore answered with `json()` or
thrown, never built with `new Response`. The reporting preview keeps its own words. Held by
`generators/wasm/__tests__/browser-i18n.test.ts` and the browser spec's "read in another language".

Held by `src/i18n/__tests__/catalogue.test.ts`, `templates/__tests__/{labels-from-catalogue,screen-words}.test.ts` and
generated suite `33-i18n`.

### Optimistic locking — one contract, every target

Every generated table carries the managed `version` column, and every target
the generator or the `eml` CLI writes uses it the same way: a read answers with
`ETag: "<version>"`, a `PUT`/`PATCH` with `If-Match` is refused with **409**
`details.code: "VERSION_CONFLICT"` when someone saved first, a malformed header
is a 400, and no header is an unconditional save. The record form answers the
409 with **Reload their version / Overwrite with mine / Keep editing**.

| Target | Where it lives |
|---|---|
| NestJS (and the wasm overlay, and the zip) | `bus.controller.ts.hbs` (`parseIfMatch`, `setEtag`), `bus.service.ts.hbs` (row lock + `WHERE version =`), `frontend/src/lib/version-conflict.ts`, `components/admin/version-conflict-dialog.tsx`, `ad-detail-shell.tsx` |
| Browser (`--standalone`) | `templates/wasm/server/modules/bus.routes.js`, `ui/views/entity-form.js` (an inline panel — no modal in an iframe) |
| `eml --stack node-rest` | `common/language/cli/runtime/src/{services,server}.js` |

Two things to keep true: **the comparison and the write are one step** (two
saves of one version must give one 200 and one 409 — the old compare-then-update
gave two 200s), and **the 409 carries no record** (the form re-reads through
`GET`, which applies field access). `generatorContract`'s
`applicationDictionary.optimisticLocking` in `appwithai-language.json` and §5.4.1
of the system-edition `llmtext` documents describe it; generated suite
`22-optimistic-locking` and `scripts/ci/wasm-smoke.ts` hold the API to it, and
`manual/index.ts` tells the person using the application.

### State machines — the record lifecycle and its action buttons

Every record has one lifecycle, stated once in `common/language/state-field.ts` and written per table into `src/common/lifecycle.ts` (backend) and `src/lib/lifecycle.ts` (front end) by one call, `renderLifecycleModule` in `generators/tanstack-start-nestjs/lifecycle-module.ts`; the browser stack's `model.json` carries the same `lifecycleTable` and `server/lib/lifecycle.js` reads it. **A save puts a record in Draft** and runs its rules and workflows (`EntityPromotionService`): accepted, a record with a `kind: state` machine moves to the machine's first state, one with none to **Final**; refused, it goes to **Error** with the reason and stays editable — saving it again runs the pipeline again. A save part-way along a flow is one transaction with its update workflows (422 `WORKFLOW_FAILED` on a failure). Every end state (`x --> [*]`) is **Final and locked** (409 `RECORD_FINAL` on an edit or delete); **a record with no flow is never locked** — each save runs Draft → Final again. `doc_status` holds the phase (`draft`/`active`/`final`/`error`) on every table; the lifecycle column is the state field (`status`, else `state`, else `stage`), or `doc_status` with no machine.

**A record moves only by its action buttons.** `GET /bus/:e/:id/actions` lists the moves the caller may press from where the record is; `POST /bus/:e/:id/transition` (`{event}` or `{to}`, `If-Match` required — 428 without) is `TransitionService.move`: row lock and version, a drawn edge (409 `INVALID_TRANSITION`), the caller's grant (403 `TRANSITION_FORBIDDEN`), refusing rules on the record as the move leaves it (422), the state written and `<state>_at` stamped, the update workflows and those bound to `TRANSITION:<event>` / `ENTER:<state>` run, then the trigger rules again (a rule keyed on `stage == "closed_won"` would start its process here), every press logged in `sys_record_transitions`. A form still never writes the state field (403 `STATE_FIELD_SYSTEM_MANAGED`); a saga's `UpdateEntity` of it moves only rows in a state with a drawn edge to the new one. `?awaiting=me` lists the records waiting for the caller.

**Who may press is `%%rbac`.** `%%rbac role:<roles> on <Entity>.<event>` (also `from->to`, and `reopen`) compiles to `kind: move`/`reopen` rows of **`sys_access_grant`**, the one grant table — `sys_operation_access` and `sys_transition_access` are read-only views over it (migration `022_record_lifecycle`). A move a grant names is those roles' (a role given a move need not be allowed to edit the record); one no grant names needs update permission; Reopen with no grant is the administrator's. A user's access is the **union** of their roles' grants, read in **one query** through the view `sys_user_capability` and cached per user by `CapabilityService` (`modules/auth/capability.service.ts.hbs`), dropped on `pg_notify('access_changed')`. Every cache's expiry is `CACHE_TTL_<NAME>_MS` in `.env` (`common/ttl-cache.ts`, default 6000, `0` turns it off). The checker: `EML509` (`final`/`error` as a state), `EML511` (info — moves no line names), `EML512` (auto-fixed — a rule and saga pair that only moves a record its buttons move, retired; `common/language/move-facts.ts`).

Held by `templates/__tests__/record-lifecycle-templates.test.ts` (every piece reaches a generated app), suites `06b`, `15` and `20`, `tests/e2e/wasm`, and `compile-rbac.spec.ts`.

### Every state flow is defined, and every workflow hangs on a state

Mandatory in `llms.txt` (M16; `eml-syntax.txt` §5.2.1; the state walk of `working-session.txt` §1.1.2.1, step 1b).
An entity with a `status`, `state` or `stage` has a `kind: state` machine (`EML246`), and a workflow on an entity
with a machine names one of its states (`EML247`); only an entity with no flow has workflows attached to it
directly, and those never carry `status:` (`EML248`, auto-fixed). The first state's work runs on `operation: CREATE`.
Both are **warnings**, so no model is delivered with one, and every published model has none. The report's closing words
single them out (`STATE_FLOWS` in `checker.entry.ts`). Held by `eml/__tests__/workflow-status.test.ts` and `test:llmtext`.

- **`%%entity <E> stateless: <why>`** says a `status`/`state`/`stage` column only records something (a history row's stage).
- **`%%guard <column> <op> <json>` in a saga** decides whether it runs at all; every guard must hold (`EML249` when one cannot
  be read). A `Decision` step never stops the steps after it. Compiled onto the start event by `workflows/steps.ts`, read by
  `guardsHold` (NestJS) and `guardHolds` (`lib/sagas.js`).
- **`kind: hook status: <state>`** runs its `before…`/`afterUpdate` handlers on the move, on both stacks; one with no
  `status:` runs on a form save only. One handler may be bound to several states.
- **A workflow that moves another record** starts the workflows bound to the state it arrives in (`followStateWrites`).
- **`EML704`, not a loss:** `flowGiven` in `preservation.ts` reads the `%%action`, trigger and form place a flow or a binding
  replaces as the repair of `EML246`/`EML247`. Anything else that goes missing is still `EML701`.

### Send, and the Pending tab

Every record has a **Send** button: a list of roles and people, a note, done. `GET /bus/:e/:id/recipients` offers the
roles that may read the entity (when somebody else holds them) and the active users who hold one;
`POST /bus/:e/:id/send` (`{to, note}`, or `{toRole, note}`) judges the recipient again and writes
`sys_record_send` (migration `033`). Sending gives nobody access.

Beside each entity's list is its **Pending** tab (`?tab=pending`, `GET /bus/:e?awaiting=me`): records sent to the
person or to a role they hold now, and records in a status they or their role can move, unless assigned to somebody else (`awaitingCondition` in
`transition.service.ts.hbs`, which the MCP server's `list_` reads too). **A record in its last status is never on it**
and cannot be sent (409); a table with no flow has no last status. A send ends when its recipient marks it done or
moves the record; one sent to a role ends for the whole role with the first who does. The answer to a send never carries the note, because the audit trail keeps answers and more people
read it. **All three clients have it.** The browser (`--standalone`) stack answers the same routes from
`templates/wasm/server/lib/sends.js` (held by `generators/wasm/__tests__/record-sends.test.ts` on a real PGlite) and
draws them in `ui/views/record-send.js`. The phone app has a Pending button beside every list, and Send and Mark as
done on a record (`mobile/ADR/0021-send-and-pending.md`); its routes are in `common/mobile-channel.ts` like any other, and a type
that is not switched on for the phone is pending in the web application only.

`?awaiting=me` is a condition the server composes, never filters: `assertQueryable` refuses `assigned_to`, which the
dictionary does not list, and until this every such list answered 400. Held by generated suite `34-record-sends`
and `templates/__tests__/record-send.test.ts`.

### A workflow is started by a hook and a status

A workflow can carry a status beside its hook: "after update on Contract, **when the status
becomes To be reviewed**". In EML it is `status: <state>` on a `trigger: automatic operation:
UPDATE` workflow; the editors offer it as **When the status becomes** beside an update hook
(`statusChoicesFor` in `lib/eml/workflow-hooks.ts` lists the states some arrow enters, named by
`statusLabel`). It is stored as the operation **`ENTER:<STATE>`**, which the runtime selects when a
button moves a record into that state. Migration `024_widen_workflow_operation` widened the column,
which was `varchar(20)`, too short for most of those, and `031` the run history's copy of it (a button into
`returned_damaged` failed on that insert). The checker holds the binding with `EML243`
(the state must be drawn), `EML244` (only an update may start it) and `EML245` (some arrow must lead
into it). An entity with no status machine takes no `status:`, because its update workflows already
run on the way to Final.

**A button press is two transactions, on both stacks.** The press carries the form's unsaved values
as `data`. Transaction 1 saves them, and the record stays in its current status. Transaction 2 is the
move plus every workflow bound to `ENTER:<state>` and `TRANSITION:<event>`. If one of them fails,
**only transaction 2 rolls back**:

- the answer is 422 `WORKFLOW_FAILED`, with `details.workflow`, `details.phase` (`save` or
  `workflow`) and the reason;
- the typed values stay saved and `version` is up by one, for the save;
- the status has not moved;
- the failed run is written to `sys_workflow_runs` *after* the rollback, so it lives in Run History;
- the reason is in `doc_status_message`, and the record form shows it beside the buttons rather than
  in a toast.

A save that a workflow fails leaves the record a draft, not in Error. A plain form save never selects
a bound workflow.

**Buttons are named after the status they enter.** `moveLabel` (`common/language/state-field.ts`) and its
generated copy `lifecycleMoveLabel` both turn `closed_won` into "Closed won" and `QUALIFICATION`
into "Qualification". The editors' `statusLabel` gives the same words, so the picker and the button
agree. The arrow's label stays the event, the name `%%rbac` and the log use.

The NestJS side lives in `transition.service.ts.hbs`, `workflow.service.ts.hbs` and
`record-actions.tsx`. The browser side is `bus.routes.js` (`db.transaction`), `lib/sagas.js` and
`entity-form.js`. Held by generated suite `06c-status-bound-workflow`,
`templates/__tests__/status-bound-workflows.test.ts`, `compile-sagas.spec.ts`,
`lib/automation/__tests__/status-binding.test.ts` and `lib/eml/__tests__/status-choices.test.ts`.
Screenshots of both stacks are in `docs/screenshots/workflow-status/`.

### The generated application runs on Bun, the frontend build included

The NestJS + TanStack templates start every tool on Bun 1.5.0 with `bun --bun` (a package's
bin on Bun's runtime instead of the Node its shebang names): the frontend's `dev`, `start`,
`routes:generate` and `type-check`, and the backend's `build`; the backend already runs its
TypeScript directly under Bun. Two scripts carry a setting, both measured rather than assumed:

| Script | Why |
|---|---|
| frontend `build` | `BUN_JSC_forceRAMSize=4294967296 bun --bun vinxi build`. Bun ignores `--max-old-space-size`, and told nothing its heap grows with the machine: bundling Monaco and the GoRules editor passed 10 GB. Told the machine has 4 GB, the build peaks near 7 GB (2 GB lowers it no further) and takes about 140 s. The Dockerfiles take the figure as `BUILD_HEAP_MB`. Held by `templates/__tests__/frontend-build-runtime.test.ts` |
| frontend `dev` | `HOST=127.0.0.1 bun --bun vinxi dev`. vinxi asks get-port-please for a port, which binds `::` first; on a host with no IPv6 (this container) Node falls back to IPv4 and Bun throws "Failed to listen at ::", so the dev server never starts. With `HOST` set it probes that host only |

#### One executable, and a zip that runs without Bun

`compile.ts` (a template) puts every server a project has into `bin/app`: `api`, `web`, `migrate`,
`reporting`, `reporting-seed`, `chat`, `phone`. One file rather than one each, because most of each would be
the same Bun: about 400 MB, 110 MB zipped. `bun compile.ts --zip`, or `appwithai generate --stack executable`,
adds `release/<name>-<os>-<arch>.zip`. The zip a **browser** makes cannot hold it: a tab has no compiler.

- **`--share` is the zip to give to anyone**, and what the website offers. `--zip` keeps the project's own `.env`; `--share`
  leaves its secrets out and names them in `bin/first-start`, from which `start.sh` makes them once. A new secret goes in
  `withoutSecrets` too.
- **`--for linux-x64,macos-arm64,macos-x64,windows-x64` makes one for each from any machine**: Bun compiles for all of
  them, and only zen-engine is native, so `bun install --os '*' --cpu '*'` fetches every kind. **Windows has no bash**:
  `windows.ts`, run by `start.cmd` and `stop.cmd` with the Bun inside `bin/app.exe`, does what `start.sh` and `stop.sh` do
  in a release. Change one and change the other. Neither Apple nor Microsoft has signed any of them; each README says how
  to allow it.
- **The website's downloads are Docker Compose zips, not executables.** `.github/workflows/ready-to-run-zips.yml`
  (run by hand after a change people should have; it also runs, publishing nothing, on a pull request that changes
  `scripts/release/`) generates each published model, packs it with `scripts/release/compose-zip.ts` (source, every
  secret blank, `setup.yml` to make them, a README that leads with `docker compose`), then uses each zip as its README
  says and runs the project's own `e2e` and `e2e-ui` services (`check-compose-zip.sh`). Only when every model passes
  does it replace the files of the `ready-to-run` release.
- **`bin/app` is also a Bun**: with `BUN_BE_BUN=1` a compiled file behaves as Bun 1.5.0 itself. A release has
  `bin/bun`, a two-line script that says so, and `start.sh` puts it on `PATH`, so the same launchers
  (`run-reporting.ts`, `run-chat.ts`, `run-mobile.ts`) run there. Each **deletes the variable first**; left set,
  `bin/app chat` would be Bun looking for a script called "chat".
- **`bin/release` is what says "release"**: nothing is installed, built or compiled when it is there.
- **`__dirname` in a compiled file is the build machine's source path**, and `import.meta.dir` is inside the
  executable. The `located` plugin rewrites both, for `backend/` and `assistant/`, to `APP_ROOT` (the folder
  above `bin/`). A new file read from disk at run time goes in the `kept` list too.
- **`migrate.ts` loads its files by path**, which an executable cannot. The plugin swaps those two imports for
  the bundled modules and fails if it does not find exactly two.
- Nitro's `.output/server` carries a trimmed `node_modules` the compiler cannot follow, so the front end is
  compiled from `frontend/.compile`, without it, and its `import.meta.url` replaced.
- Four optional Nest peers are external: `@nestjs/microservices`, `@nestjs/platform-express`,
  `@nestjs/websockets/socket-module`, `@fastify/view`. zen-engine is native: an executable runs on the kind of
  machine that made it.

The WASM overlay strips both prefixes (`bun --bun `, `HOST=127.0.0.1 bun --bun `), so the
browser application's scripts are the plain Node commands they always were — CI's
"No Bun left" check and the overlay footprint are unchanged. The generated test suite
(`tests/`) is written against `node:test`, which both runtimes run: `bun run.ts` here, `node run.ts` after
the overlay.

**A generated application has no lockfile, so its pins are the lockfile.** `bun install`
resolves every range on the day it runs. Two families are held: TanStack Start 1.97 by the
`overrides` that `full-stack.generator.ts` writes into the root manifest, and CopilotKit at
exactly `1.68.1` in `frontend/package.json.hbs` — the version this repository's own lock runs,
whose packages pin each other exactly. The caret it replaced resolved, on 2026-10-28, to a
1.83.0 published that morning whose `channels-*@0.12.0` dependencies the registry listed and
served 404, so every fresh generation failed to install. `templates/__tests__/pinned-dependencies.test.ts`
holds both. When testing a generated app by hand, **add** to its `overrides`, never replace
the object — dropping the TanStack pins reproduces a cascade of `Export named … not found`
errors from `tsr` and `vinxi` that looks like an upstream break and is not.

**Its type check is `bun check` too.** The backend and the
frontend each carry `"type-check": "bun check"` and no `biome.json`; their own CI
runs it, and `appwithai generate` runs it after the install (`utils/type-check.ts`).
Turning it on found what nothing had been running: the frontend's
`/// <reference types="vite/client" />` resolved to nothing because `vite` is only
`vinxi`'s dependency (so `vite` is a direct dev dependency now), the backend's
`tsconfig` used the `baseUrl` newer TypeScript removed, `admin/system-config.tsx` was
linked from the admin index and never written, and the auth proxy's handlers were
untyped. The WASM overlay rewrites `bun check` to `tsc --noEmit`, so the browser
application stays Bun-free.

**`bun lint` runs in a generated backend, from its `bunfig.toml`.** The backend used
to be written an `eslint.config.mjs` whose packages it never depended on, so no linter
could load it; it is gone, and the `[lint]` section of the `bunfig.toml` the backend
already gets (its path alias) is what `bun lint` reads, with `no-explicit-any` off as
that config had it. A generated backend lints clean — 0 errors and 0 warnings on the hospital
model — and the templates are held there: a warning in generated code is fixed in its template. No generated manifest gains a `lint`
script, because the WASM overlay would have to turn it into something Node runs, and
CI's "No Bun left" check holds every generated `package.json` to that.

### WASM stack

`appwithai-wasm` runs the same pipeline as `appwithai`, then applies an overlay replacing `pg` with WebAssembly Postgres and swapping `bun` for `node`. The overlay changes exactly 11 files and adds 6 — CI asserts this footprint exactly. **After editing `templates/wasm/` or `templates/wasm-overlay/`, run `bun run build:wasm-runtime` from repo root.**

`--standalone` mode generates a self-contained browser app (model compiled to `model.json` + SQL, no per-entity source). Regular mode generates the full NestJS + TanStack stack (~413 files).

#### The first-boot seed is one transaction, because the browser flushes per statement

On the browser's `idb://` store PGlite writes its files back to IndexedDB after
every statement made outside a transaction. The seed is thousands of statements,
so the CRM model took over three minutes to reach sign-in in headless Chromium —
past the E2E wait of 180s, which failed that test and left the twelve that depend
on it unrun — while the same seed in memory under node is two seconds. Nothing run
under node can show it. `migrate()` now runs every seed stage inside
`db.transaction()` (one flush; the CRM boots in about 15s), and the `seeded` marker
is inside it, so a seed that fails leaves no marker and no half a dictionary.

One statement that fails aborts a transaction, so anything the seed tolerates is
wrapped in `db.attempt()` — a savepoint. Today that is the sample rows, which are
skipped one at a time. Add a new tolerated step the same way or it will cost the
whole seed. Held by `generators/wasm/__tests__/seed-transaction.test.ts`, which
runs a real PGlite in a Bun child process (it will not load under jsdom).

#### The browser application's Application Dictionary shows fields, and did not

`sys_window`, `sys_tab` and `sys_field` are all seeded by `server/migrate.js` and
all served by `server/modules/sys.routes.js` — reads open to any signed-in user,
writes administrator-only. The dictionary screen
(`templates/wasm/ui/views/admin.js`) showed the first two and stopped: no Fields
stat, no Fields section, and the per-table detail listing `sys_column` rather
than `sys_field`. On the hospital model that is 323 rows seeded, served, and
rendered nowhere.

**A field is not a column**, which is why this was worth fixing rather than
filing as cosmetic. The column is where a value is *stored*; the field is where
it is *placed* — on the form at all, in the grid at all, in what order, under
what label, editable or not. The application queries exactly those rows on every
screen it draws (`/bus/<entity>/fields/form` and `.../fields/grid`), so the part
of the dictionary that decides what a form looks like was the one part a reader
could not look at. The NestJS stack has had a Fields screen all along
(`templates/tanstack-start-nestjs/frontend/src/routes/admin/fields.tsx`); this
was a parity gap between the two stacks, not a missing feature in both.

Two things to keep true when touching that screen:

- **`/sys/tables` is role-scoped and `/sys/tabs` and `/sys/fields` are not.** The
  Fields stat counts only tabs whose table survives that scoping, and a tab whose
  table did not says so instead of listing its columns. Dropping that makes this
  screen name the columns of an entity the rest of the application refuses to
  show.
- **`PATCH /sys/fields/:id` still has no caller.** It toggles a field's
  visibility — the one dictionary write the application offers, and the one that
  pays off without regenerating. The read view added here is where it would hang;
  it is deliberately not wired up yet.

#### Screens name things from windows, tabs and fields — never tables and columns

`sys_window`, `sys_tab` and `sys_field` are the dictionary's **view layer**:
what a person sees and works with. `sys_table` and `sys_column` are the
**storage layer** beneath it. Any screen that names a record type or a field
to a user — the rule editor, Report Designs, the document designer, the print
layout's seeded labels — names it from the view layer, under the label the
window shows, in the window's order.

Storage keys (`table_name`, `column_name`) still travel as **values**: rules
are filed under the table name and read columns by name, and report bindings
name the column the record carries, because that is what the engine
evaluates. They are never the label. In the NestJS stack
`frontend/src/hooks/use-dictionary-windows.ts` is the one reader; its fields
carry both the label and the key. `rule-editor-generated-app.test.ts` fails if
any of those screens reads `/sys/tables` or `/sys/columns`. The seeded
validation rules are named after their window ("Fee Invoice validation"); the
seed renames a `<table>_validation` row from an older generation in place,
because inserting beside it would run every check twice. One gap remains:
AnkaReport draws a bound cell in the designer as `[column_name]`.

#### The administrator section is writable, and the writes had to be made real first

The browser application's admin screens could read their four subjects and
change none of them. They now offer create, edit and delete for **rules,
processes and reports**, plus the field-visibility toggle above. What made this
more than a UI change is that two of the three would have been decorative:

| | Enforced from | So CRUD needed |
|---|---|---|
| Rules | `sys_rule_definitions` — already | the routes only |
| Workflows | `model.workflows`, the bundled copy | **moving the readers onto the table** |
| Reports | `model.json` in memory — no table at all | **a table** (`sys_report`) |

**`lib/workflows.js` is the one reader now.** `statusColumn`,
`recordWorkflowRun` and `GET /workflows/entity/:e/:id/transitions` all go
through it. Before that, editing `sys_workflow_definitions` changed nothing —
the definition would have been "seeded, visible in the admin screen, drawn by
the viewer, and inert", which is the failure this file already records against
the dance-studio model's sixteen `%%action` lines. It falls back to
`model.workflows` when the table is empty so an application generated before
this behaves unchanged.

**`sys_report` mirrors the NestJS stack's migration 018 column for column**, so
this closed a stack parity gap rather than inventing a second shape. The comment
in `reports.routes.js` used to argue *against* a table, on the grounds that
nothing edited a report; that clause was the load-bearing one and the feature
request removed it.

Four things to keep true:

- **`assertReadOnly` runs at save time *and* on every run**, and it is the same
  function both times. The run-time check cannot be skipped — `sys_report` is an
  ordinary table whose rows predate the route. The save-time check is what tells
  an administrator now rather than at the next reader's click.
- **`GET /reports/:name` returns `sql` only to an administrator.** Reading a
  report's statement is a way to learn the schema and the joins behind a screen
  that otherwise shows only results. The edit form therefore re-fetches before
  opening — the list carries no SQL, and a form opened from it would save an
  empty query over a working one.
- **Writes are gated on the HTTP method, not per route.** There are more write
  routes than anyone remembers and one added later would default to open.
  `POST /rules/evaluate` is the one explicit carve-out: it is the dry run.
- **`/sys/model-summary` counts the three from their tables.** It read the model,
  which is fine while nothing can edit them and becomes the dictionary
  describing a different application the moment something can.

`ui/editor.js` is the shared form builder and the two-step delete. **No
`confirm()` and no `prompt()`** — this application runs in an iframe on the page
that generated it, where a modal is not guaranteed to appear, which is the same
reason the dashboard's purge control is two-step. The forms validate almost
nothing: every rule about what a rule, a workflow or a report may contain lives
in the routes, and a second copy in the browser is a second answer that drifts.
What the form does is put the server's refusal beside the field being edited
rather than in a toast that vanishes.

#### A 204 cannot cross the Service Worker carrying a body

`server/lib/http.js`'s `noContent()` answers 204, and the three delete routes
are its only callers — so this stack had never returned one before. The host
serialises every answer as an ArrayBuffer, a zero-byte one for a 204, and
`sw.js` rebuilt it with `new Response(body, { status })`. **The constructor
throws** on a body with a null-body status, the fetch handler's promise
rejects, and the browser reports `net::ERR_FAILED` — a request that never
reached the application, on a route answering perfectly.

Worth knowing as a shape rather than as an incident. The routes were verified
over the Node host, which has no such boundary and returned 204 for every
delete; the failure existed only in the browser, only on the status nothing
else used, and it looked like the network rather than like code. `sw.js` now
holds `NULL_BODY_STATUS` (204, 205, 304) and passes `null` for those. Anything
new that answers 205 or 304 is covered; anything that invents another
null-body status is not.

#### Enterprise Reporting: one pack, two surfaces, two separate logins

The browser build and the deployable archive must agree about what the reporting
application *is*, and they do — because neither derives it. `buildReportingPack`
in `packages/generator/src/reporting/pack.ts` is the single derivation;
`model-bundle.ts` writes its output into `model.json` for the browser and
`generateFullStack` writes the same object to `reporting/reporting-pack.json` in
the archive. Measured on the CRM model, with the same `name` and `description`
passed to both:

```
wasm  pack: 133 queries · 116 reports · 84 charts · 1 dashboard (10 widgets) · 9 roles
zip   pack: 133 queries · 116 reports · 84 charts · 1 dashboard (10 widgets) · 9 roles
JSON.stringify(wasm) === JSON.stringify(zip)  →  true
```

That equality is the property worth protecting. If the two ever diverge it will
be because something grew a second derivation, which is the mistake this
repository keeps having to undo.

**Both carry a separate sign-in, by different mechanisms.** In the archive the
platform is a separate product on a separate service (`report`, port 3100) with
its own database (`enterprise_config`) — a regeneration drops the application's
tables and the reports have to survive it. In the browser there is one tab and
one database, so the separation is `rpt_user`, `rpt_role` and `rpt_session`
beside `sys_user`, a second token, and `#/report` matched in `main.js` **before**
the application's sign-in gate so reaching it never needs a session in the other
one. Neither password works on the other side in either build.

**What is the same, and what is not.** The archive runs the real Enterprise
Reporting platform — this repository's `reporting/`, copied into the project as
`reporting/platform/` at generation (`vendor-reporting.ts`) and built from that
source, unmodified — SQL editor, NL query, scheduled delivery, the lot. A tab has no
second server, so the browser build is a **preview drawn in the platform's own
shell**: its sidebar, header, page headers, cards, tables and badges, on its
Tremor tokens, value for value from `reporting/src/styles/globals.css`. Every screen carries a strip saying it is a
preview, and "What differs" lists the difference.

| File | What it is |
|---|---|
| `ui/views/er-kit.js` | The platform's components (Card, Table, Button, Badge, PageHeader, KpiCard, Alert) and its Lucide icons, as plain DOM. Each helper names the component it stands for |
| `ui/views/report-app.js` | The shell and the Main screens — Dashboard, Saved Queries, Reports, Charts, Dashboards (on a twelve-column grid compacted the way react-grid-layout does) |
| `ui/views/report-admin.js` | **Administration** — Users, Roles, Permissions, Data Sources, System Logs, after the platform's own pages |
| `server/modules/report-admin.routes.js` | `/report-admin`, administrator-only on the server |
| `styles.css`, the `.er` block | The tokens and components. Scoped to `.er`, prefixed `er-`; nothing reaches the application |

**The administration is real, not drawn.** `rpt_user`, `rpt_role` and
`rpt_role_tables` are what `resolveReportSession` reads on *every* request, so
a table taken away from a role under Permissions is refused on that role's next
query, not its next boot. The seed writes them once (`sys_schema_state`), so an
administrator's change survives a reload. `rpt_activity_log` records sign-ins,
every run — refusals included — and every change made under Administration;
System Logs reads it. Trigger Board and Settings are the platform's job queue
and server configuration, which a tab does not have, and they open a page
saying where the real ones are. So do SQL Editor, Filters, Jobs, Monitoring,
NL Query and Report Generator.

Four things to keep true when touching it:

- **Follow the platform, not the other way round.** When the platform changes
  a token, a component or a page title, change `er-kit.js` or the `.er` block
  to match. A preview whose blue is not the platform's blue is one that looks
  like a different product.
- **A seeded reporting role sees what the platform shows it.** The platform's
  seeder grants `report:view`, `chart:view`, `dashboard:view` and `nl_query:*`,
  so the sidebar shows exactly those six items to a non-administrator, and
  Administration only to the administrator — and `/report-admin` refuses
  everyone else on the server, which is the control; the hidden section is a
  courtesy.
- **An administrator cannot lock themselves out.** Demoting, deactivating or
  deleting your own account is refused; deactivation and a password change end
  the other sessions of that account.
- **Every sign-in lands on the dashboard**, as the platform's does. Staying on
  the previous account's screen put a non-administrator on an administration
  page.

`tests/e2e/wasm/browser.e2e.spec.ts` drives it inside chapter 09's frame —
signs in, runs a report, takes `bus_account` away from the Support Agent,
reads the log, then signs in as the Support Agent and finds the table gone and
no Administration section.

#### The sign-in screen names the reporting application

`render()` in `templates/wasm/ui/main.js` matches `#/report` **before** the
sign-in gate, deliberately, so the reporting application never needed a session
in this one. Until recently the only link to it was the dashboard card — on the
far side of a sign-in the reporting platform does not share — so a reader who
stopped at the first screen was never told a second application had been
generated for them. `templates/wasm/ui/views/login.js` carries that link now, as
a plain `<a href="#/report">`, because `hashchange` is already wired to the
router.

### `docker compose up --build` — the three things that have to hold

The generated project ships two ways to run: `Dockerfile` at the root builds the
whole application into one image, and `backend/Dockerfile` + `frontend/Dockerfile`
build the split pair the compose file uses by default. **The default is the
split pair, so that is the path that has to work** — and each of these three
broke it in a way that reads like something else:

| What | Why it is not obvious |
|---|---|
| **Both service Dockerfiles `COPY . .` before installing** | The root manifest is a workspace root naming `backend`, `frontend` *and* `tests`. Copying the three manifests alone — the usual cache trick — fails with `Workspace not found "tests"`, which reads like a missing file rather than a missing directory. The root Dockerfile already knew this; the service pair did not |
| **`backend/run-app.sh` runs `bun run migrate` before starting** | Nothing else in the split build does. `docker-start.sh` covers the single image; the `backend` service had no equivalent, so a fresh volume gave a backend that died on `relation "sys_system" does not exist` and compose reported only "container is unhealthy". `migrate` runs the seeds too, and both halves are idempotent |
| **Every health check probes `127.0.0.1`, never `localhost`** | Inside the container `localhost` resolves to `::1` as well, busybox `wget` tries that first, and the API listens on IPv4 only. The probe answers "connection refused" against a server that returns 200 to the host — the backend never goes healthy, and the front end, which waits on it, never starts |

Two consequences worth knowing. `COPY . .` means **any** file change invalidates
the install layer, so a rebuild is a full rebuild — that is the price of an
install that works at all. And both runtime stages copy the pruned
`node_modules` out of the builder rather than re-installing, for the same
workspace reason: the runtime stage has no `tests` directory to install against.

**The `report` image builds this repository's `reporting/`, copied in at generation.**
`writeReportingFiles` (`full-stack.generator.ts`) calls `vendor-reporting.ts`, which copies
`reporting/`'s `src`, `public`, `scripts`, `mastra` and the root build files (no docs, tests,
screenshots or deployment notes; about 20 MB, most of it Monaco) to `<project>/reporting/platform/`,
and the Dockerfile's `# <vendored>` stage is `COPY platform/`. Where there is nothing to copy — the
browser bundle's memory filesystem — the `# <fetched>` stage sparse-clones the same `reporting/` from
`businessappwithai/app-with-ai` (public) at `REPORT_REF`. **The modelling tool asks for no copy**
(`/api/generate` passes `--no-vendor-reporting`, `GenerationSettings.vendorReporting: false`): it keeps
every project's source in a git history (`project-git.ts`) that refuses a file over 5 MB, and Monaco's
TypeScript worker in `reporting/public/vs` is 7 MB — every tool generation failed with "Project source
exceeds the snapshot size limit" until it did. A generation without the copy also removes one an
earlier run left. Held by `tanstack-start-nestjs/__tests__/vendor-reporting.test.ts`.

Both images also carry `model/model.eml.mmd`. Without it the model-context
assistant logs `No model/model.eml.mmd shipped with this application` on every
start and answers nothing.

### The downloaded zip — four applications, all as source

*Download the deployable app* on `run-in-browser.html` writes what `appwithai generate --with-chat` does: the
application, `reporting/platform/`, `assistant/` and `mobile/platform/`. A browser has no checkout to copy the last
three from, so `scripts/project-sources.ts` runs the same copiers into `website/assets/vendor/project-sources.json.gz`
(about 5 MB, text only; `sync:common` writes it, git ignores it, the site's deploy writes it again).
`generateFullStack({ sources })` puts the files at the root of the memory filesystem, where the pipeline looks for a
checkout, and turns chat on. **A new directory a copier takes is in the zip with no change here; a binary file is not
carried and fails the pack.** Held by group 9b of `website/scripts/website-e2e.mjs`.

### `docker compose run --rm e2e` — every generated application tests itself, with its reporting platform

The compose file has an `e2e` service behind the `test` profile (`docker compose up` never starts it). It builds the
generated `tests/` project (`tests/Dockerfile`: Bun installs and runs the suites) and attaches to the running
stack (`E2E_ATTACH=1`) once the backend and `report` are healthy, the front end has started and `report-seeder` has
exited 0. `--skip-tests` drops the project and the service together (the `# <e2e>` markers in the compose template).

Beyond the per-entity suites (03 CRUD, 05 rules, 06* workflows, 15 lifecycle, 23 editor API), three model-driven suites
cover the seam between the two products: **26** (who may press which action button, per role), **28** (the reporting
platform held to `reporting/reporting-pack.json` — names, widgets, every report and chart run, each role let in exactly
when its tables admit the query) and **29** (records written through the application show up in the platform's register
report). `harness/reporting.ts` reads the pack off disk; **never re-derive what it expects**.

`docker compose run --rm e2e-ui` is the browser layer (`tests/ui`, Playwright 1.62 on `oven/bun:1.5.0`):
sign-in and dashboard, an entity list, the rules & workflows editor, a record's action buttons and the reporting
platform's dashboards. Its image is the **Debian** Bun, because Playwright's Chromium needs glibc and the Alpine image has
none, and the backend's compose `CORS_ORIGIN` default lists `http://frontend:<port>`
because that is the origin its browser signs in from.

Things learned bringing it up on the CRM model (63/63 API suites, 7/7 browser specs, run from the containers):

- **The platform refuses the application's `Origin`** (`INVALID_ORIGIN`, 403 on sign-in), so a report session sends the
  platform's own. The compose file sets `CORS_ORIGIN` and `BETTER_AUTH_URL` on `report` for the same reason.
- **`tables: []` in a pack role means every table for the administrator only.** The generated `User` role in a model
  that restricts every entity has none, and the platform correctly refuses it everything; the browser build reads it by
  `isAdmin` too. A helper that treats empty as "all" for everyone reports a bug that is not there.
- **The harness still runs under Node in the browser edition, whose strip-only mode rejects TypeScript parameter
  properties** (`constructor(readonly x)`).
- Reporting sign-in is rate limited (5 a minute): one client per account, no sign-out, wait out a 429.

### The chat assistant's side of a generated application — two switches, embed mode, chat-only

An orchestrator (`app-and-report-with-ai-tanstack`, `assistant/`) can put a chat assistant in front of
a generated application and its reporting platform. The assistant has no access of its own: it forwards
the person's own session and every guard here answers as it would for the browser. What the generated
application carries for it:

| Piece | Where |
|---|---|
| `CHAT_ENABLED` (default true) and `CHAT_ONLY_MODE` (default false), category `chat` | `templates/common/seeds/system-config.ts.hbs`; toggled on Admin → System Config; served as `chatEnabled` / `chatOnlyMode` by `GET /api/sys/app-info` |
| Chat-only mode, enforced on the server | `backend/src/common/chat-bridge.ts`, asked by `SessionAuthGuard` on every request: 403 `CHAT_ONLY` |
| Embed mode: no sidebar or header inside a frame | `frontend/src/components/layout/app-layout.tsx` (`isEmbedded` in `lib/api-client.ts`) |
| A 401 inside the frame tells the assistant instead of drawing a sign-in page | `frontend/src/contexts/auth-context.tsx` (`postMessage({ type: "app:signed-out" })`) |
| Outside the frame, a `CHAT_ONLY` refusal sends the browser to `/chat/` | `frontend/src/lib/api-client.ts` |

Things to keep true:

- **Chat-only decides where people work, not what they may read.** The access guards protect records
  wherever a request comes from. So it locks nothing when `CHAT_BRIDGE_SECRET` is unset (under 32
  characters), when the switch cannot be read, or for an administrator — somebody must be able to reach
  the application to turn it off.
- **"Came through the assistant" is one of two signed things**: the `chat_embed` cookie naming that
  person (a page in the frame), or the `x-chat-bridge` header (the assistant's own calls). Both are
  `<base64url(JSON)>.<base64url(HMAC-SHA256)>`; the assistant's `signing.ts` writes them and the
  reporting platform carries a third copy of the verifier. Keep the three in step.
- **`CHAT_ONLY` is in the error catalogue** (`log-spec.json` and `common/errors/catalogue.ts`). A code
  the catalogue does not name is replaced by `FORBIDDEN` on the way out, and the front end then never
  sees the one it redirects on. Found by running a generated application, not by reading it.
- **`chat-bridge.ts` is copied by name** in `nestjs-backend.generator.ts`, like `ttl-cache.ts`: nothing
  scans `src/common/`. A file that is not copied is an import that does not resolve in every
  generated backend.
- The browser (`--standalone`) stack has none of this; there is no assistant in a tab.

Held by `templates/__tests__/chat-bridge.test.ts`.

**The application's MCP server (`POST /api/mcp`) is a second door onto the same records, and asks the
same `%%rbac` question.** The decision lives in `modules/auth/entity-access.policy.ts.hbs`
(`EntityAccessPolicy`): `EntityAccessGuard` is an adapter that reads the entity and operation off the
URL, and `mcp.service.ts` asks the policy per tool call — the MCP route names no entity in its path,
so a guard alone let every role read every entity through it. `tools/list` is the caller's (an entity
tool only for an operation their roles allow); a refused entity and a missing record answer the same
`NOT_FOUND`; `update_`/`transition_` require `version`; `list_` runs `BusService.list` +
`parseFilters` + `TransitionService.awaitingFilters`, the same code as `GET /bus/:entity`; the route
answers 200, not Nest's POST default 201. `session_me`, `catalog_entities`, `catalog_admin_pages` and
`app_info` are `/me`, `/sys/tables`, `/me/permissions` (both via `MeService`) and `/sys/app-info`.
`MCP_STATE_SECRET` (32+) has no fallback: without it, production answers 503. `--with-chat` implies
`--with-headless`, because **the assistant reaches both products' data through MCP only**
(`intelligence/docs/mcp-only-migration-plan.md`): `intelligence/src/server/mcp/client.ts` is its one client,
and only the sign-in proxy, the reporting delegation and the framed pages stay plain HTTP. Held by
`templates/__tests__/mcp-entity-access.test.ts`, generated suite `31-app-mcp` (every MCP answer against the
REST answer for the same account), and `intelligence/src/server/__tests__/mcp-only.test.ts`, which fails on
any REST data path in the assistant's source and on any request to a stand-in product other than `/api/mcp`
and the delegation.

**Generating with the assistant: `--with-chat`.** `intelligence/` is the one source of the assistant. A project
generated with `--with-chat` (`GenerationSettings.chat`; off by default, and off leaves the output as it was)
gets, from `generators/tanstack-start-nestjs/vendor-assistant.ts`:

| Written | What it does |
|---|---|
| `assistant/` | The service's source, with its `deploy/` bundle (compose overlay, nginx gateway) and `scripts/` (`gateway.ts`, `run-chat.ts`) — no tests, previews, QA output or dependencies |
| `.env` | `COMPOSE_FILE=docker-compose.yml:assistant/deploy/docker-compose.chat.yml`, `COMPOSE_PROFILES=chat`, one `CHAT_BRIDGE_SECRET`, `PUBLIC_ORIGIN`, `GATEWAY_PORT`. Never replaces a secret; `.env` is git-ignored |
| `backend/.env` | The gateway origin added to `CORS_ORIGIN` (Better Auth refuses a sign-in from an unknown one) and the same secret |
| `reporting/Dockerfile`, `reporting/subpath-overlay.ts` | The platform built for the `/report` prefix, using the orchestrator's overlay verbatim (`# <chat>` markers; absent without chat) |

Run it **locally** (see "Run locally" above): the application on :4000/:4001, then `bun assistant/scripts/run-chat.ts`
from the project. One origin at http://localhost:4080 — `/` the application, `/chat/` the assistant — through
`scripts/gateway.ts`, which sets `X-Real-IP` itself and relays the conversation-events WebSocket. Docker:
`docker compose up --build` (the `.env` makes compose merge the overlay and turns the `chat` profile on). Held by
`generators/tanstack-start-nestjs/__tests__/vendor-assistant.test.ts` and `intelligence/src/deploy/__tests__/`.
**The front end's dev server peaks near 14 GB** and is killed on a 16 GB machine; run a production build
(`cd frontend && bun run build && bun run start`) when anything else is running.

**The assistant's web interface is CopilotKit's OpenBot app (MIT), built, not copied.** `bun run build` in
`intelligence/` (`scripts/build-openbot.ts`) fetches OpenBot at the commit pinned in `deps.json` into the
git-ignored `.checkouts/openbot`, applies `openbot-app/overlay.patch` (20 lines), adds our files from
`openbot-app/appwithai/` (base-path shim, password sign-in, tool renderers, proposal card, ticketed pages
drawn inline in the conversation, scope), type-checks them against OpenBot's types with `bun check`, and builds into `dist/client` — so
the build needs git and the network once, and the Dockerfile installs git. There is no `src/client/` and no
React or Vite in the package's own manifest. Things to keep true:

- **Every message stays with the two products.** One Bot; `scope.ts` hides Bots, Agents, Routines, Skills,
  Connections, Settings, attachments, voice and computers and sends their addresses home; the system prompt
  answers anything else with `OUT_OF_SCOPE_REPLY` and no tool call. Opening an OpenBot screen in the overlay
  means adding its path to `PATHS_IN_SCOPE` (the home composer goes through `/start/<id>`, which is why it is there).
- **No CopilotKit Intelligence** (not MIT): stored turns come from our store (`GET /api/copilotkit/threads/:id/messages`),
  read marks are remembered per person (`markConversationRead`; without them OpenBot re-marked twice a second).
- **A failed run says `RUN_FAILED_MESSAGE`**, never the model call's error: OpenBot prints a run error verbatim.
- **The chat finds the place; the person works there.** An opened list, record, report or chart is drawn in
  the conversation (`workspace.tsx`), editable in place. To change a record the assistant searches and calls
  `open_record`; to add one, `open_new_record` opens the application's empty New form (`?new=1`, read by
  `ad-list-shell.tsx`). The `propose_*` tools remain for when the person asks the assistant to make the change;
  `propose_create` creates through the application's MCP `create_<entity>` after Confirm.

Held by `openbot-app/__tests__/` (the base-path rule, the scope lists, the patch applying at the pin),
`src/openbot/__tests__/api.test.ts`, `src/server/__tests__/openbot-page.test.ts` and `mcp-only.test.ts` (which
reads `openbot-app/appwithai/` too), and `e2e/client.e2e.ts` (offline) plus the live `e2e/generated*.e2e.ts`.

### The mobile app's side of a generated application — on by default, `--no-mobile` to leave it out

Every application the `appwithai` CLI or `/api/generate` writes comes with its phone app
(`GenerationSettings.mobile`, default true; `--with-mobile` is still accepted). **`mobile/` in this repository
is its one source** — the separate MobileAI repository is not read — and it is built and run on Bun 1.5.0 like
everything else: read `mobile/CLAUDE.md` before changing anything in it. The person signs in with the **application's own
session** (`AUTH_MODE=appwithai`, its ADR-0015) and everything is read and written **as that person**, so the
application's own access guards decide. The browser (WASM) stack never has one: a tab has no server for it.

| Written by `generators/tanstack-start-nestjs/{vendor-mobile,mobile,mobile-launcher}.ts` | What it does |
|---|---|
| `mobile/platform/` | The phone app's source, without its tests, ADRs, QA evidence or dependencies. Where there is nothing to copy (the zip built in a browser), the launcher and the image fetch `mobile/` from this public repository at `MOBILE_REF` (default `main`) |
| `mobile/agent/` | An agent package derived from the model: tools, permissions, record types ranked lifecycle-first, and one knowledge page per entity from `renderSkills(…, { reader: "person" })` — labels and buttons, no column codes |
| `mobile/run-mobile.ts` | The local launcher `./start.sh` runs: builds in the git-ignored `mobile/.build`, rebuilds only when the source or the agent changed, serves :4090 with its server on :4091 |
| `mobile/docker-compose.mobile.yml`, `mobile/android/agent-config.json`, `mobile/README.md` | The compose services, the Android shell's config, how to reach it from a real phone |
| `.env`, `backend/.env` | `MOBILE_BRIDGE_SECRET`, `CHAT_BRIDGE_SECRET`, `APPWITHAI_TENANT_ID`, `MOBILE_PORT`, and the phone's origin in `CORS_ORIGIN` |

What it can do: search and open records, press lifecycle buttons, add and edit records (references chosen from a
searched list), and open reports, charts and dashboards. Nothing is deleted from the phone.

Things to keep true:

- **Only the person writes.** A write goes through `/api/v1/data/update` after a tap and a confirmation; those
  operations are marked `writes: true` and no tool call can reach them (`mobile/ADR/0018`). What `/me/permissions`
  says decides only what is *offered*: the application judges every write.
- **Secrets are never replaced** and the two files always agree; a second run changes nothing.
- **A phone app that cannot start never takes the application down.** `start.sh` says why (a port in use, a failed build) and leaves the rest running; `MOBILE=off` skips it.
- **A real phone needs `MOBILE_PUBLIC_ORIGIN`, an `https://` address.** The device key uses Web Crypto, which a
  browser withholds from plain HTTP on anything but localhost.
- **One fixture holds the two halves together:** `mobile/tests/fixtures/appwithai-generated-agent/` is the package
  generated from `crm.eml.mmd`. `__tests__/mobile.test.ts` compares the generator's output with it and
  `mobile/packages/agent-core/src/generatedPackage.test.ts` loads it through the phone's own loader. Change
  what `mobile.ts` or `skills.ts` writes and regenerate the fixture in the same commit.
- **The pipeline imports only `node:fs/promises`, `node:path` and Web Crypto** for this, because the browser bundle
  reaches it; `build:fullstack-browser` is stale after any change here.

Held by `__tests__/{mobile,vendor-mobile}.test.ts`, generated suite `32-mobile-delegate` (needs
`MOBILE_BRIDGE_SECRET`; written only with the phone app), CI's *The phone app's own checks* job, and the phone
build and sign-in in *Generate an application and build it*.

#### What is on the phone — a switch on each window, report, chart and dashboard

Off until something says so (`mobile/ADR/0019`). An administrator turns a window on in **Admin → Windows** (the
list's *Mobile app* switch, or *Show in mobile app* on the form) and a report, chart or dashboard on in the
reporting platform's own lists. A model sets where each starts: `mobile: true` on `%%entity`, `%%report` and
`%%dashboard` (`EML166`–`EML168`). A model with none gives a phone app that says to ask an administrator.

| | Application | Reporting platform (`reporting/`) |
|---|---|---|
| The switch, and what the model said | `sys_window.is_mobile`, `is_mobile_declared` (migration `029_window_mobile`) | the same two columns on `report_definitions`, `chart_definitions`, `dashboard_layouts` |
| Who is on a phone | the session's stored `userAgent` is `appwithai-mobile`, set when `delegate.controller` opens it | the same mark, set when the delegation claims `channel: "mobile"` — the chat assistant shares the secret and claims nothing |
| Which routes it may call | `common/mobile-channel.ts`, asked by `SessionAuthGuard` | `lib/auth/mobile-session.ts` — a route that does not `admitMobile` sees no session |
| Which records or reports | `CapabilityService.decide`, **before** the administrator's bypass: 403 `NOT_ON_MOBILE` | `catalogWhere` / `visibleToCaller` in `lib/services/mobile.ts`: 404 |

- **The two columns are how a choice survives.** Where they differ, an administrator decided, and the seeds keep
  it; where they agree, the model's new word is taken.
- **The products enforce it, never the phone.** The phone's lists are a minute old at most and decide nothing.
- **A line item follows its parent's window**, and the switch only takes away: a role must still admit the record.
- **A new route the phone calls** goes in the product's allow-list too, or it answers 403 to a phone only.
- **A refusal is never answered from the phone's saved copy** (`BusinessDataTool`, `REFUSALS`): with the switch off,
  the last list still came back labelled "cached" until the browser test caught it.
- **Help follows the switch too**: the assistant is answered only from the guide pages of the record types the
  application lists for this person (`mobile/packages/tools/src/appwithai/guide.ts`), and from none when that cannot
  be read. The text itself still ships in the app's files.
- A window's switch is written back to `definition/` by the model sync; the reporting platform's are not.

Held by `generators/__tests__/{mobile-exposure,dictionary-round-trip}.test.ts`, generated suite `32-mobile-delegate`
("to what"), and `reporting/src/lib/{auth,services}/__tests__/mobile*.test.ts`.

### Project wizard flow

```
init → design → logic → generate → enhance → deploy
```

Step vocabulary lives in `packages/web/src/types/project.ts` (`ProjectStep`, `STEP_ORDER`, `STEP_LABELS`, `STEP_ROUTES`). `ProgressStepper` derives itself from there — **add a step in one place only**.

### Web app (packages/web/)

**No Vinxi** — `vite.config.ts` shims `@tanstack/start-api-routes` with `src/lib/start-api-routes-compat.js`. Also loads the root `.env` via `loadEnv` (Vite runs with cwd `packages/web`).

### Graph rules — `%%jdm-graph` carries a whole GoRules graph

The Enhance page's graph editor saves a rule as one `%%jdm-graph <json>` line —
input, decision-table, expression, function and switch nodes plus edges — under a
placeholder `Start --> End` flowchart. `compileRules` in
`packages/generator/src/rules/index.ts` reads it (`parseJdmGraphDirective`,
`validateJdmGraph`, `normalizeGraphActions`); before that it fell through to the
flowchart branch and compiled to an inert input→output graph, so a function or
switch saved, reloaded and decided nothing. The checker accepts the line as prose
inside a flowchart — no language change — and counts a `workflowName` or process
name inside it as naming a `trigger: rule` saga (`EML286`).

Things the compiler and both runtimes now hold, each learned by running a
generated app rather than reading the graph:

- **zen 0.54 runs a function node only from `content: { source }`.** A bare string
  with `export` errors (`unsupported keyword: export`); without `export` it
  returns `{}` and decides nothing. The compiler wraps a string; a node with no
  `handler` is refused at compile time, as is source naming `import`, `require`,
  `fetch`, `eval`, `process` or `globalThis`.
- **A rule's answer is its final output row, and the application acts only on
  `action`.** `prevent`/`validation-error` refuses, `trigger-workflow` +
  `workflowName` starts a process, `transform` needs `transformData`. Values with
  no `action` do nothing. `rule-outcome.ts` says so in the Try-it panel.
- **Table editors' Field/Value columns are not read by the runtime** — it applies
  one `transformData` object. `withTransformData` adds it for the table editor and
  the graph editor, as `%%action` already did.
- **zen unary cells:** `null, ""` and `!= null` work; `not null` is silently never a
  match. The browser runtime's `cellExpression` (`templates/wasm/server/lib/rules.js`)
  reads the same forms against the column's `field`.
- **`event` only chooses the operation** (create / update / delete / any) — before
  and after are judged identically, all before the write. Side effects
  (`transform`, `trigger-workflow`) run after commit.
- **Browser runtime:** `isComputedGraph` routes graphs with expression, function or
  switch content, more than one table, or field-based columns to
  `evaluateComputedGraph`; everything else keeps its old path. The parity test
  `browser-runtime-computed-graph.test.ts` runs each graph through zen *and*
  `rules.js` and compares the verdict.

`scripts/e2e-rules-workflows/specs/` was never committed (the root `.gitignore`
excludes `*.spec.ts`; there is now a negation). Specs 01–06 in its README are not
in the repository. 07 drives the Enhance page; 08 boots a generated app from
`models/rule-kinds.eml.mmd` (the helpdesk model plus one graph rule per node type
and a process a switch starts) and asserts on the records.

Hook handlers are stubs the author fills in, so the runner does the same: a
`<model>.handlers/` directory beside the model (`rule-kinds.handlers/Ticket.ts`) is
copied over the generated `backend/src/modules/hooks/handlers/` before the app
starts (`installHandlers` in `run.ts`). That is what makes the order of a write
observable — a `beforeCreate` hook raises `impact_score`, only the rules then see
it, and the switch starts the process — and `HOOK_TRACE_FILE` records
`beforeCreate` ahead of `afterCreate`.

### The automation builder — the second reader of the same directives

`packages/web/src/lib/automation/model.ts` reads and writes a subset of EML
directly, and it is not the generator. An automation is one sentence — a
trigger, a flat list of conditions that must all pass, an ordered list of steps
— and it round-trips through the same mermaid flowchart with `%%` directives the
generator's parsers read, so an automation saved before the builder existed
still opens and anything saved in it still runs.

Four directives therefore have two forms and two consumers. Change one and check
the other:

| Directive | Generator form | Automation form |
|---|---|---|
| `%%hook` | `%%hook <type> <handler> on <Entity>` → a lifecycle handler module | `%%hook <type> on <Entity>` (no handler) → the automation's trigger |
| `%%workflow` | `%%workflow <name> entity: … kind: …` | `%%workflow name: <name>`, entity taken from the `%%hook` line |
| `%%guard` | *nothing* — the RBAC sense it used to carry is `%%rbac` now | `%%guard <field> <op> <json>` → an automation condition |
| `%%loop` | saga compiler | repeat-while, bounded by the author's `max:`, no nesting |

Whatever the builder can write, `common/language/checker.ts` must accept — a checker
that rejects the application's own output discredits both. That pairing is held
by `packages/web/src/lib/automation/__tests__/checker-accepts-automations.test.ts`.

### A process built in the editor, run on a real record — what it took

A close-out process built entirely in the generated CRM's Rules and workflows screen
(a check, a rule lookup, all six formula operations, two creates, an update, a repeat, a
delete and a REST call) ran on a won deal and four steps did not do their job. Each is
held by `templates/__tests__/workflow-step-values.test.ts`:

- **A Formula's second value may be a variable.** The builder writes `right: {{x}}`, which
  the compiler moves to `operand` verbatim; `Number("{{x}}")` was NaN and the step was
  skipped. `resolveReference` reads a field that is exactly one reference as its value.
- **A Create step's text values are interpolated**, as a REST body already was:
  `Commission {{commission}}` was written into the record braces and all.
- **A Decision on a drawn `%%rule` names the rule and says it decides nothing**, instead of
  the engine's `missing field \`content\``. The rule picker still offers such rules.
- **An emptied date, number or lookup is saved as null.** The form sends `''` for a cleared
  input and the API refused it ("must be a valid date"), so an optional date, once set, could
  never be cleared. `validateData` rewrites `''` to null for non-text references on the object
  the controller then writes.

And one in the seed, found getting a deal to Closed Won at all: it filled every `<state>_at`
move-fact column, so the first edit fired several moves at once and `closed_lost` won.
`withMoveFacts` marks those columns and the seed leaves them null
(`seed-move-facts.test.ts`). Running it also showed the CRM model's `ClosedWonHandoff`,
declared `trigger: automatic operation: UPDATE` with no guard, drafting a contract and an
onboarding kickoff on every update of every opportunity. A `%%guard stage eq "closed_won"` would
not have fixed it — every later edit of a won deal still matches. It is bound to the state now
(`status: closed_won`), so it runs once, when the Closed won button is pressed: a won deal is Final
and locked, so no later edit reaches it.

### The rule and workflow editors are one package, vendored into generated apps

The modelling tool's Logic step and the generated application's **Admin → Rules & workflows**
screen are the same component. It lives once, in `packages/editors` (`@appwithai/editors`,
source only, no build step, aliased to `packages/editors/src` in tsconfig/vite/vitest):
`components/LogicWorkbench.tsx` is the screen (rail, rule editor, lifecycle / process /
status-machine editors, flowcharts, per-topic help) and owns **no I/O** — a host hands it
the rules and workflows as editable objects, `constraintsFor`, a `dryRun`, and a `save`
that is told the whole list.

| Host | Where | What it supplies |
|---|---|---|
| Modelling tool | `packages/web/src/routes/projects/$id/logic.tsx` | the project's EML document, one `PUT /api/projects/:id/eml`, the wizard chrome |
| Generated app | `frontend/src/lib/logic-host.ts` + `routes/admin/automations.tsx.hbs` | `/api/rules` and `/api/workflow-definitions` (diffed on save), `RULE_MODEL` for what a rule may name, `POST /rules/simulate` |

**Generated apps get the package as source at generation time.** `ensureEditorsVendored`
(`generators/tanstack-start-nestjs/vendor-editors.ts`, also `bun run vendor:editors`) copies
`packages/editors/src` into the template's `frontend/src/editors/` — **gitignored, never
committed** — and the frontend generator copies that directory whole. Templates import it
as `@/editors/...`. There is no second copy to keep in step; `vendor-editors.test.ts` fails
if a template holds a file the package owns, or if one is tracked by git. A new dependency of
the editors goes in `packages/editors/package.json` **and** the template's `package.json.hbs`
(`rule-editor-generated-app.test.ts` checks they agree).

Storage in a running application: a rule is a `sys_rule_definitions` row (JDM graph or bare
table); a lifecycle or process is a `kind: automation` row in `sys_workflow_definitions`
(mermaid + `operation` + `trigger_type`, compiled to BPMN on save); a **status machine is a
`kind: state` row** whose edges the host sends and the service writes to
`sys_workflow_transitions` (what `entity-access.guard` enforces) — the executor skips `state`
rows, and a machine the model declared cannot be overwritten.

**What the model declares is shown, read-only.** Its workflows are seeded as compiled BPMN, so the
diagram the author drew is written into the front end at generation (`rules/model-logic.ts` →
`lib/model-logic.ts`, `MODEL_WORKFLOWS`, read by the same `extractWorkflowSections` the modelling
tool uses). The host lists them beside the ones built in the app and passes `lockedWorkflows` to the
workbench, which marks them `model`, hides Delete, shows a note and sets `inert` on the editor
(from a ref — React 18 and 19 spell the attribute differently); `save` never writes them. A rule has a
`title` column (migration 020) beside its identifier `rule_name`, so a rule written in the app reads
as it does in the tool; a rule the *model* seeded has none and shows its identifier. The runtime
orders nothing by priority, so the host passes `rulesHavePriority={false}` and the field is not
offered. `slugifyRuleName` keeps a name that is already an identifier (`invoiceControl`) — flattening
it renamed model rules on save and broke a process's lookup of them.

**The session guard answers a failed lookup 503, not 401.** The front end signs the person out on
any 401, so a busy database during `getSession` used to bounce a perfectly good session to the sign-in
page.

The generated app's own joints (not shared): `components/rules/RuleGraphEditor.tsx` hands the
panel what *this* model declares (`lib/rule-model.ts`, written by
`writeRuleModel` in `generate-application.ts` from `rules/rule-model.ts`; each entity carries its
model `name` as well as its table). A rule has no "runs when": attaching it to a
workflow's hook `PUT`s `operation` (CREATE/UPDATE/DELETE/ALL), and `sameOperation` makes
`afterCreate` find a create rule too, because the table keeps the write, not the hook.
The backend (`rules-engine.service.ts.hbs`) prepares a graph the way the compiler does —
a function node's bare source becomes `{ source }`, a transform row gets `transformData`,
and `import|require|fetch|eval|process|globalThis` is refused. The generated app's
`vite build` bundles Monaco: expect ~7 minutes, not ~2.5.

`scripts/e2e-rules-workflows` proves "exactly like": `LOGIC_TARGET=generated` points specs
01–04 at the generated app's screen instead of the Logic step.

Four things those editors have to keep true:

- **An `%%action` rule is a `collect` table: every row that fits runs.** The
  first-match wording, the "add a catch-all row" advice and the shadowed-row
  check all belong to `first` tables only — under `collect` a row with no check
  acts on *every* record (a blank `prevent` row refuses every write).
  `checkCoverage`, `validateDecisionTable`, `evaluateTable` and the editor's
  copy all branch on `hitPolicy`. The table's single input has no field: each
  cell is a whole-record check (`status == "withdrawn" and withdrawn_on ==
  null`), evaluated by `evaluateExpression` in `bpmn-model.ts` — the one copy
  both editors and `lib/eml/decision-table.ts` use. It returns `undefined` for
  anything outside `field op value` joined by `and`/`or`, and the caller then
  claims no verdict.
- **A compiled rule is a JDM graph of zen literals** (`'prevent'`, `''`).
  `asDecisionTable` in `rule-content.ts` reads a graph's outcome cells back as
  plain text, maps `prevent` to the editor's `validation-error`, and drops
  `ruleId` and unused columns. The engine's `asJdmGraph` quotes a bare table's
  cells again on the way in, so an edited rule round-trips. Input cells are
  expressions and are never unquoted.
- **The backend accepts a `collect` table's field-less input** —
  `rules.service.ts.hbs` checks fields on outputs only for `collect`, as
  `validateStoredRuleContent` does. Requiring one refused every edit to a rule
  the model declared.
- **A graph compiled from a `%%rule` flowchart has no node positions** — the
  rules engine needs none, the canvas needs one per node. Opening such a rule
  threw `Cannot read properties of undefined (reading 'x')` and took the whole
  Rules and workflows screen down (13 of the CRM's 30 rules).
  `GoRulesEditorPanel` runs every graph through `withNodePositions`
  (`lib/eml/graph-layout.ts`: column = longest path from a source; a position
  already given is kept) and fits the view on open. Held by
  `lib/eml/__tests__/graph-layout.test.ts`, which compiles the CRM's rules.
  Those graphs still decide nothing — `%%rule` is `validated`, its conditions
  are text in node labels — so a switch shows "No conditions".
- **The Logic page refuses a rule or process with no entity or no name**
  (`lib/eml/section-problems.ts`), and so does `PUT /api/projects/:id/eml`. Saved
  without one it became `%%rule x on  event: …`, which the checker reads as a
  rule on an entity called `event` — a warning, so the model still checked clean.

The editors' help is Markdown under `packages/web/src/content/help/`, inlined
with `?raw`. `help-content.test.ts` fails when an editor offers an event,
outcome, step type, check or inspector field its page does not name.

### AI package (packages/ai/)

Mastra instance (`src/mastra/index.ts`) registers `codeAgent` only. The four agents in `src/agents/*` are used directly by the converter and ERD workflow — not on the Mastra instance. RAG uses one pgvector HNSW index (`model_context`) keyed by `projectId`; spec chunks use `SPEC_PROJECT_ID = "__eml_spec__"`.

---

## TanStack Start API Routes

This section is about **`packages/web`**, the modelling tool. The generated
frontend's `/api` proxy routes are a different convention on an older TanStack
version — see below — and must not be "fixed" to match this one.

Use `createFileRoute` + `server.handlers`. **NOT** `createAPIFileRoute` (deprecated).

```typescript
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/projects/$id")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const { getDatabase } = await import("@appwithai/core/services"); // lazy import!
        const db = getDatabase();
        // ...
        return new Response(JSON.stringify(result), {
          headers: { "Content-Type": "application/json" },
        });
      },
    },
  },
});
```

Rules:
- Lazy-`import()` server-only modules inside handler body (keeps them out of client bundle)
- Always return `Response` with explicit `Content-Type`
- **Every route touching a project must call `requireProjectAccess`**
- Dynamic segments: `$id`, `$serviceName` (not `[id]`)
- Flat-file segments use `.`: `api/projects/$id/eml.download.ts` → `/api/projects/$id/eml/download`
- Never edit `routeTree.gen.ts` by hand

**Env vars:** Client components use `import.meta.env.VITE_*`; server handlers use `process.env.*`.

### The generated app's `/api` proxy routes export the same call twice

Three templates — `frontend/src/routes/api/{$,auth/$,copilotkit/$}.ts.hbs` — proxy
the browser to the NestJS backend, and each ends with two exports built from one
shared, **non-exported** `handlers` object:

```ts
const handlers = { GET: handler("GET"), /* … */ }

export const Route = createAPIFileRoute("/api/$")(handlers)
export const APIRoute = createAPIFileRoute("/api/$")(handlers)
```

Neither may be an alias of the other, and both must exist. Two readers want
opposite things:

- The **route-tree generator** requires `Route` to be initialised by a call
  expression directly. Assign it from a local const and the generate fails with
  `expected "Route" export to be initialized by a CallExpression`, leaving no
  `routeTree.gen.ts` — which every route file imports, so the frontend does not
  type-check at all.
- The **dev server** imports the file as `?pick=APIRoute`, which strips every
  other export. An `APIRoute` written as `= Route` then points at a binding that
  is gone and throws `ReferenceError: Route is not defined` at import — every
  `/api` call answers 500, sign-in included, while the backend is perfectly
  healthy and answering the same request with 200.

The router also registers an API route file by its `APIRoute` export alone, so a
file exporting only `Route` is silently absent and answers with the HTML of a
missing page rather than a recognisable 404. Held by
`packages/generator/src/templates/__tests__/api-route-exports.test.ts`.

---

## Logging

**`packages/core/src/logging/log-spec.json` is the single source of truth.** Levels,
channels, messages and redaction are declared there; a call site names an event
and the spec decides the rest.

```ts
import { getLogger } from "@appwithai/core/logging";
getLogger("pipeline").event("pipeline.generation.completed", { project, files, durationMs });
```

Never write a level and a sentence at a call site. Naming the event keeps one
line per event in the catalogue, makes it greppable, and lets a test assert a
failure was reported without knowing its wording. Adding a log line means adding
an entry to the spec first.

| Rule | Why |
|---|---|
| Channels declare the level of their **least severe event** | Resolution takes the *quieter* of channel and environment, so no channel can be louder than its environment permits |
| `LOG_LEVEL` / `LOG_LEVEL_<CHANNEL>` override both | One subsystem turned up at 3am without a redeploy |
| stdout only, `sync: false` in production | Whatever runs the process collects it; a syscall per line is not free |
| An unknown event id is reported at `warn`, not dropped | A typo must not become silence |
| Never log a request body, a query string, or a field's value | Business data and credentials. `changedFields` logs the *keys* |

Two checks hold it together, both in `packages/core/src/logging/__tests__/`:
`logger.test.ts` reads the JSON actually written rather than spying on Pino, and
`spec-conformance.test.ts` asserts every `.event(…)` in the tree names a declared
id **and** that the spec declares nothing that nothing emits.

### The pipeline takes a logger; it does not import one

`build:fullstack-browser` bundles the pipeline for a browser tab, where Pino
cannot run. So `generate-application.ts` depends on the one-method
`PipelineLogger` port (`pipeline/logger-port.ts`) that `ChannelLogger` satisfies
structurally: Node passes the real logger, the browser passes `NO_LOG`. **Never
import `@appwithai/core/logging` from anything the browser bundle reaches** —
`bun run build:fullstack-browser` then fails, and `grep pino website/html/assets/appwithai-fullstack.js`
must stay at zero.

A CLI run is silent unless `LOG_LEVEL` is set (`cliLogger`): a terminal's stdout
is its report to the person watching, and interleaving JSON through it helps
nobody. The `/api/generate` path always logs.

### The generated application

Ships its own copy, derived from the canonical spec by
`packages/generator/src/logging/generated-spec.ts` — **not** a template, so the
two cannot drift. Channels not marked `generated` are filtered out.

- `backend/src/common/logging/logger.service.ts` — Pino, the Nest `LoggerService`
  adapter, `installHttpLogging`, `installProcessLogging`, and the
  `AsyncLocalStorage` request context.
- The spec is **read off disk**, and `nest-cli.json` copies it into `dist/src/`
  as a build asset. An imported JSON would be inlined and the deployed file
  would be decorative.
- **HTTP logging is a Fastify `onResponse` hook, never a Nest interceptor.**
  Interceptors run after guards, so an interceptor sees no 401 or 403 and none
  of the better-auth routes. This is the mistake to not make twice.
- The exception filter stashes its exception on the request (`__logError`) for
  that hook — the hook sees every response, the filter sees the error.
- `requestId` and `userId` come from the request context, so a service never
  takes a user it has no other use for.

---

## Database

PostgreSQL via Kysely. **One connection site:** `packages/core/src/config/db.config.ts`.

```
DATABASE_URL=postgresql://user:pass@host:5432/dbname
# or: PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE
```

Migrations applied via `runMigrations()` from `@appwithai/core/services`. pgvector required for model-context assistant.

---

## Security Patterns

### Project access
**Every route touching a project must call `requireProjectAccess`.**

```typescript
import { requireProjectAccess } from "@/lib/project-access";
const access = await requireProjectAccess(request, params.id, "read_write");
if ("response" in access) return access.response;  // 401 / 403 / 404
```

### Three routes are public; every other one is guarded
`auth/login`, `auth/register` and `health` answer without a session. Everything
else under `packages/web/src/routes/api` calls `requireProjectAccess` or
`requireUser` before it does anything — and
`tests/e2e/02b-unauthenticated-surface.e2e.spec.ts` proves it by reading the
route directory, working out each file's path and verbs, and driving all of
them with no session. It keeps no list, so a route added tomorrow is covered
tomorrow.

### Routes that are not about one project
`requireProjectAccess` has no answer for the rules store, the workflow-run log,
or the admin read models — and those were left with no check at all, so an
anonymous request could list every business rule in the installation, rewrite
one, or delete it. A rule decides whether a write is refused, so that is control
over what the application permits, not a listing of metadata.

```typescript
import { requireUser } from "@/lib/require-user";
const caller = await requireUser(request, "rules", "write");
if (caller.response) return caller.response;      // 401
```

### A streaming route settles access before the stream opens
`/api/generate` and `/api/deploy` answer as server-sent events. A refusal
written as an SSE frame arrives inside a 200 — by which point the caller has
already been given the generation, or the `docker build`. Read the body, resolve
the project, `requireProjectAccess`, and only then construct the stream.

### Rate limiting
```typescript
const { AUTH_LOGIN_LIMIT, enforceRateLimit } = await import("@/lib/rate-limit");
const limited = enforceRateLimit(request, "auth:login", AUTH_LOGIN_LIMIT);
if (limited) return limited;
```

### A listing has no single project to ask about
`requireProjectAccess` answers "may I touch this project". A route that lists
across projects — the diagram library's `GET /api/mermaid` with no `projectId` —
has no such question to ask, and serving the whole table for the client to
filter is how that endpoint came to hand every project's diagrams to anybody.
`accessibleProjectIds(userId)` in `project-access.ts` is the other half: the
ids this caller owns or is a member of.

### An id in the path names the thing; the path names whose it is
`erd_versions` is reached as `/api/projects/:id/erd-versions/:versionId/...`,
and the handler resolved the version by id alone. The access check passed —
against the project in the URL — and the write then landed on whichever project
the *version* belonged to: a caller with write access to one project could roll
back, or permanently delete, another project's history. Scope the lookup to the
project as well as the id, in the service rather than the route, so a caller of
the service cannot forget.

---

## Code Style

**TypeScript strict flags:** `noUnusedLocals`, `noUnusedParameters`, `noUncheckedIndexedAccess` (every index → `T | undefined`, narrow before use), `noImplicitReturns`, `isolatedModules`, `experimentalDecorators`.

**Style, kept by hand (there is no formatter):** 2-space indent, LF, line width 100, double quotes, semicolons always, ES5 trailing commas.

**Naming:** functions→camelCase, Types/Classes→PascalCase, primitive constants→UPPER_SNAKE_CASE, instance constants→camelCase, logic files→kebab-case, React component files→PascalCase.

---

## Environment Variables

**AI:** `LOCAL_AI_BASE_URL` (:8000/v1), `LOCAL_AI_MODEL`, `LOCAL_AI_EMBEDDING_MODEL`, `LOCAL_AI_EMBEDDING_DIMENSIONS` (384)

**Database:** `DATABASE_URL` or `PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE`

**Web (client must use `VITE_`):** `VITE_APP_URL` (:3000), `VITE_API_URL`, `VITE_MASTRA_URL` (:4111)

**Security:** `SESSION_SECRET`, `JWT_SECRET`, `DB_ENCRYPTION_KEY` (base64, 32 bytes)

**Logging:** `LOG_LEVEL`, `LOG_LEVEL_<CHANNEL>` (e.g. `LOG_LEVEL_DB`), `LOG_PRETTY`,
`LOG_SYNC`, `LOG_NAME`, `DB_SLOW_QUERY_MS` (500), `HTTP_SLOW_REQUEST_MS` (1000)

**Mastra:** `MASTRA_DATABASE_URL` (default `file:./appwithai-mastra.db`), `MASTRA_PORT` (4111)

**Cloud deploy:** `APPWITHAI_PULUMI_SDK_DIR` (default `~/.appwithai/pulumi-sdk`) — where
`/api/cloud-deploy` installs the Pulumi SDK on first use, at the exact versions in
`packages/web/src/lib/pulumi/sdk.ts`. No manifest declares `@pulumi/*`, by design; to move a
version, install it beside those programs and `bun check` them against the real types.

---

## One protocol document — `website/llmtext/llms.txt`

`llms.txt` is the document a language model is pointed at to **write a model or
change one**, published at `https://www.appwithai.org/llms.txt`. It replaced four —
`llms-full.txt` and `llmdetailed.txt` (authoring, one-pass and gated) and their
derived enhancement editions — which are deleted. There is one file, so no URL a
model is given can lead to a second account of the language.

**The protocol is a short controller, `llms.txt`, plus six lazy-loaded chunks (`working-session`, `eml-syntax`, `eml-dictionary`, `eml-reporting`, `checker-rules`, `enhancement-examples`, each `.txt`) — and nothing else.** The controller (about 1,000 tokens, budgeted in `llmtext-claims.ts`) holds the MUST rules, the load order, the validate commands, the stop conditions and the output contract, and names each chunk by its full published URL; a model fetches a chunk only when the step needs it. GitHub Pages types `.md` as `text/markdown`,
which ChatGPT's web reader refuses (`400 Unsupported content-type`), so there is no `llms.txt`: the document
is `website/llmtext/llms.txt`, served as `text/plain`. Edit it there; the orchestrator and the site carry
byte copies of the same files. `bun run test:llmtext` holds the chunks to one another as a single document (section references, status tables, wording rules) and each chunk to its own examples and host spelling.

**New or enhance is decided by one fact: did the user give a `.mmd`?** §1 is one
procedure, run as a working session (modelled on gstack's `/office-hours`): decide the mode
from what was given, ask the pace (*walk me through it* or *just build it*), then
the forcing questions, premises (Gate A), two rosters — minimal and complete
(Gate B), one Application Dictionary dossier per entity including its form
layout (Gate C), behaviour (Gate D), write, validate, audit, review, deliver. The
enhancement rules the derived editions existed for are all in it: ask for the
file, never reconstruct one from memory, inventory before editing, hand back the
whole file, and prove nothing was lost with a before-and-after table.

**It is authored, not derived.** It began as the site's language-only
`llms-full.txt` with §1 and §3.7 rewritten; the language reference after §1 is
that text. Edit it in place. The website publishes this same file at its root
(`/llms.txt`) straight from `website/llmtext/`, and the orchestrator reads it from there
too — there is no second copy to keep in step.

**`bun run test:llmtext` holds it** (`scripts/ci/llmtext-claims.ts`): every code it
cites exists, every auto-fixable code is tabulated and counted right, every
`§N.N` resolves, every directive's status matches `appwithai-language.json`, every
fenced `mermaid` example parses to its entities and checks with no help or layout
gaps, the fifteen dictionary-completeness codes match `DICTIONARY_COMPLETENESS`, the
mode and enhancement rules are present by their wording, the host is written in
full, and `website/llmtext/` holds the controller and its named chunks and nothing else. Every fenced `mermaid`
example in it must check 0 errors, 0 warnings — **including `%%section` layout on
every entity**.

**§3.7 is the Application Dictionary, and it is the chapter to keep exact.** The
three layers (storage, screen, navigation), the reference-type derivation, the
four conditions for a Table Direct lookup and the person-role names, display
values, List bindings, the help contract, and the form layout. Change what the
generator derives and change §3.7 with it.

**§7.1 is the reporting application.** `generatorContract.reportingApplication` in
`common/language/appwithai-language.json` and §7.1 state what `buildReportingPack`
derives, the three surfaces that serve it, and the two sign-ins. Edit
`reporting/pack.ts` and check both. The JSON is inlined in five bundles, so a
change to it is a rebuild of all of them.

## `%%section` — the form layout, compiled in both stacks

Every entity's form is headed sections of two-column rows, declared in the model:

```
%%section entity: Order; name: Delivery; help: Where the goods go.; rows: shipping_address | carrier, tracking_number
```

`common/language/sections.ts` is the **one reading** of the directive — the checker
(`checkSectionDirectives`, EML170–EML177), the fixer (EML172/174/175, each a
rewrite of one line's `rows:`) and the generator (`parsers/section.parser.ts`,
`attachFormSections`, `formLayoutFor`) all call it, and the browser bundles carry
it. Three of the codes (EML170, EML172, EML177) are in `DICTIONARY_COMPLETENESS`.

| Stack | Where the layout lands |
|---|---|
| Both | `DictionaryGenerator` → one `sys_field_group` per section (`_tabRef`, `columns: 2`) and each field's `_groupRef`, `seq_no`, `is_same_line`, `column_span` (no X/Y position — Sequence, Same Line and Column Span are the whole layout) |
| NestJS | `withFormLayout` in `nestjs-backend.generator.ts` puts `formGroups` and `attribute.layout` in the seed context; `sys-dictionary.ts.hbs` inserts the groups (after Highlights) instead of the generic four; `bus.service` serves `col_span`; `dynamic-form.tsx` spans with literal classes (`COL_SPAN`) because Tailwind never generates an interpolated one |
| Browser | `model-bundle.ts` → `fieldGroups` and per-field placement in `model.json`; `migrate.js` writes them; `schema.sys.sql` gained the columns (and `ADD COLUMN IF NOT EXISTS` for an older database); `entity-form.js` draws `.group__fields--2` and `.field--wide`, collapsed sections as `<details>` |

An entity with **no** sections is generated exactly as before — no groups, the
flat list in declared order — so a model written before the directive still
behaves the same. Columns a sectioned entity leaves unplaced go to a trailing
collapsed `Other` section, never off the form. Held by
`packages/generator/src/parsers/__tests__/form-sections.test.ts`.

## What a diagnostic hands back — the line, its text, and the steps

`common/language/browser/checker.entry.ts` and `fixer.entry.ts` are what a language
model actually reads a check through. Every diagnostic that can be placed now
carries `lineText` beside `line` — the source line verbatim — and `formatReport`
renders it:

```
error:18 [EML144] %%field "Order.status" references undeclared enum "MissingEnum".
  18 │ %%field Order.status enum: MissingEnum
     └ fix: Add  %%enum MissingEnum: value1, value2  before the erDiagram block.
```

A line number on its own makes the reader count lines. The reader is usually a
model holding the document in a context window rather than open in an editor: it
miscounts, edits a line that was never at fault, and reports a fix that was never
applied. The text removes the counting.

Three things here are load-bearing, and `bun run test:language-tools` holds all
three:

- **`checkAndFix` resolves `lineText` against `FixReport.source`, never against
  its input.** A repair that inserts `%%meta name:` moves every line below it
  down by one, so the remaining diagnostics index the *repaired* document.
  Resolving them against the caller's copy reads one line too high, all the way
  down, silently — on the probe in that test it reports `    }`, a closing brace,
  as the line carrying an unknown type.
- **The verdict is still the last line.** `formatReport` puts the steps between
  the diagnostics and the verdict, not after it. Whoever reads a report reads its
  final line, and a run ending in a note gets read as having failed on that note
  — the bug that moving the verdict to the bottom already fixed once.
- **A diagnostic with no line says so** rather than rendering an empty gutter.
  `EML001` is about the document, not a line in it, and a blank excerpt reads
  like a lookup that failed.

`formatNextSteps` derives the closing steps from the run itself — which codes
repair themselves and so must not be hand-edited, which line to start at, that
the whole file is re-checked from zero each round. Stated in the abstract, those
are already in every specification and are routinely not followed; stated with
this run's counts and this run's first line, they are instructions.

**Editing either entry stales two artifacts, not one**: `build:language-tools`
(`website/html/checker.js`, `website/html/fixer.js`) and `build:viewers`
(`website/viewers/eml-model.js`, which bundles the same checker entry). Rebuild
both, and re-vendor all three to the website.

**`formatIssue` is unchanged and still one line.** The block form is
`formatIssueDetail`; the viewers re-export `formatIssue` and callers that want a
log line still get one.

### The dictionary warnings are not advisory, and the report used to say they were

`DICTIONARY_COMPLETENESS` in `checker.entry.ts` names fifteen codes — `EML645`-`EML648` (help too slight to work from), `EML119`,
`EML146`, `EML151`, `EML152`, `EML153`, `EML154`, the form-layout trio
`EML170`, `EML172`, `EML177`, and the icon pair `EML169`, `EML179` — and both `formatNextSteps`
and `formatReport`'s verdict single them out.

They had to, because the report contradicted the protocol it serves. The closing
step read *"clearing the N warnings is optional"* and the verdict *"notes and
warnings are advisory"*, for every warning alike. But §10 of the authoring
protocol requires a complete Application Dictionary — help on every entity and
every column, the `FK` modifier on every reference, an enum binding on every
closed vocabulary, a `name:` on every category — and `audit-model.mjs` **fails**
a model missing any of it, which §10 item 23 of `llms.txt` makes part of delivering. So a model
could clear the checker, read in the checker's own last words that the rest was
optional, and fail the audit the same protocol required it to pass.

The reader is usually a language model and the report is the last thing it
reads, so a blanket "optional" is the sentence it acts on. Both lines now say
which warnings are gaps, and that **every** warning is cleared before a model is
delivered; only notes are called advisory.

**Keep the two in step.** They read the same set, and the verdict is the line
§8.2 tells a reader to read — softening one while tightening the other puts the
contradiction back one line down, which is exactly how it arose.

### Changing an existing model: the upload is the base, and the tools compare with it

An enhancement only adds. `common/language/preservation.ts` reads two documents as facts (a
column with its type, one enum value, one role on one operation, one clause of a rule, step or
report) and reports what the second lost; `enhance.ts` joins it to the checker and the fixer.
Without a baseline nothing changes: no report mentions it.

| Code | Meaning |
|---|---|
| `EML700` | The base is empty or shares nothing with the model |
| `EML701` / `EML702` / `EML703` | Missing / changed / newly restricted by an addition |
| `EML704` (info) | A change that repairs a fault the checker reported on the base |

`EML703` covers a flow drawn over an entity that had none: every role that could edit the record must be
on each move's `%%rbac` line (`shutOut`). 349 moves of the published models had left somebody out. A sentence
added to a help text is not a change.

- **Where:** `check(source, { baseline })`, `checkAndFix(source, { baseline, restore })`, `--baseline`
  on both CLIs and both published runners, `--restore ["<item>"]` on the fixer and `check-model.mjs`,
  the Model Assistant, and chapter 11.
- **Warnings kept out of `counts`**, so a removal the user asked for blocks neither the loop nor the
  audit; `checker.ts --strict` exits 1. The protocol makes a model answer every one (§1.3.3).
- **Restoring is opt-in**: done by itself it would undo a removal that was asked for.
- **`MAX_FIX_CYCLES` (20) is stated in `enhance.ts`** and `test:llmtext` holds the documents to it.
- **A new directive needs no work here to be covered** (its whole line is compared), but teach
  `preservation.ts` its clauses so that adding to one is not reported as a change. Held by
  `generators/__tests__/model-preservation.test.ts`, which deletes the lines of two models in turn.

## The manual documents the screen, not only the storage

`manual/index.ts` reported an entity's *columns* and stopped. The layer between
a column and a screen — `sys_window`, `sys_tab`, `sys_field`, which is what the
running application reads on every render — was in the dictionary, in the
database, and in no document the reader was handed. Each entity section now
carries a **Where it appears** block: the window, the tab, and every field with
its form and grid placement and the order the screen draws them in.

Two things make it correct rather than merely present:

- **It calls `DictionaryGenerator.generateDictionaryContext`**, the same
  derivation `model-bundle.ts` and the NestJS dictionary generator call. Working
  the layout out again from the entity list would be a second answer to one
  question, and the first time the derivation changed the manual would describe
  a layout no application has.
- **It applies `GRID_NOISE`**, now exported from `model-bundle.ts` rather than
  private to it. The derivation marks every column grid-visible and each
  consumer narrows it — the browser stack through `isNoise`, the NestJS seed
  through its own literal copy (a template cannot import). A manual reading the
  derivation raw reports a list carrying `id`, `version` and the four audit
  columns that no application shows: accurate about the dictionary and wrong
  about the screen, which is the worse failure because it reads as
  authoritative. `manual/__tests__/screen-layout.test.ts` holds both, and was
  verified non-vacuous by removing the filter and watching it fail.

### Two manuals, one page, and a PDF of either

The manual written at generation (`manual.html`) and the one the running application writes on request
(`GET /api/bus/manual`, the dashboard's **Open the manual**) are the same document. `manual/page.ts` is its one page:
words, layout, styles and the few lines of script that search the contents. Two things only gather its data.

| Piece | Where |
|---|---|
| The page, from plain data | `generator/src/manual/page.ts`, **byte copy** `templates/common/manual-page.ts` (edit the first, then `cp`). It imports nothing, because the browser bundle and the backend both carry it |
| Data from the model | `manual/index.ts` |
| Data from the running dictionary, for the reader's roles | `backend/src/modules/bus/manual.service.ts.hbs`: only what `CapabilityService` lets the caller read, in labels, never a table or column name |
| The PDF | `templates/common/manual-pdf.ts` with `takumi-pdf` (MIT, React and HTML, a Rust engine: the 95-page CRM manual takes under a second) and `manual-fonts.ts`. The page's `@media print` is its layout |
| The written manual is public, on purpose | `/manual.html` stays in `frontend/public/` and asks for no sign-in; the sign-in page links to it, and `GET /api/sys/manual.pdf` (`modules/sys/written-manual.ts`) is that same file as a PDF, made once |
| Served | `GET /api/bus/manual.pdf`; **Download as PDF** on the page and on the dashboard. A phone is refused both |
| On the website and in a tab | `website/assets/vendor/manual-pdf/`, committed, loaded when the button is pressed. `manualPdfUrl` tells the manual where it is; a manual with no such address prints itself instead |

- **`bun run vendor:manual-pdf`** writes the fonts and the website's module; each script has `--check`, which CI runs. Do it after
  changing `manual-pdf.ts`, a font or the version of `takumi-pdf`, which is pinned in two manifests.
- **Each business area has one of eight colours** (`.h0` to `.h7` in the page), used for its records, processes and reports in
  the contents, on the page and in the PDF. The test holds each to 4.5:1 for its words, light and dark.
- **`generatedAt` stays a whole ISO instant in the file.** CI blanks those to compare two generations.
- **takumi reads a subset of CSS.** A property it lacks is ignored with a line on the console; look at the PDF after changing
  the print styles.

Held by `manual/__tests__/manual-page.test.ts`, generated suite `37-manual` (each role is told about exactly what it may read) and
a browser case in the generated `ui/application.test.ts`.

## The chat assistant's skills — `manual/skills.ts`

Generation writes `assistant-skills/` at the project root beside `manual.html`: one
`<table>.md` per entity and an `index.md`, for the orchestrator's chat assistant
(`assistant/`, which mounts the folder and hands a skill out through its `read_skill`
tool). Each says how a record is named (the display-value columns from
`identifierColumnNames` — search by those), the form as the Application Dictionary lays
it out, related records, the lifecycle buttons with the roles that may press them, the
rules that can refuse a change, who may read it, and the reports and charts about it
from the reporting pack.

- **Same derivations as the manual** (`manualDictionary`, `deriveAccess`, compiled
  workflows and `%%rbac` grants, `buildReportingPack`), exported from `manual/index.ts`
  rather than restated, so the two cannot disagree.
- **Never an address, a credential or record data.** The assistant's model names an
  object and an id; the assistant resolves paths. `skills.test.ts` holds this.
- **A reference column not named after its parent** (`owner_id` → `User`) is paired
  with the one parent no other column claims; still ambiguous, it says so rather than
  naming an entity that does not exist (the manual's `referenceTarget` alone does).
- The browser (`--standalone`) stack writes none: it has no assistant.

## The published host is written in full — `https://www.appwithai.org`

Every mention of the host in `website/llmtext/llms.txt`
is the absolute URL — scheme and `www.` included — and each document carries a
rule saying so. **`www` is canonical and the apex serves the same files**; both
carry a certificate. That was not true for part of this project's life: `www`
was a DNS record onto the apex, so Pages served it a certificate naming only the
apex and every client refused with ERR_CERT_COMMON_NAME_INVALID. It is a CNAME
onto `businessappwithai.github.io` now, verified in a browser, which is what
makes the canonical form safe to publish. A model following the specification reported a failed validator fetch
as `[appwithai.org](https://appwithai.org)` — a Markdown link whose text
is a bare host, which is what anything parsing that output then tries to resolve.
These copies taught it: they used the apex `https://appwithai.org` for most URLs
while the published ones used `www`, and both named the host without a scheme in
prose.

`bun run test:llmtext` holds it now. The check strips the canonical form before
scanning rather than filtering lines containing it — a line can hold a good URL
*and* a bare host, which is the case that survived the first sweep — and it
asserts the rule's three counter-examples are still present, since a checker that
"corrects" them leaves a rule that teaches nothing.

## EML Language

EML is a Mermaid-based language for ERD + business rules + workflows in one `.eml.mmd` file. `common/language/appwithai-language.json` is the **single source of truth** — for this repository.

**This repository has one copy of the language, and every product in it reads that copy.** The
reporting platform (`reporting/`) carries none of its own: its knowledge-graph import reads
`website/llmtext/`, and the `eml` CLI's `--stack enterprise-reporting` (run from the root) writes
code for it. The orchestrator vendored here, `common/app_and_report`, reads it through
`tsconfig.language.json` (`../../language`). A language change made in `common/language/` holds
for all three; there is nothing to bring level inside this repository.

One copy exists outside it, and it has drifted:

| Repository | File | Differs from the orchestrator's copy |
|---|---|---|
| `app-and-report-with-ai-tanstack` | `common/language/appwithai-language.json` | — it is the one the others are compared against |
| **this one** | `common/language/appwithai-language.json` | 90 lines, normalized |

**Both declare `"version": "1.2.0"`, so the version string cannot tell you
which copy you are holding**, and nothing in either repository checks one against
the other — the byte-identical check CI does run is over the duplicated example
models (`common/language/examples/` against `website/html/models/`), which is a different pair
entirely.

This copy governs this repository: it is what the generator, the checker and CI
here read, and it is the file to edit when changing what *this* repository does.
The orchestrator treats its own copy as canonical when the products disagree
about the language itself, so a change meant to be shared has to be made there
as well — it will not propagate.

```bash
bun common/language/checker.ts common/language/examples/crm.eml.mmd   # validates, writes .error file
bun common/language/fixer.ts   common/language/examples/crm.eml.mmd.error
```

The checker always writes the `.error` file — revert it unless the verdict changed.

**The twenty-three directives** (`%%` comments Mermaid ignores):
- structure: `%%meta`, `%%translate`, `%%entity`, `%%field`, `%%enum`, `%%index`, `%%category`, `%%section`
- application dictionary: `%%tab`, `%%role`, `%%config`
- behaviour: `%%rule`, `%%jdm-graph`, `%%workflow`, `%%step`, `%%loop`, `%%trigger`, `%%action`, `%%hook`
- access: `%%rbac`
- automation condition: `%%guard`
- reporting: `%%report`, `%%dashboard`

`%%guard` is the one that moved. It used to mean a role restriction; that sense
is `%%rbac` now, and `%%guard` means only an automation's condition
(`%%guard <field> <op> <json>`). A reader meeting the old RBAC shape under this
keyword skips it rather than reading `role:admin` as a condition on a field
called `role`.

Each directive's `status` in `appwithai-language.json` says whether it is
`compiled` (something reads it and emits code) or only `validated` (the checker
knows it; nothing generates from it yet) — check that before assuming a
directive has an effect. Every one is `compiled` today; what is not is a
`%%trigger message:` source and the labels of a drawn `%%rule` flowchart.

### Everything an administrator can set has an EML spelling — `docs/plans/enhance16122026.md`

| Directive | One reading | Lands on | Checker |
|---|---|---|---|
| `%%field <E>.<c> default: \| min: \| max: \| length: \| updatable: \| obscure: \| encrypted: \| lines: \| width: \| grid: \| sort: \| heading: \| labelless: \| active:` | `common/language/field-properties.ts` | `sys_column` / `sys_field` (seed: `sys-dictionary.ts.hbs`'s `columnProperties`/`fieldProperties`); `bus.service` enforces `min`/`max` | `EML600`–`EML607` |
| `%%tab <E> order: \| where: \| readOnly: \| insert:` | `common/language/dictionary-directives.ts` | `sys_tab`; `bus.service` `assertTabAllows` answers 403 | `EML620`–`EML625` |
| `%%entity <E> mobile: true` | same | `sys_window.is_mobile`; `CapabilityService` refuses a phone with it off | `EML166`, `EML167` |
| `%%enum E: value=Label` | same | `sys_ref_list.name` | `EML640` |
| `%%role <role> help: \| master:` | same | `sys_role` via `rbac/roles.ts` | `EML641`–`EML643` |
| `%%config CHAT_ENABLED \| CHAT_ONLY_MODE \| AUDIT_READS` | same | `sys_system` (`system-config.ts.hbs`); `AuditService.auditReads()` reads it live | `EML660`–`EML662` |
| `%%trigger cron: \| webhook:` | `common/language/cron.ts`, `generator/src/triggers` | `backend/src/modules/triggers` — the scheduler (a firing claimed once in `sys_trigger_runs`, migration 028) and signed `POST /api/hooks/:name` | `EML680`–`EML682` |

Things to keep true:

- **A key is offered only if the runtime reads it.** `%%config` lists only what is read from
  `sys_system` while the application runs; the rate limit and log level are read from the
  environment at start, so a row for them would change nothing.
- **Three byte copies, held by tests:** `cron.ts` → `templates/common/cron.ts`
  (`model-triggers.test.ts`), `field-properties.ts` →
  `templates/tanstack-start-nestjs/backend/src/common/field-properties.ts`
  (`dictionary-round-trip.test.ts`). Edit the language's copy, then `cp`.
- **The model sync changes one section at a time.** `model-sync/section-merge.ts` decides, row by
  row: a rule still stamped `updated_by = 'seed'` and every `source = 'model'` workflow are left as
  the model wrote them; a rule an administrator saved rewrites its own section in place (the
  author's flowchart kept, its `%%action` lines rewritten by `rule-writeback.ts` — a byte copy of
  `generator/src/rules/writeback.ts` — or one `%%jdm-graph` line when the table is not that shape);
  a rule or designer workflow built in the app is appended with its own header leading; a
  deactivated or deleted one is removed exactly (a delete passes its name, because the database no
  longer says); a designer status flow takes the place of the model's state section, and the
  model's drawing comes back from `model/model.eml.mmd` (the baseline) when it is withdrawn.
  `%%report`, `%%dashboard`, `%%section`, hook workflows and every other line stay byte for byte —
  after two runs of drug-discovery's 70 suites `definition/` is identical to `model/`. An edited
  generated validation rule is written as `%%rule <table>_validation`, and the seed then does not
  seed the generated copy beside it. Dictionary changes take their own path (`syncDictionary`,
  `dictionary-block.ts`). Syncs run one at a time and write atomically. Held by
  `generators/__tests__/model-sync-sections.test.ts`.
- **A webhook with no secret accepts nothing** (503 `WEBHOOK_NOT_CONFIGURED`); the signature is
  over the raw body (`rawBody: true` in `main.ts`). `TRIGGERS_ENABLED=false` stops the schedules.
- **A doc comment cannot hold `*/`**: a generated handler stub writes a schedule like `*/15` as
  `*\/15`.

### `%%report` has two compilers, and they do not replace each other

`packages/generator/src/reports/index.ts` compiles it **here**, into the
application the generator writes:

| Stack | Where it lands | Where it is read |
|---|---|---|
| NestJS | `sys_report`, seeded by `seeds/08_reports.ts`, table from migration `018` | `GET /sys/reports`, `…/:name/run` → **Admin → Analysis** |
| Browser (`--standalone`) | `model.json`'s `reports` | `/api/reports` → the **Reports** card on the dashboard |

Separately, `app-and-report-with-ai-tanstack`'s `reporting-pack.ts` turns the
same directive into a saved query, a report definition and a chart for the
Enterprise Reporting platform. **That platform is composed beside a *deployed*
application by docker-compose and by the downloadable zip's own compose file,
and previewed in the browser application's reporting shell** — but none of
those is the application itself, which is why this repository compiles the
directive too rather than leaving a model's reports answered only by a second
product.

Three things to keep true when touching it:

- **A report may only read**, refused three times: the checker at authoring time
  (`EML293`), the compiler before the SQL can reach a seed file or `model.json`,
  and each runtime before it executes. `sys_report` is an ordinary table and
  `model.json` an ordinary file; neither reader trusts what it is handed. A
  trailing semicolon is fine, a second statement behind it is not.
  `hasStatementBreak` (`reports/statement-break.ts`) decides that for all of them: byte copies in the
  checker (`common/language/`) and the backend template's `src/common/`, a JS twin in `templates/wasm/server/lib/`, held by
  `reports/__tests__/statement-break.test.ts`. It reads comments too, because a quote inside one used
  to hide the statement after it, and the NestJS application ran it.
- **Do not add `::text` to a join.** A foreign key is `UUID` in both stacks —
  see below. A cast that used to be needed is now the thing that breaks it.
- The checker still owns the shape: `EML290`-`EML296` — a query that exists and
  is named, a unique name, `SELECT`/`WITH` rather than a write, both axes when a
  chart is asked for, an `entity:` the model declares, a known chart type.

### `%%dashboard` and the per-role reporting minimums

Reporting is mandatory and covers the whole domain. `%%dashboard <name> title: <T>
role: <role> reports: <a>, <b>, … [help: <why>]` groups a role's own `%%report`
directives into a named dashboard, and **every declared `%%rbac` role needs at least
50 charted `%%report` directives it can run (one is a report and a chart) and at
least 10 dashboards of at least 3 reports each**. The same numbers are stated in
`website/llmtext/eml-reporting.txt` §7.2, rule M12 of the controller, and the
language definition; change all of them or none.

| Reader | Where |
|---|---|
| Language side — parser, model, shape (`EML297`), minimums (`EML298` reports, `EML299` dashboards) | `common/language/cli/src/{parser,model}.ts`, `common/language/checker.ts` (`REPORTS_PER_ROLE`, `DASHBOARDS_PER_ROLE`, `DASHBOARD_MIN_REPORTS`) |
| Generator side — `compileDashboards`, then one `DashboardSpec` per directive | `packages/generator/src/reports/index.ts`, `pipeline/parse-model.ts`, `reporting/pack.ts` (`deriveAuthoredDashboards`) |

- **"A role can run a report" is a table question.** `canRun` in the checker reads the
  `bus_` tables in the report's SQL and asks `%%rbac`'s `read` (or `*`/`all`/`any`)
  lines whether the role admits each; an entity with no read line is open to all, a
  role called `administrator` reads everything (and, inheriting every other role's
  reports and dashboards, owes no minimum of its own), and a table no entity declares is
  not narrowed. This mirrors `deriveAccess` in `rbac/roles.ts` and `tableNameFor` in
  `naming/tables.ts` — they are separate implementations because `language/` cannot
  import the generator, so keep the three in step.
- **`EML298`/`EML299` are gaps, not advice.** They are in `REPORTING_COVERAGE` in
  `checker.entry.ts`, beside — not inside — `DICTIONARY_COMPLETENESS`, so the checker's
  closing words name them as reporting gaps rather than dictionary ones, and
  `audit-model.mjs` fails while they stand.
- **A dashboard's `role` is metadata, not access control.** The pack carries it, but the
  reporting platform's `dashboard:view` permission is per role, not per dashboard, so
  every role that may view dashboards sees every dashboard. A tile whose report reads a
  table the viewer may not read answers 403, which is why §7.2.4 tells authors to list
  only reports the dashboard's own role can run.
- **Every published model meets the minimums** (the twelve in the website's list, and the
  orchestrator's ten). Most of their reports are *derived* from each model's structure
  (lifecycles, enumerated columns, dates, flags, measures, parents, optional fields) rather than
  written as business questions; each model's header says which is which. A few narrow roles had
  their `%%rbac … .read` lists widened to reach 50, each flagged in the PR that did it. None of the
  checks is satisfied by editing a number: expanding a model still means writing the questions.
- **A dashboard or a report title is used once.** The platform upserts a query, report, chart and
  dashboard by *title*, so two sharing one collapse into one row and `buildReportingPack` refuses the
  pack. The checker holds the title as well as the name: `EML297` for dashboards, `EML292` for reports
  (trimmed, case-insensitive). `reporting/__tests__/published-models.test.ts` builds the pack for each
  published model, which is what caught the dance-studio pair before the checker did.
- **SonarCloud's duplication gate needs the bundles excluded in the project's own settings.** The five
  committed bundles inline the same checker, so any change that touches it shows 30%+ new-code
  duplication against a 3% limit. `sonar-project.properties` in this repository is *not* read by the
  PR analysis (it was tried; the number did not move). Set Duplication Exclusions under
  Administration → Analysis Scope in the SonarCloud project, in each of the three repositories that
  vendor these files, as wildcard patterns (plain paths did not take effect):
  `**/website/html/checker.js, **/website/html/fixer.js, **/website/html/assets/appwithai-wasm.js,
  **/website/html/assets/appwithai-fullstack.js, **/website/viewers/eml-model.js, **/*.generated.ts`.

### The browser schema types a foreign key the way the NestJS one does

`sqlType` in `generators/wasm/model-bundle.ts` had no `isForeignKey` case, so
every FK column was `VARCHAR(255)` while every `id` was `UUID` — on the stated
but untrue grounds that the NestJS stack did the same
(`bus-tables.migration.ts.hbs` emits `UUID`). Two things followed silently:
**every foreign-key constraint was skipped** (the emitter only writes one when
the types match, so the browser application had no referential integrity at
all — 0 constraints on a 28-relationship model), and any join of
`parent.id = child.parent_id` failed with `operator does not exist: uuid =
character varying`. Nothing in the runtime joined two tables until `%%report`
did, which is how it surfaced. Held by
`generators/wasm/__tests__/foreign-key-columns.test.ts`.

**When changing language semantics:** edit `appwithai-language.json` first, then spec docs, grammar, parser, composer, rag. If adding a diagnostic, add its code to `AUTO_FIXABLE_CODES` in `checker.ts`, the fixer's dispatch table, and `diagnostics.autoFixable` in the JSON — all three.

**Example models live once** — `common/language/examples/*.eml.mmd`. `website/html/models/` (the published `/guide/models/`) and the orchestrator's `common/app_and_report/common/html/models/` carry copies the pages load, but those copies are written by `bun run sync:common` and git-ignored, never committed.

---

## Testing

### Unit tests
Effective config: `packages/web/vitest.config.ts`. Its `include` reaches into
`../core`, `../generator` and `../ai` — and **nowhere else**. `common/language/**` has
no unit tests and is not covered by `bun run test`; what holds it is
`bun run type-check:language`, `bun run test:language-tools` (the published
`checker.js`/`fixer.js` still agree with the CLI) and `bun run test:llmtext`.

Regression tests for generator behaviour live beside the code they cover, as
`src/**/__tests__/*.{test,spec}.ts`, and each is named for the thing that broke:
`rules/__tests__/action-vocabulary`, `hooks/__tests__/compile-hooks`,
`workflows/__tests__/compile-sagas`, `templates/__tests__/api-route-exports`,
`templates/__tests__/seed-enum-values`, `reports/__tests__/compile-reports`,
`generators/wasm/__tests__/foreign-key-columns`.

`tests/test-data/dance-studio-workflows.eml.mmd` is the fixture that carries all
25 behaviour constructs in one model — reach for it when changing a parser,
compiler or the checker, because it is the only document that exercises the
whole behaviour surface at once.

### The modelling tool's E2E suite
`bunx --bun playwright test` (or `bun run test:e2e:server` — same thing now). Playwright
starts the server itself and stops it; there is no script to run first and no
port to line up. One value, `E2E_PORT`, feeds both the base URL and the server.

CI runs it as **Drive the modelling tool**, against a pgvector service, after
`bun run seed:admin` creates the schema and the bootstrap administrator the
suite signs in as.

| File | What it holds the app to |
|---|---|
| `01-auth` | Sign-in, sessions, sign-out, registration-needs-approval. Asserts the same answer for a wrong password and an unknown address — a different one is an account-enumeration oracle |
| `02-project-authorization` | Enumerates the project-scoped routes and drives each as nobody, a signed-in stranger, and the owner. **Found three endpoints serving unauthenticated callers on its first run**, and two more when `/workflows` was added to the list |
| `02b-unauthenticated-surface` | Every route file, its verbs read off the source, driven with no session. Keeps no list — which is the only version of this check that stays true |
| `03-projects` | The container: create, list, read, rename, delete; the fields a client may not set; search that does not reach another owner's projects |
| `04-model-and-versions` | Validate a document, save it, keep every save as a version, restore one, download it back. Also asserts the fixtures themselves pass `common/language/checker` |
| `05-automations` | The builder's own serialiser over HTTP: stored byte for byte, parsed back to the same automation, accepted by the checker |
| `06-rules-and-workflow-runs` | The decision-table store and the run log — including that neither answers a caller with no session |
| `07-sharing` | Read-only, read-write, upgraded and revoked shares. Every case is a pair: what the permission allows, and what it does not |
| `08-generation` | The wizard's generate step, asserted on what landed on disk rather than on what the stream said |
| `09-rate-limiting` | Runs last, deliberately: the limiter is a fixed window per IP, and exhausting it mid-suite left every later spec failing with an unrelated 429 |

Three things to know before adding to it:
- **Nothing runs as the administrator except the approval of new accounts.** The
  project routes refuse a caller whose role is `admin` outright ("Admins cannot
  modify projects"), so a spec that drove them as the bootstrap account would be
  asserting against 403s of its own making. `createUserSession` in `helpers.ts`
  registers, approves and signs in an ordinary account with its own cookie jar.
- **Every test shares one IP**, so the suite runs the server with
  `AUTH_LOGIN_MAX_PER_MINUTE` / `AUTH_REGISTER_MAX_PER_MINUTE` raised. Both
  default to their production values (10 and 3) everywhere else.
- **`02`'s route list is the weak part of the design.** A project-scoped route
  absent from `PROJECT_ROUTES` is not tested at all, which is exactly how
  `/api/projects/:id/workflows` came to serve both verbs to anybody. Add to it
  when you add a route. `02b` needs no such maintenance, but it only asks
  whether a route refuses an anonymous caller — `02` is still what says the
  refusal is the *right* one.

### Template testing
**Type-checking this repo says nothing about whether a generated app compiles** — templates are `.hbs` until rendered. Changing a template means generating an app and building it, not just `bun run type-check`.

### The generated app's own suite
Every generated application carries `tests/`, written from the same model, on `bun test` only. **`./start.sh --test`**
starts every product (the front end as a production build), runs all of it and stops it again; `--test-fast` leaves out the
volume test, `--docker --test` does it in containers, and `appwithai generate … --run-tests` calls it. A product that does not
start fails the run. `--no-tests` is ignored. Design: `docs/plans/generated-e2e-tests.md`.

- **One file per entity**: `03-crud`, `05-rules`, `35-status-flow`, `36-workflows`; then `24-field-logic`, `25-triggers`,
  `01b-applications` (every front door), and `ui/`, a real browser through `Bun.WebView` (`ui/page.ts`; no Playwright).
- **`harness/coverage.ts` lists one id per thing the model declares**, from `generators/tests/coverage-plan.ts`. A suite says
  `proved(id)` after its assertion or `notTested(id, reason)` from a fixed list; `99-coverage` fails for an id with neither.
  **No reason does for a rule, workflow, hook, status move or trigger**: test it, or mend the model that makes it impossible. A
  case that cannot run says so: never `if (…) return;`.
- **One reading of which entity a foreign key names**: `common/language/foreign-keys.ts`, for the checker, both stacks, the
  manual and the tests.
- The browser (WASM) edition has no Bun: the overlay swaps `harness/testing.ts` for a `node:test` one, so the harness holds only
  TypeScript Node can strip.

Suites are ordered by filename prefix: health, auth, dictionary (`02`, `02b` layout, `02c` references), CRUD per entity (`03`), bulk seed (`04`), rules per entity (`05`), workflows (`06`–`09`), benchmark and budgets (`10`, `11`).

`harness/model.ts` carries the model's own `%%enum` values and state-machine edges into the suites. Assert against **that**, not against the dictionary the same generator wrote — otherwise a suite only proves the application is self-consistent, and passes just as happily when the generator dropped something.

**What a per-entity suite asserts, and what it deliberately does not.** The CRUD
file drives behaviour rather than status codes: the sort is checked for
monotonicity on a *numeric* column (text ordering belongs to the database's
collation, and asserting it with a JavaScript comparator tests the comparator),
the filter is checked in both directions, pagination is checked for overlap, and
the replace is built from the record as it stands with one field changed —
because a payload invented by the factory has to satisfy the model's own rules
and state machine to be accepted, and a refusal there is the model working.

**Every flow and every workflow, whole.** `35-status-flows-complete` presses every arrow of every
status flow — by the administrator and by each role `%%rbac` names, with the undrawn moves and the
other roles refused, the log, `<state>_at` and the lock at the end checked — and
`36-model-workflows` runs every saga, every `prevent` and `transform` row and every hook the model
declares, on a record built for it, then holds the tables to what the steps say. What a suite could
not set off **fails `99-coverage`**, which names it. `harness/flows.ts` finds the values (`readyFor`), presses and reads.
Run on the published models they found, all in the templates: a rule whose message has an apostrophe
refused nothing (zen has no escape inside a string, so `zenLiteral` picks the other quote mark);
a flow drawing its own `reopen` got a second one and neither could be pressed; `beforeQuery` and
`afterQuery` never ran; a record a workflow opened stayed a Draft; a second computed column read the
first as it was before the save; a `transform` of a status went past the flow; Retry ran every
workflow of the write again. And models that checked clean while their workflow could never succeed:
`EML514` (any required column), `EML273` (a rule that is only drawn), `EML517` (a create rule waiting
for a later state), `EML518` (a value the column's list does not have), `EML519`
(a reference filled with another entity's id), `EML520` (a rule reading a column the entity lacks). Held in this repository by
`templates/__tests__/model-flows-and-workflows.test.ts`.

Three constraints are worth knowing before adding cases:

| Constraint | Why the obvious test is wrong |
|---|---|
| A record's state column | The factory invents a status like any other value; on an entity with a state machine that is a move the model may never have drawn, and the guard refuses it — correctly |
| The model's own `%%action` rules | A generated payload can trip one (a discount over 40 percent, in `crm`). Marker-value rules in `05-rules` exist so a refusal can only have come from the rule under test |
| Referential integrity | The migration emits a foreign-key constraint for a declared `oneToMany` relationship **and nothing else**, so a column the ERD marks `FK` but draws no line for — a `manager_id` resolved to `bus_user` by naming convention — is a reference the dictionary describes and the schema does not enforce. `constrainedForeignKey()` picks a column where the constraint exists |

**Attaching (`--no-server`) to a backend you started yourself: start it with `THROTTLE_LIMIT=1000000`.**
The API's limiter keeps one bucket per route handler, so every entity's writes share `/bus/:entity`'s,
and a large model's bulk writes exceed the development default of 1000 a minute. The client then
waits out each 60-second window — which on the 88-entity hospital model read exactly like a write
hang (suite 18 timed out at 528s; with the limit raised it passes in 196s). The runner sets it when
it starts the backend, and CI and compose set it; the harness says so on the first 429.

The suites deliberately leave their rows behind, so **a re-run against a populated database is the normal case**. Unique values are salted with a per-run token (`E2E_RUN_TOKEN`, printed by the runner) folded into any caller-supplied salt; replacing it rather than folding into it makes every insert of the second run collide.

### The rule and workflow editors' own E2E suite — `scripts/e2e-rules-workflows/`

Separate from `tests/e2e/`, and only for these editors. Scenarios are JSON
(`scenarios/business-rules.json`, `scenarios/workflows.json`), so a new rule or
workflow is tested by adding an object, not code; controls are found by their
on-screen labels (`lib/logic-page.ts`), never by position.

```bash
bun run test:e2e:rules-workflows                  # the modelling tool, specs 01–05
bun run test:e2e:rules-workflows -- --generated   # also generate, boot and drive the app (06)
```

`--generated` needs `DATABASE_URL`, creates `<db>_rules_workflows_e2e` beside it,
and starts the generated backend and front end on 4701/4700. Two things it has
to keep doing:

- **It runs the generated app without the tool's environment** (`appEnv()` in
  `run.ts`). From a shell that had sourced this repository's `.env`, the app
  inherited `VITE_API_URL=…:3000` — Vite prefers a process variable to the app's
  own `.env` — so every dictionary call reached the modelling tool and the rule
  editor offered no entities, with nothing on screen saying why.
- **Spec 06 waits for data the page loads after it renders** (the entity list,
  the dictionary labels) instead of reading it once. A freshly started app
  answers seconds later than a warm one.

### WASM E2E
`tests/e2e/wasm/` has its own Playwright config (serves `html/` not the modelling
tool). It needs two things placed beside the page first, both generated rather
than committed: `bun run vendor:pglite` and `bun run build:stack-templates`.

---

## Key Files

| File | Purpose |
|------|---------|
| `packages/ai/src/config.ts` | ⭐ Central AI model + embedding config |
| `packages/core/src/logging/log-spec.json` | ⭐ The log specification, stated once |
| `packages/core/src/logging/logger.ts` | Pino, configured entirely from the spec |
| `packages/generator/src/pipeline/logger-port.ts` | ⭐ Why the pipeline never imports a logger |
| `packages/generator/src/logging/generated-spec.ts` | ⭐ The generated app's spec, derived not duplicated |
| `.../backend/src/common/logging/logger.service.ts.hbs` | ⭐ The generated app's logger + HTTP hook |
| `packages/core/src/config/db.config.ts` | ⭐ Sole DB connection site |
| `packages/core/src/hooks/hook-executor.ts` | `globalHookExecutor` |
| `packages/core/src/rules/rules-engine.service.ts` | GoRules evaluation |
| `packages/core/src/types/bus-entity.types.ts` | `identifierColumnNames` — display value rule |
| `packages/generator/src/pipeline/generate-application.ts` | ⭐ The one generation path |
| `packages/generator/src/pipeline/parse-model.ts` | ⭐ Model → parsed model; pure (no node:fs) |
| `packages/generator/src/rbac/roles.ts` | ⭐ `%%rbac` → roles + per-entity visibility; read by both stacks |
| `packages/generator/src/rules/index.ts` | ⭐ `%%action` → decision-table rows, in the *runtime's* vocabulary |
| `packages/generator/src/reports/index.ts` | ⭐ `%%report` → `sys_report` (NestJS) and `model.json` (browser); read-only, refused at compile time |
| `packages/generator/src/hooks/index.ts` | `%%hook` → lifecycle handler modules (anchored at `^%%`) |
| `packages/generator/src/workflows/steps.ts` | `%%step` / `%%loop` → executable saga steps |
| `packages/generator/src/templates/loader.ts` | Handlebars helpers, incl. the enum-aware `seedValue` |
| `packages/generator/src/manual/index.ts` | ⭐ Parsed model → `manual.html`; both stacks write it |
| `packages/generator/src/generators/ports.ts` | Generated-app default ports (4000/4001) |
| `packages/generator/src/generators/wasm/overlay.ts` | ⭐ What the WASM overlay may change — CI asserts footprint |
| `packages/generator/templates/common/design-tokens.json` | ⭐ The palette, stated once |
| `packages/generator/templates/wasm/` | ⭐ Standalone browser runtime — run `build:wasm-runtime` after editing |
| `.../backend/src/modules/auth/guards/entity-access.guard.ts.hbs` | ⭐ Topology first, then role access |
| `.../backend/src/modules/bus/bus.service.ts.hbs` | ⭐ `getEntityMetadata` — column → control |
| `packages/web/src/types/project.ts` | ⭐ Wizard step vocabulary |
| `packages/web/src/lib/automation/model.ts` | ⭐ The automation builder — second reader/writer of EML |
| `packages/web/src/lib/automation/rule-content.ts` | ⭐ What the rules API stores, read as an editable table — shipped to generated apps byte for byte |
| `packages/web/src/lib/workflow/bpmn-model.ts` | Decision-table model and `evaluateExpression` (whole-record checks) — shared with generated apps |
| `packages/web/src/lib/eml/section-problems.ts` | What a rule or process must carry before the model is saved |
| `.../frontend/src/hooks/use-dictionary-windows.ts` | ⭐ The generated app's one reader of windows, tabs and fields |
| `scripts/e2e-rules-workflows/run.ts` | The editors' E2E runner — boots a generated app with a clean environment |
| `.../frontend/src/routes/api/$.ts.hbs` | ⭐ `Route` **and** `APIRoute`, two calls, neither an alias |
| `tests/test-data/dance-studio-workflows.eml.mmd` | The model carrying all 25 behaviour constructs |
| `.github/workflows/ci.yml` | ⭐ The jobs that gate a PR |
| `packages/web/src/lib/project-access.ts` | ⭐ Project authorization |
| `packages/web/src/lib/require-user.ts` | ⭐ The same shape, for routes that are not about one project |
| `packages/web/vite.config.ts` | Vite config, root-.env loading, start-api-routes shim |
| `common/language/appwithai-language.json` | ⭐ EML canonical definition |
| `common/language/composer.ts` | ⭐ The only writer of complete EML documents |
| `website/llmtext/llms.txt` | ⭐ The one protocol document for language models: write a model, or change one |
| `common/language/sections.ts` | ⭐ The one reading of `%%section` — checker, fixer and generator |
| `packages/generator/src/viewers/view-model.ts` | ⭐ One reading of a model for the viewers — composed, never re-derived |
| `website/viewers/` | ⭐ The published model viewers. `eml-model.js` is built; the rest is hand-written |
| `scripts/ci/llmtext-claims.ts` | ⭐ Holds both specs, and their claims about the viewers, to the real code — run by CI |

---

## Common Task Checklists

### Add an API route
1. Create `packages/web/src/routes/api/…` with `createFileRoute` + `server.handlers`
2. Call `requireProjectAccess` if the route touches a project, `requireUser` if
   it does not — an unguarded route is the default, not the exception
3. Lazy-import server-only deps inside the handler
4. If it is project-scoped, add it to `PROJECT_ROUTES` in
   `tests/e2e/02-project-authorization.e2e.spec.ts`; that list is the only thing
   that notices a route nobody guarded

### Add a wizard step
1. Add to `ProjectStep`, `STEP_ORDER`, `STEP_LABELS`, `STEP_ROUTES` in `packages/web/src/types/project.ts`
2. Create `packages/web/src/routes/projects/$id/<step>.tsx`

### Add a generator input
Add once in `GenerationSettings` in `generate-application.ts`. Do NOT add at call sites.

### Change the browser runtime (`--standalone`)
1. Edit `packages/generator/templates/wasm/`
2. `bun run build:wasm-runtime` **from repo root**
3. Generate and test: `bun run wasm generate -i common/language/examples/crm.eml.mmd -o /tmp/x --standalone --force`
4. `bun run test:wasm` before pushing

### Add or change a `%%action` type
1. `packages/generator/src/rules/index.ts` — compile the row, translating to the
   runtime's `RuleAction["type"]` vocabulary (not EML's)
2. Check the generated `rules-engine.service.ts` reads it: `validate()` for a
   refusal, `SIDE_EFFECTING_ACTIONS` for a side effect
3. Assert the compiled row against the runtime's union in
   `src/rules/__tests__/action-vocabulary.test.ts` — never against the
   compiler's own output
4. `common/language/appwithai-language.json` if the EML spelling changes

### Add a directive parser
1. Anchor the pattern at `^%%+<keyword>\b` — never a bare `.includes()`, or
   prose that mentions the directive compiles into a real one
2. Check whether `packages/web/src/lib/automation/model.ts` reads the same
   keyword; four of them have two forms and two consumers
3. Add a case to `checker-accepts-automations.test.ts` if the builder can write it

### Change what `%%rbac` enforces
1. `packages/generator/src/rbac/roles.ts` (roles + visibility)
2. `packages/generator/src/rbac/index.ts` (compiler)
3. `templates/.../backend/src/migrations/011_add_operation_access.ts.hbs` (tables)
4. `templates/common/seeds/operation-access.ts.hbs` (seed)
5. `templates/.../auth/guards/entity-access.guard.ts.hbs` (enforcement)

### Add a migration to the generated backend
1. Write template under `templates/tanstack-start-nestjs/backend/src/migrations/`
2. **Add slug to `scaffold` array** in `generateMigrations` in `nestjs-backend.generator.ts`
3. Verify with `bun run db:setup` (not `bun run migrate`)

### Extend the EML language
1. Edit `common/language/appwithai-language.json` first
2. Update grammar, spec docs, parsers, composer, rag
3. Add diagnostic to all three places if auto-fixable
4. Run `bun run type-check:language`

### Touch a generated `/api` proxy route template
1. Keep both `Route` and `APIRoute`, each its own `createAPIFileRoute(...)` call
   over one shared non-exported `handlers` object — neither may alias the other
2. Regenerate an application and **sign in through a browser**; a 500 on
   `/api/auth/sign-in/email` with a healthy backend is this bug
3. `templates/__tests__/api-route-exports.test.ts` covers the export shape

### Add a log event
1. Declare it in `packages/core/src/logging/log-spec.json` — id, channel, level,
   message, fields. A channel must declare the level of its least severe event
2. Emit it with `getLogger(channel).event(id, fields)`; never a bare level and a
   sentence
3. If the generated application should emit it too, the channel's `surfaces`
   must include `generated` — and the call site is a `.hbs` template
4. `bun run test` — `spec-conformance.test.ts` fails on an undeclared id *and*
   on a declared event nothing emits

### Add a core subpath export
1. Create `packages/core/src/<dir>/index.ts`
2. Add `exports` entry + `bun build` step in `packages/core/package.json`
3. Add alias to root `tsconfig.json` and Vite/Vitest configs

---

## Git Workflow

1. Feature branch from `main`
2. `bun run type-check`, `bun run lint` and `bun run format:check` before pushing
3. If you touched `packages/generator/templates/`, generate an app and build it
4. Target `main` for PRs
