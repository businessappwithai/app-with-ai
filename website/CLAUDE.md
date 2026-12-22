# CLAUDE.md — AI Assistant Guide for businessappwithai.github.io

> **This site now lives in `website/` of `app-with-ai`, not in its own repository.** Four
> things differ from what the rest of this file says, and the rest of this file still
> describes the layout that matters to a visitor:
>
> - **The guide folder is `html/`**, not `guide/`. `plugins/site-pages.mjs` publishes it at
>   `/guide/` (`PUBLISHED_AS`), so every URL is unchanged; the scripts read `html/`.
> - **The llmtext chunks are in `llmtext/`** and are published at the site root
>   (`/llms.txt`, `/eml-syntax.txt`, …), also through `PUBLISHED_AS`. They are the same files
>   the repository's own tests hold to the checker — there is no second copy.
> - **Generated, not committed:** `assets/js/appwithai-wasm.js` and `appwithai-fullstack.js`
>   (copies of the latest build in `html/assets/`) and the example models in `html/models/`
>   (copies of `common/language/examples/`). `bun run sync:common`, from the repository root,
>   writes them; run it before building the site.
> - **`scripts/check-upstream.mjs` is gone.** The site is no longer a copy of anything — the
>   checker, fixer, models and chunks are edited where they live and published from here.
>   `html/checker.js`, `html/fixer.js` and `viewers/eml-model.js` are built by the root's
>   `build:language-tools` and `build:viewers`.
> - **Deployment is `.github/workflows/website-pages.yml` at the repository root.** It runs
>   `bun scripts/sync-common.ts`, builds this folder with Docusaurus, checks the build with
>   `scripts/check-build.mjs`, and deploys `website/build` to GitHub Pages on a push to `main`
>   that touches `website/` — and only then (or by hand, for a change to a shared file the site
>   gets through sync, such as an example model). `static.yml` here is gone.
>   `.github/workflows/tests.yml` in this folder only runs if it is used as a repository root;
>   the root `ci.yml` has a "Check the website" job that runs the same checks.

## Project Overview

This is the **AppWithAI** marketing website — a static site promoting an AI-powered business application generator. The site is built by **Docusaurus** and deployed to GitHub Pages by GitHub Actions — see **Docusaurus** below.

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
- **What a generated application runs on is a separate question.** The browser
  (WASM) application the generator writes is Bun-free by design — its overlay
  swaps bun for node — and that is about the *output*, not the toolchain that
  produced it.

**Here:** Bun 1.5.0 installs Docusaurus (`bun install --frozen-lockfile --ignore-scripts`,
`bun.lock`) and runs the build (`bun run build`); `.bun-version`, `engines` in
`package.json` and `bun-version: 1.5.0` in both workflows pin it. The site's own
checks under `scripts/` stay Node-only with no dependencies. Everything it vendors — `guide/checker.js`,
`guide/fixer.js`, `assets/js/appwithai-*.js`, `viewers/eml-model.js`,
`assets/vendor/stack-templates.json` — is built upstream on Bun 1.5.0. Re-vendor
those files from upstream rather than rebuilding them, and never rebuild one
with any other Bun. The move to 1.5.0 rebuilt every one of them upstream, so it
is a re-vendoring. The site has no linter; were one ever added, it would be
`bun lint`.

## Repository Structure

Every page in the tree (each `.html` outside `guide/source/`) is a Docusaurus route at its
own path; see **Docusaurus** below. Beside them sit the build's own files: `package.json`,
`bun.lock`, `.bun-version`, `docusaurus.config.mjs`, `plugins/site-pages.mjs`,
`src/components/SitePage.jsx` and `scripts/check-build.mjs`.

```
businessappwithai.github.io/
├── .github/
│   └── workflows/
│       └── tests.yml         # Only runs if this folder is a repository root (see the note at the top)
├── assets/
│   ├── css/
│   │   ├── assistant.css     # Scoped styles for assistant.html (`.aia-` prefix)
│   │   ├── style.css         # Main stylesheet (Lunaris Design System)
│   │   ├── guide.css         # Documentation layer for the "Build a CRM" guide
│   │   ├── guide-demo.css    # Scoped styles for the three interactive chapters
│   │   └── dark-theme.css    # Dark Precision — loaded last on every page
│   ├── js/
│   │   ├── main.js               # Main JS (scroll animations, nav, forms)
│   │   ├── guide.js              # Guide chapter nav and screenshot lightbox
│   │   ├── coi.js                # Registers the cross-origin isolation worker (ch. 10)
│   │   ├── run-in-browser.js     # Controller for chapter 09
│   │   ├── run-real-stack.js     # Controller for chapter 10
│   │   ├── validator.js          # Controller for chapter 11
│   │   ├── assistant.js          # Controller for assistant.html — the ONLY file here
│   │   │                         #   that sends a reader's model off this origin
│   │   ├── zip.js                # Dependency-free ZIP writer (the deployable download)
│   │   ├── appwithai-wasm.js     # Vendored: browser generator (parser + compilers)
│   │   └── appwithai-fullstack.js# Vendored: full NestJS/TanStack generator
│   └── vendor/                   # Third-party payloads, served from this origin
│       ├── pglite/               # PostgreSQL 18 compiled to WebAssembly (~18MB)
│       ├── webcontainer/         # @webcontainer/api, unbundled ESM
│       ├── app-fonts/            # The four typefaces the template bundle cannot carry
│       └── stack-templates.json  # 360 stack templates for chapters 09 and 10
├── guide/                    # "Build a CRM" guide (chapters 00–11); every <figure>
│                             # puts its <figcaption> *before* the <img>
│   ├── index.html            # 00 · Overview
│   ├── 01-…08-reference.html # Chapters 01–08
│   ├── run-in-browser.html   # 09 · Run it in your browser
│   ├── run-real-stack.html   # 10 · Run the real stack
│   ├── 11-check-a-model.html # 11 · Check a model
│   ├── checker.js            # Published EML checker (ES module)
│   ├── fixer.js              # Published EML fixer (ES module)
│   ├── check-model.mjs       # Site-authored CLI runner for both of the above
│   ├── audit-model.mjs       # The 22-point checklist audit — the other question:
│   │                         #   not "would the generator refuse this" but
│   │                         #   "is this model finished". Published, not local
│   ├── coi-sw.js             # Service Worker that isolates chapter 10
│   ├── source/               # The validators carried INSIDE pages, base64 + sha256,
│   │                         #   for a fetch layer that reads text/html and refuses
│   │                         #   application/javascript. Generated — see below
│   ├── img/                  # Screenshots used by the chapters
│   ├── models/               # Example EML models the chapters load (crm,
│   │                         # drug-discovery, hospital-management-system,
│   │                         # dance-studio, investment-planning-wealth-
│   │                         # management-system, education-management-system
│   │                         # and airport-management-system)
│   └── wasm-app/sw.js        # Service Worker that hosts the generated app
├── demo/                     # Best CRM, shown three ways — appwithai.org/demo/. AUTHORED here, not
│   │                         # vendored: nothing in it reads or compiles a model
│   ├── index.html            # One page: an 18-step click-through (#tour), the eight-minute
│   │                         #   recording (#video) and its voiceover script (#script)
│   ├── demo.js, img/         # The click-through's controller and its 18 screenshots
│   ├── best-crm-demo.mp4     # 1600×900, 31 MB. Captions are burned in; there is no audio track
│   └── demo.css              # Scoped to `.dm-root`, prefixed `dm-`; the palette is fixed dark
├── viewers/                  # The model viewers — appwithai.org/viewers. Vendored
│   │                         # from `website/viewers/` upstream; only index.html
│   │                         # differs, and only by the site chrome
│   ├── index.html            # The page
│   ├── eml-model.js          # Vendored, BUILT: the generator's own reader
│   ├── canvas.js             # Pan, zoom, fit, select — the shared surface
│   ├── layout.js             # Layered graph placement, no dependency
│   ├── erd-viewer.js         # Entity boxes and crow's-foot relationships
│   ├── workflow-viewer.js    # State machines, saga ladders, hook lists
│   ├── rules-viewer.js       # Decision flows and what a rule emits
│   ├── decision-table.js     # A Decision step's table, as a table
│   ├── model-viewer.js       # The page controller: input, tabs, inspector
│   └── viewers.css           # Scoped to `.awv-root`; light and dark palettes
├── llms.txt                   # THE protocol document for language models: write a
│                             # model or change one. Vendored from upstream
├── scripts/
│   ├── check-spec.mjs        # Verifies llms.txt against guide/checker.js — its
│   │                         # examples, claims, tooling, modes
│   ├── check-model.mjs       # A forwarder to guide/audit-model.mjs — the audit
│   │                         #   itself is published; this is the local way in
│   ├── build-validator-source-page.mjs # Generates guide/source/. `--check` fails stale
│   ├── check-validator-source-pages.mjs# Decodes them back and runs the result
│   ├── build-llmtext-enhancement.mjs   # Derives the two enhancement editions
│   │                         # from their bases. `--check` fails when stale
│   └── llmtext/              # The sources it composes: one protocol and one
│                             # header per edition. The ONLY hand-edited part
├── favicon.svg               # The tab icon: `.logo-mark` restated in SVG. The A is a
│                             #   path, not <text> — a favicon cannot assume a font
├── favicon.ico               # The same mark at 16/32/48 for the browser's default
│                             #   /favicon.ico probe, which no <link> prevents
├── assistant.html            # Change a model with your own OpenAI/Claude key
├── index.html                # Home/landing page
├── justification.html        # Position paper: why the platform exists
├── try-it-yourself.html      # The conversion path as a page of its own (in the nav)
├── privacy.html              # What Google Analytics collects, and how to turn it off
├── todo.html                 # Five items before 1.0.0, one after — the short list
├── features.html             # Product features detail
├── how-it-works.html         # AI pipeline explanation
├── technology.html           # Tech stack options
├── pricing.html              # Pricing and ROI
├── contact.html              # Contact/demo request form
├── pencil-welcome.pen        # Pencil (design tool) mockup file (JSON, 208KB)
├── app_with_ai.docx          # Business documentation (Word, 27KB)
└── CLAUDE.md                 # This file
```

## Technology Stack

**Docusaurus 3.10 (`@docusaurus/core`, React 19), installed with Bun 1.5.0, over pages
that are still hand-written HTML.**

- HTML5 (semantic markup) — every page is a complete document, where it has always been
- CSS3 with custom properties (CSS variables)
- Vanilla JavaScript (ES6+)
- Docusaurus builds `build/`; GitHub Actions deploys it to GitHub Pages

No webpack config, no framework code in the pages, and no theme: Docusaurus core
and one local plugin. `package.json` pins `@docusaurus/core`, `react` and
`react-dom` exactly; it has no script named `check`.

## Docusaurus

| File | What it does |
|---|---|
| `*.html`, `guide/*.html`, `viewers/index.html`, `demo/index.html` | **The pages.** Complete HTML documents, edited as HTML, in the same places as before. Every `.html` outside `guide/source/` is a page; `guide/source/` is a generated artifact and is copied as is |
| `plugins/site-pages.mjs` | Gives each page a route at its old path (plus every other spelling Pages answers with it: `/guide/` and `/guide/index.html`, `/features.html` and `/features`), and after the build copies every other file at the repository root into `build/` unchanged |
| `src/components/SitePage.jsx` | Renders one page: its `<head>` through Docusaurus's `<Head>`, its `<body>` verbatim |
| `docusaurus.config.mjs` | `trailingSlash: false`, so pages keep their `.html` names; `BASE_URL` for a fork served under a sub-path |
| `scripts/check-build.mjs` | Holds the build to the site: every page body unchanged at its old path, every other published file byte for byte, no stray `guide.html` |

Five things to keep true:

- **The body is not rewritten as JSX, on purpose.** The interactive chapters, the viewers and the
  Model Assistant drive their markup by id; the scripts at the end of each body run as the browser
  parses the built page, exactly as before. The checks read the page files and `check-build.mjs` proves
  the build serves those same bytes.
- **HTML minification is off** (`SKIP_HTML_MINIFICATION=true` in the `build` script). Docusaurus
  minifies built pages by default, including the pages' inline scripts; with it on, the deployed
  body is no longer the source.
- **Every URL Pages serves a page at must be a route.** Docusaurus's client router draws "Page Not
  Found" over a page whose path it does not know — that is what `/guide/` did before it was an
  alias. Add a page (any new `.html`) and its routes follow; add a new URL form and add it to
  `routesFor`.
- **Links between pages are plain `<a>`, so every click is a full page load.** Nothing here uses
  Docusaurus's `<Link>`; a client-side navigation would skip the scripts at the end of the body.
- **Everything at the root that is not tooling is published**, as when the workflow uploaded the
  whole repository. The tooling is listed once, in `NOT_PUBLISHED` in the plugin, which
  `check-build.mjs` imports — add a new tooling file there, or it will be served.

## Development Workflow

### Local Development

```bash
bun install          # once — Bun 1.5.0
bun run build        # Docusaurus → build/
bun run serve        # serve build/ at http://localhost:3000
node scripts/check-build.mjs   # the build serves the site unchanged
```

Edit the pages in place, then rebuild. `python3 -m http.server` inside `build/` works too (it
does not answer extension-less URLs the way Pages does).

### Deployment

Deployment is fully automatic:
- Push to `main` branch → GitHub Actions runs → site deploys to GitHub Pages
- No manual steps required
- The workflow builds with Docusaurus (`bun install --frozen-lockfile --ignore-scripts && bun run build`), runs
  `scripts/check-build.mjs`, and uploads `build/` as the Pages artifact

### Branching

- `main` — production branch, triggers auto-deployment
- `master` — legacy branch (do not use)
- Feature branches follow the `claude/...` naming convention for AI-assisted work

## Pages and Their Purpose

| File | Purpose |
|------|---------|
| `index.html` | Landing page: hero (with the **experimental-software notice** and the GitHub source link), stats, problem/solution, feature previews, the **Try It Yourself** section, the live in-browser demo, and the CRM guide preview |
| `features.html` | Detailed feature breakdown (AI modeling, forms, workflows, security) |
| `how-it-works.html` | Step-by-step AI pipeline with multi-agent architecture diagram |
| `technology.html` | Two tech stack options: Modern Web Stack and Enterprise SAP-Style Stack |
| `pricing.html` | Pricing tiers, cost comparison vs. traditional development, ROI metrics |
| `contact.html` | Demo request and contact form |
| `justification.html` | Position paper — the structural gap AppWithAI addresses, and why engineering standards belong in the platform. In the primary nav as "Why AppWithAI", and linked from the home page, Features, How It Works, Pricing and every footer. |
| `llms.txt` | The one protocol document language models are pointed at — the EML language, the Application Dictionary, and one working-session procedure for writing a model or changing one (new or change decided by whether a `.mmd` is attached). Vendored from upstream. It is the only protocol file |
| `try-it-yourself.html` | The conversion path with room to explain itself: the three steps, the prompt block, a complete worked `.mmd` and what each of its lines does, the four habits §3.7 turns into diagnostics, and both ways to run the checker. In the nav directly after "Why AppWithAI". |
| `todo.html` | The short list, and deliberately short. **Before 1.0.0**: comprehensive test coverage, security assessment, complete product documentation, DeepSeek harness integration, the reporting application (`enterprise_reporting_tanstack`). **After it**: completely agentic workflows on the DeepSeek Harness. The five before 1.0.0 are one line each — the detail lives in `ROADMAP.md` in `app-with-ai-tanstack`, which the page links. The after-1.0.0 item is the one exception to that brevity: it carries a six-card brief on *how* it would be built, because the harness is new and the item is meaningless without it. Each card maps a step of the AppWithAI pipeline onto a mechanism the harness actually documents — Cordis plugins and bundles, `ctx.tools`, `ask_user_question`, the `ctx.subagents` seam and `ralph`, the sandboxed filesystem/subprocess providers, and the `web`/`headless`/`sdk` profiles with their durable session log. Those come from the harness's own `docs/` (architecture, agent-lifecycle, capability-seams, tool-catalog), which the page cites — **check them before editing a claim there**, since the harness is in developer preview and expects breaking changes. Linked from every footer's Product column and from both experimental-software notices on the home page. Deliberately **not** in the primary nav: it is at its seven-item ceiling |
| `privacy.html` | What Google Analytics collects through the Google tag, the cookies it sets, how to block it (the old GPC/DNT/`?analytics=off` switches no longer apply); and the Model Assistant's own section on the key. Linked from every footer, from chapter 09's note and from `assistant.html` |
| `assistant.html` | **The Model Assistant.** Bring an OpenAI or Claude key, load a model, say what to change, and the browser calls the provider directly. The result goes through `guide/checker.js` before a download is offered. Linked from `try-it-yourself.html#enhance` and every footer's Product column — **not** in the nav, which is at its seven-item ceiling |
| `guide/index.html` | "Build a CRM" guide overview, chapters 00–11 |
| `guide/run-in-browser.html` | Chapter 09: generates and runs a full application in the visitor's browser |
| `guide/run-real-stack.html` | Chapter 10: assembles the real NestJS/TanStack app and runs it in a WebContainer |
| `guide/11-check-a-model.html` | Chapter 11: the authoring protocol, and the published validators running live |
| `viewers/index.html` | The model viewer: an `.eml.mmd` drawn in full — entities, state machines, sagas, business rules and access — by the generator's own parser and compilers. Linked from the home page, `try-it-yourself.html#enterprise-prompt`, chapter 11 and every footer |

## Design System (Lunaris)

The CSS is organized as a complete design system. Use existing classes — do not invent new ones.

### Color Variables

```css
--primary-500    /* main blue */
--secondary-500  /* main purple */
--accent-500     /* main orange */
--success-500
--warning-500
--error-500
--gray-*         /* 50–900 scale — the neutral ramp is spelled `gray`, not `neutral` */
```

> There is no `--neutral-*`. This file said there was, and a rule written against
> it renders with the property dropped and no error anywhere. Check the token
> exists in `style.css` before using it.

> **A heading in a gradient hero needs `color: white` on the heading itself.**
> `h1, h2, h3, h4, h5, h6` carry an explicit `color: var(--gray-900)`, and an
> explicit rule beats inheritance — so `color: white` on the surrounding section
> does nothing for the heading, which renders near-black on a dark gradient. It
> is a contrast failure a DOM check cannot see, because the text is still there
> and still reads correctly; only looking at the page catches it.

### Key Component Classes

**Buttons:** `.btn`, `.btn-primary`, `.btn-secondary`, `.btn-outline`, `.btn-accent`, `.btn-lg`, `.btn-sm`

**Cards:** `.card`, `.card-icon`, `.card-header`, `.feature-card`, `.feature-icon`, `.stat-card`, `.pricing-card`

**Layout:** `.grid-2`, `.grid-3`, `.grid-4`, `.section`, `.section-white`, `.section-gray`, `.section-header`

**Forms:** `.form-group`, `.form-label`, `.form-input`, `.form-select`, `.form-textarea`

**Navigation:** `.header`, `.nav`, `.nav-link`, `.logo`, `.menu-toggle`

> **The logo is CSS, not an image.** `.logo` is the home link on every page and
> contains `.logo-mark` (the gradient tile carrying the brand initial) and
> `.logo-word` (`App` · `.logo-word-dim` · `.logo-word-ai`). There is no
> `image.png` and no `.logo-img` — the wordmark follows the theme's tokens,
> stays crisp at any density and costs no request. `.logo::after` is the
> **HOME** pill that appears on hover and on keyboard focus; it is positioned
> out of flow on purpose, because the header is at its width ceiling at 1024px
> and the home link must not grow by a pixel to say what it is.
>
> **Height is the only axis with room.** The wordmark replaced a 76px image —
> `60875c5` had just doubled it — so the tile is deliberately large (48px) while
> the type beside it keeps a 1.1875rem measure. Growing the *type* is what
> overflows the nav: at 1.5rem the last button ran 12px past the container at
> 1440px, measured. The mark and the type both step down in the 1024–1279px
> query. Re-measure at 1024 **and** 1440 after any change here.

**Badges and stats:** `.hero-badge`, `.stats-grid`, `.stat-card`, `.stat-value`, `.stat-label`

**Hero:** `.hero`, `.hero-content`, `.hero-badge`, `.hero-subtitle`, `.hero-cta`,
`.hero-notice` — the amber "experimental software, not fully tested" panel under
the headline on `index.html`. It is deliberately *above* the fold and above every
"production-ready" claim on the page; the same caveat also closes the footer.
Both carry the GitHub source link.

**Grids:** `.features-grid` (auto-fit feature cards), `.grid` + `.grid-2/3/4`

**Timeline:** `.timeline`, `.timeline-item`

**Comparison:** `.comparison-table` with `.check` / `.cross` marker classes

**Pricing:** `.pricing-card`, `.pricing-card.popular`, `.pricing-badge`, `.pricing-features`

**Utilities:** `.mt-1` through `.mt-5`, `.mb-1` through `.mb-5`,
`.text-xs` / `.text-sm` / `.text-base`, `.text-center` / `.text-left` / `.text-right`,
`.text-muted`, `.text-gradient`, `.container-narrow`, `.container-wide`

> The font-size utilities were used across the marketing pages long before they were
> defined, so they silently did nothing. They are defined now — if you change them,
> six pages change with them.

### Responsive Breakpoints

| Query | What it governs |
|---|---|
| `min-width: 768px` | Desktop type scale and multi-column grids |
| `min-width: 1024px` | The full navigation appears; the menu toggle is hidden |
| `1024px–1279px` | Narrow desktops: the nav gap and type size tighten so seven items plus two buttons still fit |
| `max-width: 1023px` | Navigation collapses behind the menu toggle |
| `max-width: 767px` | Single-column layouts, full-width buttons, scrollable comparison tables |

Design is desktop-first with mobile overrides. Test any new section at **767px** and
any navigation change at **1024px**. **767px is not narrow enough on its own** — a
real phone is 360–390px, and the overflow below was invisible at 767 and obvious at
390. Check a new section at **390px** too.

> **`.grid > * { min-width: 0 }` and `pre { overflow-wrap: anywhere }` are load-bearing.**
> A grid item defaults to `min-width: auto`, which floors its track at the item's
> *min-content* width — so `grid-template-columns: 1fr` is not actually free to
> shrink. Where that item held a `<pre>` with a URL in it, and a URL offers no
> break opportunity, the column came out wider than a phone screen and every line
> in the card rendered outside the card's own box. Both rules are needed: the item
> has to be allowed to shrink, *and* the long token needs somewhere to break.
>
> `overflow-wrap` only affects a block that already wraps, so a `<pre>` left at the
> default `white-space: pre` still scrolls inside its own `overflow-x: auto` box —
> which is what the worked model listing and the `curl` command want. That is why
> the rule is `anywhere` on `pre` rather than `word-break: break-all`, and why
> adding `white-space: pre-wrap` to a code block is a decision about whether its
> lines may be broken, not a formatting detail.

## JavaScript Conventions

`assets/js/main.js` is loaded on every page. Key behaviors:

- **Mobile menu:** Hamburger toggle with animated icon transform
- **Scroll animations:** Intersection Observer triggers `fadeInUp` on `.card`, `.feature-card`, `.timeline-item`
- **Nav highlighting:** Active link detection by matching `href` to current page filename
- **Form validation:** Red border on empty required fields on blur; blue border on focus
- **Stats counter:** Animated number increment on scroll into view
- **External links:** Automatically get `target="_blank"` + `rel="noopener noreferrer"`
- **`[data-url]`:** The element's text is replaced with `data-url` resolved against
  `window.location`. Use it for any absolute URL shown to a reader — the site is
  written as `appwithai.org` but must also be correct on a fork, a staging host or a
  local server. Never hard-code the production hostname in visible text.
- **`[data-copy]`:** A button copies the text of the element whose id it names.
  It reads the live DOM, so it picks up the resolved `[data-url]` values rather than
  the placeholder in the source. Falls back to selecting the text where the clipboard
  API is refused (private windows, plain `http://`).

Every page carries the Google tag (`G-Y5Z3WM5G1F`) as the first thing inside `<head>`
— see **Analytics** below. There is no `analytics.js` and no `awTrack`.

Utility functions available globally via the `utils` object:
```js
utils.debounce(func, wait)
utils.throttle(func, limit)
utils.getCookie(name)
utils.setCookie(name, value, days)
```

## HTML Conventions

- Use semantic elements: `<header>`, `<nav>`, `<section>`, `<footer>`, `<main>`
- Maintain heading hierarchy (one `<h1>` per page)
- Add `aria-label` to interactive elements without visible text
- All external links: include `target="_blank"` and `rel="noopener noreferrer"`
- Meta tags required on every page: `charset`, `viewport`, `description`, `keywords`
- Keep navigation consistent across all pages (copy from an existing page)
- **Every page declares the icon twice**, immediately above its first stylesheet:
  `favicon.svg` (`type="image/svg+xml"`) and `favicon.ico` (`sizes="48x48"`). Both
  hrefs are **relative** — `favicon.svg` at the root, `../favicon.svg` under
  `guide/` and `viewers/` — for the same reason `[data-url]` exists: the site has
  to be right on a fork, a staging host and `python3 -m http.server`. The `.ico`
  is not redundant. A browser asks for `/favicon.ico` on its own, and before these
  files existed every page load on the live site answered that with a 404
- **Do not skip a heading level.** `h4` directly under an `h2` is a level a screen
  reader reports as missing. Inside a card the right tag is `h3`, which is what
  `.card h3` and `.feature-card h3` already style — an `h4` there is both a
  hierarchy break and a size the rest of the site does not use. The footer's
  column headings are `h3` for the same reason, pinned by `.footer h3` to the
  size they rendered at as `h4`

## Navigation and the Live Demo

The primary nav carries seven items plus two buttons and fits on one line down to
1024px, below which it collapses behind the menu toggle. `.nav-link` is
`white-space: nowrap` so a two-word label never breaks mid-item; the narrow-desktop
media query (1024–1279px) tightens the gap and type size instead. **Seven is the
ceiling** — an eighth item overflows the header at every desktop width, measured.
"Try It Yourself" was added by dropping "Home": the logo links home from every
page, which is where a reader looks for it anyway. **Adding another item means
removing one** — check at 1024px before you do.

**"Live Demo" points at `guide/run-in-browser.html`**, the in-browser CRM. It is
same-origin, so it carries no `target="_blank"`. There was formerly an externally
hosted Hospital Management System demo at a raw IP over plain `http://`; it has
been removed site-wide and the CRM is the one worked example the whole site uses.
Do not reintroduce a demo the site cannot serve itself.

## "Try It Yourself" — the conversion path

The section on the home page (`index.html#try-it-yourself`) is the site's main call to
action, and `try-it-yourself.html` is the same path with room to explain itself — the
nav points at the page, the home page keeps the short version and links to it. Between
them the path spans five files. If you change one, check the others. There is **one
prompt**, for a new model and for a change to an existing one.

1. **The prompt block** carries the specification URL inside a `[data-url]` span, so a
   visitor copies a link to the host they are actually on. The copy button is
   `[data-copy]` pointing at `#research-prompt`. Both are handled by `main.js`. The home
   page and `try-it-yourself.html` carry the **same** prompt text.
2. **`llms.txt`** is what that prompt tells the model to read. Its §1 is the working-session
   protocol; the three steps on the page are a plain-English retelling of it. If §1
   changes, the three cards should change with it — and so should the section number
   quoted in the prompt block.
3. **`guide/run-in-browser.html#upload`** is where the reader lands with their model.
   The hash is honoured in `run-in-browser.js`: it selects the upload choice and scrolls
   the dropzone into view instead of showing the CRM example.
4. **`how-it-works.html`** carries a pointer section that links to `try-it-yourself.html`
   rather than duplicating the steps. Keep it a pointer.
5. **`try-it-yourself.html`** repeats the three cards and the prompt block, explains how
   to use it — attach nothing to start fresh, attach the `.mmd` to change it, and the two
   paces — and shows what the AI is held to (a complete dictionary, every form in
   `%%section` rows). It then goes further than the home page can: a complete `Field
   Service` model with every line explained, and both ways to run the checker. **Its
   example model is checker-clean, 0 errors and 0 warnings** — `node guide/check-model.mjs`
   it after any edit.
6. **The old anchors stay.** `#enterprise-prompt`, `#enhance` and
   `#enterprise-enhance-prompt` used to be three more prompts; they are now cards in the
   one prompt section, because other pages and old links still point at them.
   `website-e2e.mjs` §7 holds the prompt's promises and the anchors.

## Key Conventions for AI Assistants

1. **Docusaurus builds the site, and the pages stay HTML** — edit the page, rebuild, run `scripts/check-build.mjs`. Do not add npm, yarn or pnpm, a theme, or JSX versions of the pages; Bun installs.
2. **Reuse existing CSS classes** — the design system is comprehensive. Avoid adding new CSS unless absolutely necessary.
3. **Keep pages consistent** — navigation, footer, and meta structure must match existing pages exactly.
4. **No external JS dependencies** — do not add CDN script tags or npm packages.
   Third-party code that genuinely has to be here is *vendored* into
   `assets/vendor/` and served from this origin, with a `README.md` beside it
   naming the exact published version and the command that fetched it. PGlite,
   the WebContainer API and PGlite are there on those terms.
5. **Preserve the design system** — CSS variable names and spacing scale are intentional; do not rename or restructure them.
6. **Static only** — there is no backend, no API, no database. Forms do not submit to a server by default.
   This is what shapes `assistant.html`: CopilotKit's runtime and Mastra are both servers and neither
   can run here, so that page calls the provider from the browser with the reader's own key. Do not
   add a server-side dependency to this repository without moving it off Pages first.
7. **Deployment is automatic** — merging to `main` deploys to production. Test locally before merging.
8. **Mobile-first content** — ensure any new sections are responsive and tested at 767px width.
9. **Animations via CSS + IntersectionObserver** — follow the existing pattern in `main.js` for scroll-triggered effects; do not use JS animation libraries.
10. **Accessible markup** — maintain ARIA labels, semantic structure, and sufficient color contrast (design system colors are pre-validated).
11. **`todo.html` is the caveat's other half, and it is a summary.**
    The home page says this is early software; that page says what specifically
    is missing — in five lines, because a reader deciding whether to trust this
    wants the list, not the essay. **The detail belongs in `ROADMAP.md` in
    `app-with-ai-tanstack`**, not here: that is where each item's *Done when*
    lives, and **an item is not marked done until that sentence is true**. The
    wording exists so finishing is verifiable rather than declarable — quietly
    softening a *Done when* defeats it. If the two lists disagree, the
    repository is right and this page is stale.

    The page states that the release which is genuinely production grade will be
    **1.0.0**, counting from zero, and says plainly that the repository reads
    5.1.1 today (`VERSION` in `app-with-ai-tanstack`; its root `package.json`
    still says 5.1.0). That is a deliberate renumbering *down*, on the grounds
    that the old number counted releases rather than readiness — so if the
    version in that repository changes, this page is one of the places that has
    to change with it, and the reasoning is what to preserve, not the digits.
12. **Say what the software actually is.** The pages carry marketing claims —
    "production-ready", "enterprise features out of the box", "90% faster". The
    project is young and not fully tested, and `index.html` says so in the hero
    (`.hero-notice`) and again in the footer, both linking the source on GitHub.
    Do not quietly soften, move or delete either one: a reader deciding whether
    to trust this needs the caveat before the claims, not after them.
13. **Security is Better Auth, and nothing else is claimed.** Sign-in in the
    generated application is Better Auth configured for **email and password with
    server-side sessions** — that is the whole of what
    `templates/.../backend/src/lib/better-auth.ts.hbs` enables. There are no
    `socialProviders`, no second factor, no SSO; read that template before writing
    otherwise. Everything else the pages call security is *authorization* —
    roles, table and field permissions, row policies, the audit trail — derived
    from the model and enforced in the generated API, which is real and may be
    described as such.

    `features.html` used to carry a four-card grid reading **SOX Ready · GDPR
    Compliant · ISO 27001 Aligned**, and `technology.html` and `features.html`
    both claimed OAuth and "MFA-ready flows". None of it had been assessed or
    was implemented. It has been replaced by a card that says so plainly and
    points at `todo.html`, where the security assessment is one of the five
    items before 1.0.0. **Do not reintroduce a compliance badge.** A compliance
    programme audits an organization, not a code generator; the access control
    and the audit trail are evidence a reader would bring to one, and saying more
    than that is the same failure convention 12 exists to prevent.

## The In-Browser Demo (Chapter 09)

`guide/run-in-browser.html` compiles a Mermaid model into a complete application and runs it in the
visitor's tab. It is the only page on the site with moving parts, so it has its own rules.

**How it works**

1. `assets/js/run-in-browser.js` (an ES module) reads a model from `guide/models/`, or from a file the
   visitor picks, and compiles it with `assets/js/appwithai-wasm.js` — the generator bundled for the browser.
2. The generated files are posted to the Service Worker at `guide/wasm-app/sw.js`, which serves them
   from Cache Storage under `guide/wasm-app/run/` and forwards that app's `/api` calls to a worker thread.
3. PostgreSQL is PGlite, served from `assets/vendor/pglite/` on this origin, and the database lives in
   the visitor's IndexedDB. **The chapter itself makes no request to any other host** — the Google tag in every page's `<head>` is the one exception, and it is handed nothing from the chapter.

That last sentence is scoped to this chapter and is still true of it. `assistant.html`
is the one page that does reach another host, because sending the model to a provider
is the whole of what it is for; it is a separate page and nothing here reaches it. The
note in the chapter and `privacy.html` both say so rather than leaving the blanket
claim to be read as covering the site.

**Roles — what the reader is meant to notice**

The generated application seeds one account per functional role the model
declares, and its sign-in screen lists every one with the number of entities
that role can see. That is the point of the CRM example declaring **seven**
functional roles: signing in as `support.agent@…` gives you five entities of
seventeen, `marketing.manager@…` six, and the administrator all of them. None of
that logic is on this site — `guide/models/crm.eml.mmd` declares the roles with
`%%rbac … .read` lines and the vendored generator does the rest.

Seven, not eight, and this paragraph said eight for as long as it existed. The
model's reader reports **nine** roles and two of those are generated —
`Administrator` and `User`, which no model writes — so any count taken off
`readModel().stats.roles` is two high, and one taken by counting names in
`%%rbac` lines is wrong the other way, because some models name `administrator`
there and some do not. `scripts/website-e2e.mjs` counts the roles the reader
marks `Declared by %%rbac`, which is the only number that means the same thing
for every model; it is what found the cards overstating by one, and this line
was the same mistake sitting outside its reach.

**The second sign-in — what the reader is meant to try**

The dashboard carries an **Enterprise Reporting** section, and clicking it does
not open a screen of the application: it asks for a different password. One
model generates two applications and that is the other one — the reporting
platform's reports, charts and dashboard, over the same data, behind its own
accounts.

A role in the application decides what you may *do* to a record; a reporting
role decides which of the application's tables your queries may *read*. The
names line up (one reporting account per `%%rbac` role) and the addresses do
not: `support.agent@crm.reports.example.com` against the application's
`support.agent@crm.example.com`, deliberately, because identical ones invite a
reader to try one password on both. Neither works on the other side.

**In the browser it is a preview, drawn in the platform's own layout, and the
page says so.** The deployed platform (`enterprise_reporting_tanstack`) is a
server, so the frame shows the same reports, roles and accounts in its sidebar,
header, cards and colours, with a strip on every screen saying it is a preview.
Its **Administration** section works — Users, Roles, Permissions (per-role table
grants, enforced on the next query), Data Sources and System Logs — and what
needs the platform's servers (SQL editor, NL query, jobs, the report generator,
trigger board, settings) opens a page naming where the real one is. The
deployable archive builds the platform itself, unmodified. Chapter 09 and
`try-it-yourself.html` say both; keep them saying it.

**None of it is on this site.** `buildReportingPack` in the generator
(`packages/generator/src/reporting/pack.ts`) derives the whole thing from the
parsed model, `appwithai-wasm.js` writes it into `model.json`, and the runtime
serves it behind `/api/report-auth` and `/api/reporting`. The figures chapter 09
states about it — five of seventeen tables, 36 of 116 reports — are asserted by
`scripts/website-e2e.mjs` against the pack the *vendored* bundle derives, so
they cannot go stale the way the role count in this file did.

**Concurrent edits — `#concurrent-edits`.** The chapter says what the
generated form does when someone else saved the record first: a panel (not a
dialog — the app is in a frame) listing their changes beside yours, with
Reload their version / Overwrite with mine / Keep editing; the zip does the same
with a dialog, and the API speaks `ETag` / `If-Match` / 409 `VERSION_CONFLICT`.
**None of it is implemented here** — it is the vendored runtime's
(`bus.routes.js`, `entity-form.js`) and the full-stack templates'. It
deliberately does not tell the reader to open two tabs: each tab boots its own
PGlite, and the chapter must not promise a demonstration the page cannot give.
`llms.txt` §3.7, `features.html` and `technology.html` carry the same
claim; keep them in step with `applicationDictionary.optimisticLocking` upstream.

**Delete all records** — the dashboard of the running application carries an
administrator-only control that empties every business table and leaves the
application itself in place. It is there because the chapter seeds 170 rows so
the app can be looked at, and a reader who wants to put their own data in should
not have to delete ten rows per entity seventeen times. Two-step rather than a
`confirm()`: the app runs in an iframe here, where a modal dialog is not
guaranteed to appear.

**Sample data — the `#sample-records` control**

The page asks for **10 rows per entity** by default, and that number is a deliberate choice rather than
a leftover. An application whose every list says *No entries* is one nobody can look at: nothing to
sort, nothing to open, every reference dropdown empty — and looking at it is the only thing this
chapter is for. The rows are generated by **faker.js**, but *which* faker generator a column gets is
decided upstream, in `sample-data.ts`, from the Application Dictionary: the column's reference type
first, its name second. So an `EMAIL` holds an address, a `%%enum` holds one of its declared values,
and a `TABLE_DIRECT` holds the id of a row that exists — entities are written parents-first for
exactly that reason.

- **No sample-data logic lives on this site.** `run-in-browser.js` reads the select, passes
  `sampleRecords` and `sampleSeed` to `generateFromSource`, and renders `summary.sampleRows`. Everything
  else — the vocabulary, the typing, the ordering — is in the vendored bundle, the same code
  `appwithai-wasm generate --standalone` runs. Adding a rule here would mean the page showing records
  the CLI would not write.
- **The seed is the application's name**, so two readers who leave the field alone see the same records
  and can talk about row four.
- **`0` (the *None* option) is honoured**, and is what a reader who brought their own model to look at
  the schema wants. The generator's own default is 0, so the page is the thing asking.
- **"Start over with a fresh database" re-seeds**, because the reset is a fresh first boot. The button
  used to say *empty*, which stopped being true.

**The deployable zip — `#download-stack`**

The same model produces two applications, and the page now hands over both. The
browser application is the one running in the frame; *Download the deployable
app (.zip)* assembles the **other** one — the real NestJS and TanStack Start
source, 454 files, with a `docker-compose.yml` so `docker compose up --build`
brings up PostgreSQL, the API and the web front end.

- **It carries the reporting platform too, and that is new.** The archive has a
  `reporting/` directory — the pack derived from the model (saved queries,
  report and chart definitions, a dashboard, and one reporting role per
  `%%rbac` role), a Dockerfile that fetches and builds the Enterprise Reporting
  platform, the PostgreSQL init that gives it a database of its own, and a
  README naming *both* sets of accounts. `docker-compose.yml` gains a `report`
  service and a one-shot `report-seeder`, so `docker compose up --build` brings
  up two applications on two ports with two sign-ins. **The platform is not
  vendored into the archive** — it is around ninety megabytes of somebody
  else's source, so the Dockerfile clones it at `REPORT_REF` (default `main`)
  and the pack is the only reporting artefact the archive actually contains.
  That means the *build* needs network access; the note in that Dockerfile says
  what to do without it.
- **It is chapter 10's machinery, used differently.** `appwithai-fullstack.js`
  and `assets/vendor/stack-templates.json` are what `run-real-stack.html`
  already loads; here the file map is zipped instead of mounted in a
  WebContainer. Both are imported **lazily, on the click** — three quarters of a
  megabyte and nearly two more — because a reader who came for the browser
  application should not pay for either.
- **The download passes `overlay: false`, and that is the whole difference
  between the two callers.** `generateFullStack` applies the WASM overlay by
  default, because chapter 10 mounts its output in a WebContainer, which has
  neither a database server nor bun. This caller is the opposite case: the
  reader unzips the archive and runs `docker compose up --build`, and compose
  starts a real PostgreSQL. The zip shipped the overlay until it was found —
  `"pg": "file:./pg-wasm"` in `backend/package.json` and `DATABASE_URL=./pgdata`
  in `backend/.env`, so the database container came up and nothing spoke to it.
  With the flag off the archive is what `appwithai generate` writes: verified
  against a real CLI run on the CRM model, 0 files the browser wrote that the
  CLI did not, and 413 of 419 byte-identical once the generation timestamp is
  normalised. **Do not drop the flag when re-vendoring, and do not add it to
  `run-real-stack.js`** — chapter 10 needs the overlay.
- **The archive tests itself, and that is upstream's, not ours.** `docker-compose.yml` carries an `e2e` service
  (`docker compose run --rm e2e`, the API suites against the application and the reporting platform together) and an
  `e2e-ui` one (Playwright), behind the `test` profile, plus a `tests/` project with its own Dockerfiles. Both are
  generated from the model by the vendored `appwithai-fullstack.js`; nothing here knows what they assert. Chapter 09's
  download hint says so — keep it in step with `generatorContract.generatedE2E` upstream.
- **The archive logs by error category, and that is upstream's too.** Its backend classifies every
  error against an error-code catalogue (`backend/src/common/errors/`), logs declared events rather
  than free text, stamps trace ids on its log lines, lets an administrator change a channel's level at
  runtime and keep it across a restart (migration `025_log_level_overrides`), and its front end
  reports browser errors to the API. All of it arrives in `appwithai-fullstack.js` and
  `stack-templates.json` — which is why those two must be re-vendored together: a bundle naming
  `025_log_level_overrides` beside a payload without it fails the zip with `ENOENT`. Upstream's
  `docs/errorhandlingandlogging.md` is the design.
- **The archive carries the chat assistant's side, and that is upstream's too.** `assistant-skills/`
  beside `manual.html` (one Markdown skill per record type, read by the orchestrator's chat through
  `read_skill`), the backend's `common/chat-bridge.ts` (chat-only mode) and the front end's embed mode.
  None of it is authored here; it arrived with the re-vendor of `appwithai-fullstack.js` and
  `stack-templates.json` at upstream `274046b`, which is when the zip stopped lagging the generator.
- **The zip has no `bun.lock` and no `frontend/src/routeTree.gen.ts`**, because
  the CLI writes those by installing and running the router generator, and a
  browser can do neither. Both are produced by the Docker build:
  `frontend/app.config.ts` carries the `tsr` block that makes `vinxi build`
  generate the route tree and add the `createFileRoute` imports, and the
  Dockerfile's install step handles a missing lockfile
  (`if [ -f bun.lock ]; then … else bun install; fi`).
- **`assets/js/zip.js` is the archive writer, and it has no dependency.**
  Compression is `CompressionStream("deflate-raw")`, which is the browser's own
  zlib and exactly what a ZIP's method 8 wants; where it is missing an entry is
  stored uncompressed instead. No ZIP64 — four hundred small text files are
  three orders of magnitude from the ceilings.
  Scripts keep their execute bit: an entry is written 0755 when its name ends `.sh` or
  its first line is `#!`, and the archive is marked made-on-Unix (`version made by` high
  byte 3) because without that unzip ignores the mode entirely. Docker mounts
  `reporting/pg-init/` as Postgres's init directory and cannot run a 0644 script;
  `website-e2e.mjs` §9 holds it.
- **The four fonts are restored the same way chapter 10 restores them**, from
  `assets/vendor/app-fonts/`, because `stack-templates.json` is JSON and they
  are binary. A font that will not fetch is not worth failing a download for.

**The generated manual**

The application that boots in the frame carries a **Manual** button on its dashboard, and it points at
`manual.html` — a file the generation run wrote, not a screen the runtime renders. One self-contained
page: a contents menu, a section per entity listing every field with its control type, constraints,
enumerated values and help text, then that entity's relationships, its state machine, the rules that
fire on it and the roles that may read it.

- **None of it lives on this site.** `packages/generator/src/manual/index.ts` in
  `businessappwithai/app-with-ai-tanstack` renders it from the parsed model, and both generators call
  it — so the browser application, the NestJS application and the deployable `.zip` all carry the same
  manual for a given model.
- **Its prose is the model's `%%entity help:` and `%%field help:` text and nothing else.** Where a
  model has none it prints a dash and says so. `guide/models/crm.eml.mmd` carries help on all 17
  entities and every column, which is why the chapter's manual reads as one; keep it that way when
  re-vendoring the model.
- **`guide/models/crm.eml.mmd` must stay byte-identical to `language/examples/crm.eml.mmd` upstream.**
  They drifted once — the site's copy gained the per-entity `%%rbac … .read` rules and the generator
  repository's `html/models/` copy did not — and a unit test upstream now asserts it.

**The wealth-management model — `#investment`.** `guide/models/investment-planning-wealth-management-system.eml.mmd`
is the v1.1.0 revision (`%%meta version: 1.1.0`) of that business and the only wealth model published. It is
the largest model here: 103 entities, 54 enums, 9 rules, 14 state machines (branching, every arrow a named event), 3 sagas, 211 access
restrictions across six declared roles, and **397 `%%report` directives** (339 derived from the model's structure) and 60 `%%dashboard` lines. Its checker result is 0 errors,
0 warnings and four deliberate notes: three self-referencing hierarchies (`OrganizationUnit`,
`AssetClass`, `RevenueHierarchy`, each reference `OPTIONAL` — a required one is `EML126`) and the standalone
audit log. The reporting pack it derives (540 queries, 437 reports) is run
against the schema the generator emits by the orchestrator's `check:pack` in CI, not here. The file name has
no dots on purpose — the audit's *name is lower-case and hyphenated* check reads it.

**The education model — `#education`.** `guide/models/education-management-system.eml.mmd` is a fee-charging
school in 25 entities, 37 enums, 15 rules, 16 state machines, 7 sagas and 140 access restrictions across
eight roles, with **147 `%%report` directives** and 80 `%%dashboard` lines; 0 errors, 0 warnings, no notes, 23/23 under the audit.
Its header comment used to say nineteen entities, five lifecycles and two sagas (the original model's
figures); it states the current ones. The per-entity notes and narrative documents beside it upstream
(`docs/eml-sessions/education-management-system/` in `app-with-ai-tanstack`) are regenerated with it.
Four behaviours were added late and are worth knowing before editing the model: `Student.has_support_plan`
is kept in step with `SupportPlan` by three hooks (true while a plan is active or under review); a paid
`Refund` returns its invoice to `part_paid` or `issued` through two sagas (the invoice machine draws
`paid → part_paid`, `paid → issued` and `part_paid → issued` for it, and `applied_to_invoice_at` makes it
once only, since the runtime does not de-duplicate a saga); `refuseSelfApprovedRefund` refuses an approver
who is the requester; and `ConcernFeedback`, the 25th entity, lets a teacher who reported a safeguarding
concern read back its outcome without being able to read the concern (`%%rbac` cannot scope rows, so the
feedback carries a case reference and a neutral message and never a student).

**Constraints to respect**

- The page must be served over `http://` or `https://` — a Service Worker cannot register from `file://`.
- **`#<key>` in the URL opens the chapter with that model already chosen**, for any key of
  `BUILT_IN` — `#crm`, `#dance`, `#hospital`, `#drug`, `#investment` — plus `#upload`, which
  selects the upload choice and scrolls the dropzone into view. An unknown hash falls back to the
  CRM rather than to an empty page. The home page and `try-it-yourself.html` both link here that
  way, so **a model added to `BUILT_IN` needs its card added to the examples box in
  `try-it-yourself.html` too**, or that box offers something the page cannot select.
- Paths in `run-in-browser.js` are resolved against the page URL (`models/…`, `wasm-app/…`), so the page,
  `guide/models/` and `guide/wasm-app/` must stay siblings.
- `guide-demo.css` is scoped entirely to `.guide-demo` so that the demo's own `.btn`, `.card`, `.stage`
  and similar names never collide with the Lunaris classes. Its palette is a token bridge onto the
  design system variables — change the bridge, not the individual rules. **`dark-theme.css` re-points
  that bridge rather than restyling the demo**, and scopes an inverted `--gray-*` ramp to
  `.guide-shell` so guide.css's own `var(--gray-900)` text and `var(--gray-50)` surfaces land dark
  too. Add a component to either stylesheet and it arrives on theme with nothing to do in the theme
  file; only a rule naming `white` outright needs an entry there.

## Chapter 10 — the real stack in a WebContainer

`guide/run-real-stack.html` assembles the full NestJS and TanStack Start application — around 460 files — and
runs it in a WebContainer. It needs two things chapter 09 does not.

- **Cross-origin isolation.** A WebContainer needs `SharedArrayBuffer`, which requires
  `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` on the
  document. GitHub Pages cannot send headers, so `guide/coi-sw.js` adds them: `assets/js/coi.js`
  registers it and reloads once. **The worker rewrites that one document and passes everything else
  through** — do not widen it. Isolation is a constraint, not an upgrade, and the other chapters must
  stay outside it.
- **The network.** The WebContainer runtime comes from StackBlitz and the packages from npm. Everything
  else — the API, the 353 templates, the fonts — is served from `assets/vendor/`.

The nine binary font templates cannot travel in `stack-templates.json` (it is JSON), so they are shipped
in `assets/vendor/app-fonts/` and put back into the file tree by `withFonts()` before it is mounted.

`stack-templates.json` is rebuilt in the generator repository with `bun run build:stack-templates`
(it is gitignored there) and copied here.

## Chapter 11 — the published validators

`guide/checker.js` and `guide/fixer.js` are the ES modules that §1.3 and §8 of `llms.txt` tell language
models to import, at exactly those URLs. **Do not move or rename them** — the specification, published
here as `llms.txt`, hard-codes `https://www.appwithai.org/guide/checker.js` and `…/fixer.js`.

They are built in the generator repository by `bun run build:language-tools` from
`language/browser/*.entry.ts`, and they are the same engines the CLI runs. `assets/js/validator.js` is
only a front end for them — never add validation logic to it, or a model could pass here and fail in the
generator.

`guide/check-model.mjs` is the command-line way in, and it is **authored here, not vendored**: a
runner that locates `checker.js` and `fixer.js` (beside itself, or from the published site), performs
§1.3's three passes, prints `formatReport`, and exits 0 / 1 / 2. It exists because Node removed network
imports, so a language model with a shell needs four lines where Bun and Deno need one — and skips the
step. `scripts/check-spec.mjs` asserts its exit codes, and §8.4 of `llms.txt` documents it. Keep it
a runner: no diagnostic may originate in it.

`guide/audit-model.mjs` is the **second** published runner, and it answers the
other question. The checker says whether the generator would refuse a model; it
says nothing about whether the model is finished, because **nothing in the
checker requires a model to *have* anything**. One entity with a primary key and
a name is valid EML with no lifecycle, no rule, no `%%rbac` line and no help
text: zero errors, and `formatReport` closes with *"the generator accepts this
model"*. The audit is twenty-three checks over §1.2's file contract and §10's
checklist, its last line is the score (`23 passed, 0 failed`), and it exits 0/1/2
the same way. That bare entity passes `check-model.mjs` with exit 0 and **fails
the audit nine ways** — `tests.yml` asserts exactly that, because a scorer that
passes everything is indistinguishable from one that ran nothing.

**It was a repository script until now, and that was the defect.** The
twenty-two checks lived in `scripts/check-model.mjs`, importing
`../guide/checker.js` by relative path, so the only way to run them was to have a
clone of this repository — while the protocol told its reader, a language
model with a shell and no clone, to "run the scorer as well as the checker" and
named that path. The instruction was unfollowable by its own audience, and the
fault it catches is the one that audience delivers. `scripts/check-model.mjs` is
a **forwarder** now (`--base guide/`), so the local command still works and there
is one implementation. Keep it a forwarder: a check added there would be one the
published runner does not have, and the audit would mean two different things
depending on who ran it.

**The page runs the audit too.** `audit-model.mjs` exports `audit(src, { check, checkAndFix, file })`
as a pure function with no file system and no network, and chapter 11's **Audit** button
(`#audit`, handled in `assets/js/validator.js`) imports that published file on the click and calls it
with the page's own checker and fixer. A browser agent (ChatGPT Work's cloud browser, say) can therefore
load a `.mmd`, press Check and Audit, and read both verdicts without a shell. `validator.js` holds no
audit logic of its own and must not grow any; `check-spec.mjs` asserts the button, the import, and that
`audit()` still scores a published model clean as a library.

Both runners resolve their modules the same way — `--base`, then the script's own
directory, then the working directory, then `./guide/`, then the published site —
and **`--base` accepts a relative directory**, which it did not until this work:
`fetch` and a bare `import()` both reject `guide/checker.js` with *"Failed to
parse URL"*, so `--base ./` — the form §8.4's no-egress row tells a reader to
pass — failed with a message that reads as the site being unreachable while the
files sat in the next directory. Anything without a scheme is resolved to a
`file:` URL now, in both runners, and `check-spec.mjs` asserts it for each.

Two behaviours in the page's front end are deliberate, and both are presentation of what the published
modules already returned — not decisions of their own:

- **The `EML004` note.** When the checker returns that code, the page adds a line saying the document
  looks like prose about a model rather than a model. It is the diagnostic readers arrive with: a
  language model answers with an *enhanced specification*, the fixer inserts `%%meta name:` (`EML001`),
  and `EML004` remains. The note renders only when the code is in the report — it never inspects the
  document itself.
- **"Download as .mmd" appears only when a run has no errors**, whether it needed repairs or not, and
  the file is named from `%%meta name:` per §1.2 (lower-cased, hyphenated). Handing someone a file the
  generator would refuse is the failure this page exists to catch; and the reader whose model arrived
  as a fenced block in a chat report gets a real `.mmd` out of the paste box, which is the path the
  home page now points them at.

## The Model Assistant — `assistant.html`

The one page here that sends a reader's model to another company, and the one
that asks for a credential. Both are deliberate and both are stated on the page
above the field rather than in a footnote.

**Why it is shaped this way, and what it is not.** The obvious build — CopilotKit
plus Mastra, which is what `app-with-ai-tanstack` already runs — is not available
here: `/api/copilotkit` is a TanStack **server** handler that calls `requireUser`,
Mastra is a server on `:4111`, and this site is GitHub Pages with no backend at
all (convention 6). The only shape a static site can offer is the one this page
takes: the visitor's key, held in their browser, on a request that goes straight
to the provider. **Do not "upgrade" this to a runtime without moving the site off
Pages first** — there is nowhere for one to run.

- **It runs `llms.txt` as the system prompt, in one pass.** A model is always
  attached, so `llms.txt` runs as a change — start from the model that exists, keep
  everything else, prove it. The page is one request with nobody to answer a
  question, so the user turn says `JUST BUILD IT`. `website-e2e.mjs` §8 pins both.
- **The key never reaches this origin**, because there is no origin to reach:
  nothing here proxies, logs or stores it server-side. It is `localStorage`, opt
  in, with a *Forget it* button. That also means the usual protection is off — a
  key in a web page is exposed to anything that can run script on it — which is
  why the amber panel sits **above** the key field and points at the chat-window
  route for anyone who would rather not. §8 asserts that ordering, because below
  the field a reader has already pasted.
- **The step that justifies the page is the check.** Any chat window returns a
  model; what this site has is the real validator, so the reply is stripped to
  its Mermaid, run through `guide/checker.js`, and a download is offered **only**
  at zero errors — chapter 11's rule, applied here.
- **`check` returns `{ ok, counts: { errors, warnings, infos }, issues }`.** The
  counts are nested and `ok` is the verdict. Reading `verdict.errors` gets
  `undefined`, `undefined === 0` is false, and the download button silently never
  appears. That was a real bug in the first draft of this file.
- **No analytics call lives in the controller**, and §8 fails if an `awTrack` or
  PostHog reference comes back. The Google tag is on the page like every other and
  is handed neither the key, the model nor the instruction.
- **The provider list is the whole egress surface.** §8 greps every `https://`
  host out of the controller and fails on anything that is not the two API hosts
  and their two consoles. That is the assertion that catches a proxy or a
  telemetry endpoint being added later, under a key.
- `assistant.css` is scoped to `.aia-root` and prefixed `aia-`, the same
  arrangement `guide-demo.css` and `viewers.css` use, and its palette is a bridge
  onto the Lunaris tokens — change the bridge, not the rules.

## The demo — `/demo/`

`demo/index.html` shows the CRM example being generated and toured, as screenshots (`#tour`) and as
a recording (`#video`), with the voiceover script for the recording (`#script`). Both were captured
against the live site with Playwright, naming the application **Best CRM** in chapter 09's name
field; they show what the vendored generator produced on that day and are **not regenerated by CI**.
Re-capture them when chapter 09's flow, the CRM model, or the generated application's screens change
visibly, or the page describes software that no longer looks like that.

- **Authored here, no model logic.** `demo.js` only steps through `img/*.jpg`; each step carries
  the box of the control to click as percentages of the 1600×900 screenshot. Adding a rule about a
  model here would be the same mistake as adding sample-data logic to `run-in-browser.js`.
- **Say what it is.** The page says the images are screenshots and links to chapter 09 for the real
  application; keep that sentence, it is the difference between a demo and a claim.
- **The video has no audio.** Its narration is the on-screen captions plus the voiceover script,
  written to be read against the timecodes (a few seconds of drift is expected).
- **The MP4 is 31 MB and lives in git history for good.** Replacing it adds another 31 MB; prefer
  re-encoding smaller, or hosting it elsewhere, over committing a new full-size take.
- **Slim chrome, on purpose, and the one exception to "copy the header and footer".** The page
  carries a short bar (`.dm-bar`) and a one-line footer (`.dm-end`), not the site header and footer.
  SonarCloud's quality gate fails a PR whose new code is more than 3% duplicated, and the full chrome
  is ~80 lines that every page repeats: two pages carrying it measured 32.7%. Keep it to one page,
  and do not paste the full chrome back in without changing the SonarCloud settings first. The
  Google tag stays, as on every page.
- **Not in the nav** (seven items is the ceiling), so it is reached by URL; link to it from
  somewhere a reader will be, or it is found only by that URL.

## The model viewers — `/viewers/`

`viewers/index.html` draws an `.eml.mmd` in full. It exists because Mermaid draws
the ERD and nothing else: the business rules, the workflows, the enums and the
access control live in `%%` directives every renderer treats as comments, and
that is the half a reader most needs while a model is still being written.

**Nothing on this site reads a model.** `viewers/eml-model.js` is the parser, the
rule and workflow compilers, the RBAC derivation and the checker from
`businessappwithai/app-with-ai-tanstack`, bundled by `bun run build:viewers` —
the same code `appwithai generate` runs. The eight modules beside it decide how a
column, a state or a step *looks*, never what it is. Adding a rule about a model
to any of them is the same mistake as adding sample-data logic to
`run-in-browser.js`, and has the same consequence: the page showing something the
generator would not.

- **The whole directory is vendored except `index.html`.** That one is authored
  here, because it carries the site's header, footer and prose. It differs from
  upstream's copy in one more way that matters: `data-awv-theme="dark"` on the
  root. The site serves one theme to everybody, so leaving the palette to
  `prefers-color-scheme` would put a white diagram on a near-black page for every
  reader whose machine is set to light.
- **`viewers.css` is scoped entirely to `.awv-root` and prefixed `awv-`**, the
  same arrangement `guide-demo.css` uses for chapter 09 and for the same reason.
  Its palette is the design tool's — a rule's Decision is amber in the generator
  and amber here — stated once as custom properties at the top. Change those, not
  the rules that use them.
- **It carries a second copy of the checker**, and reports the same verdict
  chapter 11 does. That is deliberate and it is one engine, not two: the same
  `language/checker.ts`, built by a different bundler entry. `scripts/check-spec.mjs`
  asserts `llms.txt` still names this page by its URL and that its files are served.
- **Watching a file needs the File System Access API**, so the button is hidden
  where it is missing rather than offered and broken. Opening and pasting work
  everywhere.
- **`llms.txt` §1 sends readers here** while a model is written and at delivery, to
  see the rules, workflows, roles and forms Mermaid draws as comments. A rename or a
  move breaks a walkthrough in the middle; `check-spec.mjs` is what notices.
- **Nothing is recorded here.** `model-viewer.js` still guards a `model_viewed`
  call behind `if (window.awTrack)`; with no `awTrack` defined it never runs. It
  is vendored, so leave it for upstream to remove.

## Vendored files

**`scripts/check-upstream.mjs` holds them to upstream, and CI runs it.** It fetches each straight copy
listed below from `app-with-ai-tanstack` (`main`, or `UPSTREAM_REF`) and fails on any byte of difference.
The protocol document once drifted here — this site's copy documented an exit code upstream's had dropped —
and nothing noticed. It is red while this site is ahead of upstream's `main`, so merge the upstream change first.

Everything under `assets/vendor/`, plus `assets/js/appwithai-*.js`, `assets/js/run-*.js`,
`guide/wasm-app/sw.js`, `guide/checker.js`, `guide/fixer.js` and `llms.txt` comes
from `businessappwithai/app-with-ai-tanstack`. Re-copy them rather than editing by hand.
Where each one comes from:

| Here | Upstream | Rebuilt upstream with |
|---|---|---|
| `guide/checker.js`, `guide/fixer.js` | `html/checker.js`, `html/fixer.js` | `bun run build:language-tools` |
| `assets/js/appwithai-wasm.js` | `html/assets/appwithai-wasm.js` | `bun run build:wasm-browser` |
| `assets/js/appwithai-fullstack.js` | `html/assets/appwithai-fullstack.js` | the same build |
| `assets/vendor/stack-templates.json` | `html/assets/stack-templates.json` (gitignored there) | `bun run build:stack-templates` |
| `guide/wasm-app/sw.js` | `html/wasm-app/sw.js` | — |
| `guide/models/crm.eml.mmd`, `guide/models/drug-discovery.eml.mmd`, `guide/models/investment-planning-wealth-management-system.eml.mmd` | `html/models/*.eml.mmd` | — |
| `guide/models/dance-studio.eml.mmd` | `language/examples/dance-studio.eml.mmd` | — |
| `guide/models/education-management-system.eml.mmd` | `docs/eml-sessions/education-management-system/education-management-system.mmd` | — |
| `guide/models/unified-education-management-system.eml.mmd` | `html/models/education-management-system.mmd` | — (169 entities; the 25-entity model above is a different one) |
| `guide/models/enterprise-sales-crm.eml.mmd` | `html/models/sales.mmd` | — (110 entities; not the same model as `crm.eml.mmd`) |
| `guide/models/enterprise-service-management-system.eml.mmd` | `html/models/service-management.mmd` | — (76 entities) |
| `guide/models/construction-enterprise-management.eml.mmd` | `html/models/construction-enterprise-management.mmd` | — (194 entities) |
| `guide/models/airport-management-system.eml.mmd` | `examples/airport-management-system.eml.mmd` | — |
| `llms.txt` and its six chunks | `website/llmtext/*.txt` | — |
| `viewers/*.js`, `viewers/viewers.css` | `website/viewers/*` | `bun run build:viewers` (for `eml-model.js` only) |

**`website/viewers/README.md` upstream is not vendored.** It documents the
viewers for that repository's readers; the nine files listed in the
`viewers/index.html` row below are the ones this site serves.

**Whether a run page needs re-vendoring is a date question, not a diff
question.** `assets/js/run-in-browser.js` and `run-real-stack.js` differ from
upstream by several hundred lines at any time, because the deltas below are
large (the storage dialog alone is one). Compare the date upstream last changed
`html/assets/run-*.js` with the date this site last re-vendored them: re-vendor,
and re-apply the deltas, only when upstream's is later. The five generator
artifacts and `viewers/eml-model.js` carry no deltas and are copied whenever upstream moves.

The five generator artifacts move together. Re-vendoring `checker.js` without
`appwithai-wasm.js` leaves chapter 11 disagreeing with chapter 09 about the same
model — they carry two copies of the same engine. The local deltas,
all deliberate and all commented at the point of change:

| File | Local change | Why |
|---|---|---|
| `assets/js/run-in-browser.js` | Probes `assets/vendor/pglite/` and mounts a re-export shim at the app's `vendor/pglite/index.js` | This site vendors PGlite, so no CDN is ever reached |
| `assets/js/run-real-stack.js` | Vendored API and template URLs; font restore; boot timeout; environment check | No third-party module host; a hang becomes a message |
| `assets/js/run-in-browser.js` | Imports `checkAndFix` from `../../guide/fixer.js`, not upstream's `../fixer.js` | The validators are published under `guide/` here; this module lives under `assets/js/` |
| `assets/js/run-real-stack.js` | The same import path | The same |
| `assets/js/run-in-browser.js` | The storage permission dialog — `askToReclaimStorage()` and `#storage-ask` | Site-only. See below |
| `assets/js/run-in-browser.js`, `assets/js/run-real-stack.js` | Five extra `BUILT_IN` entries — `hospital`, `dance`, `education`, `airport` and `shipping` | The site publishes eight models where upstream's pages offer three. `investment` is *not* a delta: it is in upstream's copy too |
| `assets/js/run-in-browser.js` | Any `BUILT_IN` key works as a URL hash, not only `#upload` | `try-it-yourself.html` links straight to a named example. An unknown hash falls back to the CRM |
| `assets/js/run-in-browser.js` | `overlay: false` in the `#download-stack` handler | The zip is unzipped and run under Docker against a real PostgreSQL. Upstream's pages have no zip download, so the option exists for this caller. See above |
| `assets/js/run-in-browser.js`, `assets/js/run-real-stack.js` | `?theme=dark` appended to the frame's URL | **This is the `data-awv-theme="dark"` problem again**, one directory over. The site serves one theme to everybody and the stage around the frame is near-black; a generated application follows the reader's machine, so on a light machine a light application rendered inside a dark page. A parent cannot reach into a frame, so the application reads `?theme=` as its *default* — a reader who picks a theme in the application's own control keeps it. Upstream honours it in the pre-paint script, so there is no flash |
| `assets/js/run-in-browser.js`, `assets/js/run-real-stack.js` | `freshTemplatesUrl()` — `stack-templates.json` is fetched with `cache: "no-cache"` and passed to `loadTemplates` as a `blob:` URL | A cached older JSON beside a newer `appwithai-fullstack.js` fails the zip with `ENOENT … /packages/generator/templates/…` for any template added since (seen with `version-conflict.ts`). Upstream's pages never hit it; this site's copy is cached by Pages |
| `viewers/index.html` | **Not vendored — authored here.** The site's header, footer and prose around the same viewer markup, plus `data-awv-theme="dark"` | Upstream's copy is a bare page for running the viewers without the site. The nine files beside it are straight copies |

`guide/wasm-app/sw.js` **is now a plain copy again.** It used to carry
`ignoreMethod: true` in `serve()`, because the Cache API matches GET only and
the generated application's HEAD probes were escaping to the network. Upstream
now matches on `request.url` rather than on the Request, which fixes that and
the Safari failure beside it — a `cache: "no-store"` request WebKit would not
match, which 404'd `app/schema.sys.sql` against a file the worker was holding.
Both properties are gone from the lookup, so there is nothing left to re-apply:
copy it straight.

## Analytics — Google Analytics, and nothing else

PostHog was removed (the vendored `assets/vendor/posthog/`, `assets/js/analytics.js`, every
`window.awTrack?.(…)` call and the session recordings). What remains is Google's tag, pasted
verbatim as the first element inside `<head>` on every HTML page, `guide/source/*` included —
those five are generated, so the tag also lives in the `page` and `index` templates of
`scripts/build-validator-source-page.mjs`, or `--check` fails.

- **It is third-party script on every page.** That ends the old claims that chapter 09 reaches
  no other host and that GPC, Do Not Track and `?analytics=off` switch measurement off —
  Google's tag reads none of them. `privacy.html` says so, and says how to block it instead.
  Any new claim of "no request leaves this page" has to carve the tag out.
- **Re-vendoring** `run-in-browser.js` from upstream brings back its `awTrack` lines; they
  are inert without a definition, but strip them again to keep the delta list honest.
- **Do not add a custom event** without adding it to `privacy.html`.

## `llms.txt` — the one protocol document

**Shape: a ~1k-token controller plus six lazy-loaded chunks.** `llms.txt` holds the
MUST rules, the load order, the validate commands, the stop conditions and the
output contract, and names each chunk by its full URL — `working-session.txt`,
`eml-syntax.txt`, `eml-dictionary.txt`, `eml-reporting.txt`, `checker-rules.txt`,
`enhancement-examples.txt` — which a model fetches only when a step needs it. All
seven are vendored byte for byte from `website/llmtext/` upstream and listed in
`scripts/check-upstream.mjs`. `check-spec.mjs` reads them as one document;
`assistant.js` sends all of them in its single request (it cannot fetch mid-run).
Where the text below says "`llms.txt`" for a section (§1.1, §3.7, §8.4…), the
section lives in the chunk named in each chunk's header map.

There is **one** published protocol document, `llms.txt`, at
`https://www.appwithai.org/llms.txt`. It is `.txt` and not `.md` on purpose: GitHub Pages types
`.md` as `text/markdown`, which ChatGPT's web reader refuses with `400 Unsupported content-type`,
so there is no `llms.md`. The four documents it replaced (`llms-full.txt`, `llmdetailed.txt` and the
two enhancement editions) and the deriver that built them are deleted, and `check-spec.mjs` fails if
any of them comes back.

**New or change is decided by one fact: did the user give a `.mmd`?** §1 runs as
a working session (modelled on gstack's `/office-hours`): the mode, then the pace — *walk me
through it* (gated, one decision at a time) or *just build it* (one pass) — then
the forcing questions, premises (Gate A), two rosters, minimal and complete (Gate
B), an Application Dictionary dossier per entity including its form layout (Gate
C), behaviour (Gate D), write, validate, audit, review, deliver. Everything the
enhancement editions existed for is in it: ask for the file, never reconstruct a
model from memory, inventory before editing, hand back the whole file, and prove
nothing was lost with a before-and-after table.

**It is vendored, byte for byte, from `website/llmtext/llms.txt` in
`businessappwithai/app-with-ai-tanstack`.** Edit it there, where
`bun run test:llmtext` holds it to the real checker, and copy it here. The notes in
the next section say what each part of it is for.

**§3.7 is the Application Dictionary, and the form layout is mandatory.** Every
entity's form is headed sections of two-column rows, declared with `%%section`
(`EML170`–`EML177`); `EML170`, `EML172` and `EML177` are dictionary-completeness
codes beside the original six, so the audit is **twenty-three** checks and every
published model scores `23 passed, 0 failed`. A bare ERD fails it ten ways.

**`scripts/check-spec.mjs` holds it**: sections 1–5 audit its language against
`guide/checker.js` and its seven fenced examples (each 0 errors, 0 warnings, help
and layout included); section 6 its tooling claims; section 7 the mode rules by
their wording, and that no other protocol file exists; section 8 the host.
`website-e2e.mjs` §7 holds the one prompt on `try-it-yourself.html`, and §8 that
`assistant.html` runs `llms.txt` in one pass.

## What the published checker hands back

`guide/checker.js` and `guide/fixer.js` now return, and print, the context needed
to act on a diagnostic: the code, the line, **the text of that line**, and the
repair — followed by steps derived from the run itself.

```
error:18 [EML144] %%field "Order.status" references undeclared enum "MissingEnum".
  18 │ %%field Order.status enum: MissingEnum
     └ fix: Add  %%enum MissingEnum: value1, value2  before the erDiagram block.
```

A line number alone makes the reader count lines, and the reader here is usually
a language model holding the document in a context window rather than open in an
editor. It miscounts, edits the wrong line, and reports a fix that was never
applied.

**None of this is authored here.** It is `language/browser/checker.entry.ts` and
`fixer.entry.ts` in `app-with-ai-tanstack`, rebuilt with `bun run
build:language-tools` and `bun run build:viewers`. Three files move together when
it changes — `guide/checker.js`, `guide/fixer.js` and `viewers/eml-model.js`,
which bundles the same checker entry — and chapter 11, chapter 09 and the viewers
will otherwise disagree about the same model.

Two properties worth not breaking when re-vendoring:

- **The verdict is still the final line.** The steps sit between the diagnostics
  and the verdict. `check-spec.mjs` reads the runner's last line, and §8.2 tells
  readers to do the same.
- **`formatReport` output is multi-line per diagnostic now.** `validator.js`
  renders it inside a `<pre>`, so it needs nothing; anything that assumed one
  line per issue does.

## The published host is written in full — `https://www.appwithai.org`

Every mention of the host in the protocol document is the absolute URL,
scheme and `www.` included. This is not a style preference. A model following
the specification reported a failed validator fetch as

```
Validator retrieval failed for [www.appwithai.org](https://www.appwithai.org)
and appwithai.org: container requests returned DNS-resolution failures
```

— a Markdown link whose *text* is a bare host, beside a second bare host. The
documents taught it that: they named the host without a scheme in prose, and the
copies in the product repositories used the apex for most URLs while the
published ones used `www`. Three things follow, and each has been seen:

- **A bare host is not a URL.** A runtime handed `appwithai.org/guide/checker.js`
  either refuses it or guesses a scheme.
- **A Markdown link around a bare host is worse, because it looks right.** These
  files are read by language models, not rendered — the link text is what gets
  parsed out and resolved.
- **The apex is not canonical.** It serves the same files and redirects, but an
  environment that resolves one and not the other is common.

The rule lives in each document's validation section and says all of this, plus
how to report a failure: name the exact request and the exact error, not a
prettified version of the host.

**`check-spec.mjs` §8 holds it**, over `llms.txt` and over `index.html`
and `try-it-yourself.html`; `llmtext-claims.ts` upstream holds the copies where
they are authored. Two details of that check are load-bearing:

- **It strips the canonical form before scanning**, rather than filtering lines
  that contain it. A naive `grep -v https://www.appwithai.org` passes a line that
  holds a good URL *and* a bare host — which is exactly the line that survived
  the first sweep of this work, in the enhancement header, and was caught only
  once the check existed.
- **It holds the counter-examples out of the scan and then asserts they are
  still there.** The rule teaches by showing what not to write; a checker that
  "corrects" those three lines leaves three bullets all displaying the right URL
  and explaining nothing.

**Where the rule is inserted depends on the document's shape**, and getting it
wrong is silent. In the language-only edition the validation section is §8; in
the product repositories' system edition it is §3.6. The paragraph naming
`--base` sits inside the *authoring protocol* there — which the enhancement
edition replaces wholesale — so anchoring on it put the rule in the two bases and
in neither of their companions, with every other check still green.
`llmtext-claims.ts` is what noticed.

## What `llms.txt` says, section by section

These notes describe `llms.txt`, from §2 on.
`llms.txt` is the EML language and nothing else, because the only thing a language model has to produce
is a model file.

- **§1 is the working-session protocol** — one procedure for "build me an app for X" and "change my model".
  Both prompt blocks (the home page and `try-it-yourself.html`) quote that section number.
- **§1.0 states the deliverable**, and it is there for one reason: the observed failure is a model
  answering with an *enhanced specification* — headings, entity glossary, lifecycle prose — and never
  writing the Mermaid. The checker scores such a document `EML004`, *empty document*. §1.0 (the
  deliverable), §1.2 (the file contract: opens on a `%%` line, every line Mermaid or a `%%`
  directive), §1.3 (validate the file's bytes, and what `EML004` really means) and §10 (the checklist)
  all carry that rule. Do not soften them back into "the first output is not Mermaid".
- **§1.0 also says exactly one file leaves the model's hands**, and §1.4 says what a surface that can
  only produce a document must do instead — open the document with the model in its first fenced
  block. That is there because the failure recurred with a *second* model that had plainly written a
  model and still handed over only the prose about it. Two files means the reader opens the wrong one.
- **Four places mirror §1 and change together**: `guide/11-check-a-model.html#protocol`, the home
  page's prompt block, the three "Try It Yourself" cards, and `try-it-yourself.html`.
- **§5.2 is the record lifecycle, and a person moves a record with an action button.**
  Every record goes Draft → its status flow → Final. A save puts it in Draft and runs
  its rules and workflows; accepted, it moves to the flow's first status (or to Final
  when the entity has no flow); refused, it goes to Error with the reason and stays
  editable. From there it moves only by **action buttons**, one per edge the diagram
  draws out of its current status; every end state is Final and locked, and Reopen
  takes it back to Draft. `%%rbac role:… on E.<event>` gives a move to roles (`on
  E.from->to` for an unlabelled edge, `on E.reopen` for Reopen); a move no line names
  is open to anyone who may update (`EML511`, an info — which is why several
  published models carry more notes than they used to). The state field is never
  typed: a save that changes it is refused with **403 `STATE_FIELD_SYSTEM_MANAGED`**,
  and the form shows it read-only in the header beside the buttons. `final` and
  `error` are reserved state names (`EML509`); the old move pattern — a rule plus one
  saga per state — is `EML512`, auto-fixed, which is why every published model's saga
  and rule counts fell (about 600 sagas and 134 rules removed upstream in
  app-with-ai-tanstack#221); a saga writing an undrawn state is `EML508`, a
  `%%section` row placing the state field `EML178`. `EML215` and `EML507` are
  retired. `check-spec.mjs` §9–10 hold the diagnostics; the runtime (the
  transition routes, the Final lock, the buttons) is upstream's and checked there.
- **§6 is access control, and it carries the functional-role rule** — name the roles a
  business has, then give every entity a `%%rbac … .read` directive naming the roles
  that work with it. `read` is the only operation that changes what a role *sees*;
  every other one merely refuses a write. §1.1 gained a sixth heading for it, §10 a
  checklist item, and the worked example in §9 declares roles of its own so the spec
  follows its own rule.
- **§3.7 is the Application Dictionary**, and it is there because a model could check clean and still
  generate an application full of text boxes. The generated app is metadata-driven: `sys_table`,
  `sys_column`, `sys_reference`, `sys_ref_list` and the rest are derived from the ERD, and the column's
  *reference type* decides the control. Two mistakes downgrade a column to `String` — a reference column
  without the `FK` modifier (both generators require `isForeignKey` **and** a name ending `_id`/`_by` for
  `Table Direct`), and an enumerated column with no `%%field … enum:` binding. §3.7 also carries the help
  contract: `%%field <E>.<c> help:` and `%%entity <E> help:` are compiled into `sys_column.description`
  and `sys_table.description`, and they are the only help the generated application has — **and the
  whole of the manual it generates**, which is why §3.7 now asks for help on every column rather than
  only the ambiguous ones. Both are diagnostics now,
  `EML119` and `EML146`, added upstream in `businessappwithai/app-with-ai-tanstack` and vendored here
  with the checker. Six more joined them, and they are the ones that police the two halves of a model
  nothing used to check: **`EML149`** (info) names an entity shaped like a line item that declares no
  `%%entity … parent:`, **`EML150`** reports a declared child still named in a `%%category`,
  **`EML151`-`EML153`** report help that restates its own name, an entity with none and columns with
  none, and **`EML154`** reports a `%%category` with no `name:` key — which the parser skips entirely,
  so the grouping is silently lost. `EML151` is the one worth knowing about: coverage can be complete
  and the help still worthless, and the wealth-management model carried 699 lines of
  `Household id for HouseholdMember.` before it was rewritten. `EML223` reports the third member of the
  first family, a `%%guard role:… on …` line — the
  retired spelling of `%%rbac` — which parses and restricts nothing. `scripts/check-spec.mjs` asserts the
  derivation table against `appwithai-wasm.js` and asserts that the three codes fire;
  `guide/audit-model.mjs` keeps its own checks for the two downgrades, so a delivery is audited even
  where an older checker is vendored.
- **Six of those codes are mandatory, and §3.7 now says so in a table.** `EML119`, `EML146`,
  `EML151`, `EML152`, `EML153` and `EML154` are the ones that leave the dictionary recording less
  than the model knows, and `audit-model.mjs` fails while any stands. They are *warnings* only
  because the generator does not refuse them — which is the whole difficulty, because the published
  checker used to close a run with "clearing the N warnings is optional" and a verdict reading
  "notes and warnings are advisory". A language model reads the report last and acts on that
  sentence, so the document said mandatory and the tooling said optional about the same six codes.
  `checker.entry.ts` upstream names them in both lines now; §3.7 carries the same table, and the
  six-habits summary no longer says "every column **that needs explaining**", which was the same
  softening inside the document that §10 item 10 already contradicted.
- **§3.7 describes the window/tab/field layer, and says it is derived.** There is no directive that
  places a field on a screen: each entity becomes one window with one tab, and each column a field
  on it in declared order. So the only things a model controls there are the column order and the
  labels and help — worth stating, because the alternative is a reader looking for the directive
  that does not exist. The generated manual prints that layer per entity now (upstream
  `manual/index.ts`), which is what the paragraph about the manual promises.
- **§3.7 also carries the display value** — what a reference shows in place of its uuid. The dictionary
  derives it from `sys_column.is_identifier`: a `name`-ish column, else `first_name` + `last_name`, else
  a `code`, else — for a **join entity**, two or more `FK` columns and no name of its own — its first two
  parents resolved through *their* labels (`Spring Promo — Omar Kowalski`), else the first text column,
  else the uuid. The key is never an identifier. Only the first two parents, only one level deep, and
  names of one record join with a space while two records join with an em dash. `check-spec.mjs` asserts
  all of it against `appwithai-wasm.js`, so the table in §3.7 is a checked promise rather than prose.
- **`%%report` is documented here now, and the published checker validates it.**
  The twelve models under `guide/models/` carry about 4,400 of them between them, and for a
  while the directive was in none of the specifications this site publishes and in
  neither of its checkers — a reader who opened a model found lines the protocol
  never defined, and an author who added their own got a clean result from a checker
  that was ignoring them. The directive is in `appwithai-language.json` upstream as
  `validated`, the checker emits `EML290`-`EML296` for it, and `guide/checker.js`
  carries that. **It is validated here and compiled elsewhere** — no generator in
  `app-with-ai-tanstack` reads a report; `reporting-pack.ts` in
  `app-and-report-with-ai-tanstack` is what turns one into a saved query, a report
  and a chart. What the checker cannot do is tell you a column name is wrong, and
  that is what `check-reporting-pack.ts` does against a real PostgreSQL.
- **§7.1 is the reporting application** — what Enterprise Reporting makes of the same
  model: the three surfaces (orchestrator, deployable zip, browser preview), the table of
  what each declaration yields in the pack, what a gap in the model costs there, and the
  two sign-ins. Its figures are `buildReportingPack`'s on the CRM model (133 queries,
  116 reports, 84 charts, nine roles); the system editions carry the same section as
  §5.8. Both enhancement protocols follow an edit into it and report what it gains or
  loses — that table lives in `scripts/llmtext/protocol-*.md`, so it reaches every
  repository's enhancement editions.
- **§8 is the checker contract**, and the URLs in it are the ones `guide/checker.js` and
  `guide/fixer.js` are actually published at. **`formatReport` prints the diagnostics first and the
  verdict last** — `OK — 0 errors, 0 warnings, 2 notes (EML 1.2.0)` — so the final line of a run is
  always its outcome. It used to lead with the verdict, which made the last line of a *passing* run
  whichever diagnostic sorted last; an `info` has the same shape as an error, so a clean run read as a
  failed one. §8.2 tells the reader to read that line rather than the diagnostic above it.
- **Every fenced `mermaid` example in it is a complete model that the checker accepts with zero errors
  and zero warnings.** That claim is made in the file's own header, so it has to stay true.
- **Verify after every edit with `node scripts/check-spec.mjs`.** It extracts each fenced `mermaid`
  block and runs it through `guide/checker.js`, then re-tests the claims the prose makes — every type
  alias, modifier, cardinality operator, hook type, action type, step contract, `%%meta` key and
  state-machine code — against the same engine. It exits non-zero on any contradiction, and it is how
  the §5.3 step table and the §5.2 enum codes were found to be wrong. No dependencies; Node only.
- **`node guide/check-model.mjs <file.mmd>`** is the published runner: §1.3's three passes and the
  checker's own report, exit 0/1/2. It is what §8.4 tells a language model to `curl`.
- **`node guide/audit-model.mjs <file.mmd>`** is the published audit: the mechanical half of §1.2's
  file contract and §10's checklist — shape, keys, the `FK` modifier, enum bindings, state machines,
  `%%action`/`%%hook`/saga/`%%rbac` presence, help that says something, line-item placement, and the
  three checker passes over its own bytes. Twenty-two checks; §8.5 documents it, and `check-spec.mjs`
  pins the figure §8.5 quotes to a real run — so adding or dropping a check fails CI rather than
  leaving the spec quoting a number nothing produces. All eight published models score 23/23, and
  `tests.yml` asserts that on every one.
- **`node scripts/check-model.mjs <file.mmd>`** is the same audit, forwarded, for a run inside a
  checkout.

**On the published domain — `www.appwithai.org` is canonical, and it took a DNS change to get there.**

The specification quotes the validators as `https://www.appwithai.org/guide/checker.js`, and
`guide/check-model.mjs` carries `PUBLISHED = ["https://www.appwithai.org/guide/"]`. The apex serves
the same files and is what the root `CNAME` pins; `www` is the form to write.

**It was not always safe to write it, and that is the whole history of this section.** For a long
while every published URL named `www.appwithai.org` while `www` was a DNS record onto the *apex*
rather than a delegation to the Pages host. It resolved, it reached GitHub's edge, and Pages served
it a certificate naming only the apex — so every client refused with
`net::ERR_CERT_COMMON_NAME_INVALID`. A language model told to `import` or `curl` that URL got a TLS
failure, concluded the published checker was unavailable, and reported its validation state as "not
determinable". That happened repeatedly, and it is why the URLs were moved to the apex mid-session
and a tree-wide guard was added forbidding the `www.` spelling.

**The DNS record is now `www CNAME businessappwithai.github.io.`** and Pages has issued a
certificate covering `www` — `CN=*.appwithai.org`, with `www.appwithai.org` in the SAN. So the
guard's premise is false, and the guard named that exact condition for its own deletion. It is gone
rather than widened, and `www` is the spelling every published URL uses.

**What `www` does *not* do is serve directly.** This paragraph said it did, "confirmed in a
browser", and that is no longer true — Pages answers it with a 301 to the apex:

```
$ curl -sI https://www.appwithai.org/guide/checker.js
HTTP/2 301
location: https://appwithai.org/guide/checker.js

$ curl -sI https://appwithai.org/guide/checker.js
HTTP/2 200
content-type: application/javascript; charset=utf-8
```

**That is a working configuration, not a regression, and the distinction is the whole point of the
episode above.** The failure that cost real time was a *certificate* failure: `www` had no
certificate, so the connection was refused before any HTTP response existed and there was nothing to
follow. A 301 is the opposite case — the handshake succeeds, the response arrives, and `fetch`,
`import()` and `curl -L` all follow it to the same bytes. Verified: the published `checker.js`
fetches to 200 through `www`.

So the canonical form stays `https://www.appwithai.org`, and §8 of `check-spec.mjs` still holds
every document to it. **Do not "fix" this by sweeping the documents to the apex** — the URLs work,
and that sweep is the one this file documents two substitution traps for. Keep the claim accurate
instead: `www` is canonical, carries a certificate, and redirects to the apex.

```
www   CNAME   businessappwithai.github.io.     # NOT a record onto the apex
@     A       185.199.108.153 .109 .110 .111
```

Three things worth keeping from the episode, because each cost real time:

- **DNS resolving is not the site answering.** Diagnosed from a sandbox with no egress, resolution
  looked like proof both hosts were fine; it was proof of nothing. Only a real client sees a
  certificate, which is why the browser check was the gate for switching back.
- **A `www` record must point at the Pages host, not at the apex.** Pointing it at the apex reaches
  the edge with a hostname Pages has issued nothing for. That is the mistake, and it is invisible to
  `dig`.
- **`check-spec.mjs` section 8 is what survives.** The tree-wide spelling guard is gone; section 8
  still holds every document to the canonical form and to the three spellings that fail — a bare
  host, a Markdown link whose text is a bare host, and a host without a scheme. Those fail
  regardless of which hostname is canonical, which is why that check outlived the other one.

So the page never trusts the literal either: every URL it shows carries a `data-url` attribute, and
`main.js` (or `validator.js` under `guide/`) resolves it against `window.location`, so the text
always names the host that is actually answering. The literal in the source is only what a reader
sees before that runs — and what a language model reading the raw file takes at face value, which is
why the literal has to be right too. Keep that mechanism if you edit those URLs.

**Two substitution traps, both hit here, both worth knowing before any host-wide rewrite.** A sweep
of `https://<old>` → `https://<new>` changes the links and leaves the *prose around* them saying what
it said before:

- A bullet contrasting two hosts becomes the same URL twice — *"`https://X/…` serves the same files,
  but `https://X/…` is canonical"* — which reads as nonsense and says nothing. Rewrite contrast
  passages by hand, and keep the URL that must *not* move behind a sentinel the sweep cannot see.
- A headline can end up contradicting its own example: *"scheme included, `www.` included"* above a
  URL with no `www.`. Both of these shipped briefly, in both directions.

And the same ordering trap twice: targeted replacements must run **before** the generic sweep, or the
sweep rewrites the text they were about to match; and escaped-regex forms
(`https:\/\/appwithai\.org` inside a `.mjs`) contain no plain literal, so a sweep silently misses
them and a check ends up stripping the wrong host.

**`guide/check-model-standalone.mjs` — the whole checker as one file.** Built by
`scripts/build-standalone-checker.mjs`, which brotli-compresses `checker.js`,
`fixer.js`, `check-model.mjs` and `audit-model.mjs` and embeds them base64. On
run it inflates them into a temp directory and **executes the published runner**
against them with `--base <tmpdir>`, forwarding argv and the exit code; `--audit`
picks the second runner. It reimplements nothing: the three passes, the
twenty-three checks, the diagnostics and the 0/1/2 exit codes are the published
ones because they are the published code.

**This section was lost once and is restored here.** It shipped with the
one-file build in #90; #91 branched before that and its rewrite of this part of
the file wrote back a copy without it, so a squash merge dropped a section
nothing about the hostname work had any reason to touch. Worth knowing as a
shape rather than as an incident: a long-lived branch that rewrites a *region*
of a document silently reverts whatever else landed in that region.

It exists for one case, and it is worth stating so nobody reaches for it
otherwise: **a shell that resolves no host, whose only channel in is text
somebody pastes.** 433KB across four files does not go through that; 143KB in
one file does. The published files are *smaller apart than this is together*,
so every ladder rung that names it says to prefer them whenever anything can
fetch.

Three checks hold it, all in `tests.yml`, and they answer different questions:

- **`--check`** fails when the embedded payloads no longer match the files
  beside them. Re-vendoring `checker.js` without rebuilding this would publish
  one file disagreeing with the four next to it, and nothing about the page
  would look wrong. Verified non-vacuous by appending a line to `checker.js` and
  watching it fail.
- **A standalone run**, in a directory holding nothing else, whose `--quiet`
  output must equal the three-file runner's on the same model, and which must
  exit non-zero on a document that is prose rather than a model. "Up to date" is
  not "works": the first check would pass just as happily on a payload that
  inflates to nothing.
- **The same run under `--audit`**, diffed against `audit-model.mjs` on the same
  model, and non-zero on the prose document. Embedding a second runner that is
  never executed is exactly the defect the check above exists to catch, one file
  along.

**`guide/source/` — the validators carried inside pages.** A fetch layer that
reads `text/html` and refuses `application/javascript` reports the module as
*inaccessible* while the same host serves it pages without complaint, which
reads as the site being broken. Observed from one runtime on all three files at
once. So each module is published inside a page as well:
`guide/source/checker.js.html` and its three siblings, plus an index.

**The payload is base64, and that is the whole design.** Escaped source in a
`<pre>` looks simpler and is the wrong choice: a markdown-converting fetcher can
drop a blank line or collapse an indent, the result still *looks* like
JavaScript, and the checker it produces is subtly not the published one. Base64
carries no HTML-special character, ignores whitespace — so a reflow, a wrap or a
Markdown conversion cannot corrupt it — and either decodes to the exact bytes or
fails loudly. Each page also prints the **SHA-256 of the real file**, so whoever
reassembles it can prove they have the published bytes rather than assume it.

Two checks hold it, both in `tests.yml`, and as with the one-file build they
answer different questions:

- **`build-validator-source-page.mjs --check`** fails when a page no longer
  matches the file it carries. Re-vendoring `checker.js` without rebuilding
  these would publish a page handing somebody a stale checker.
- **`check-validator-source-pages.mjs`** decodes each page the way a reader
  would, compares against the published file, checks the SHA the page prints,
  and then **runs the reconstructed checker and audit** in a directory holding
  nothing else. "Current" is not "recoverable": the first check would pass on a
  page whose base64 decodes to nothing.

Both were verified non-vacuous. Appending one byte to `checker.js` fails the
first and the byte comparison in the second; dropping four characters from one
base64 block fails the hash **and** breaks the run — `fixer.js` cannot import a
truncated `checker.js`, so the runner falls through to the network path. That
cascade is the point: a silently corrupted copy would otherwise produce
confident, wrong counts.

**It is a transport of last resort and every page says so**, naming the direct
URL first. `check-model-standalone.mjs` remains the better answer when nothing
can fetch at all; this is for the case where pages can be read and files cannot.
The one-file build is deliberately *not* carried here — a base64 of a base64
payload is 190KB of nothing.

**A fetch of those URLs failing is still not always the site's fault.** A sandbox with no egress
looks identical from the inside: DNS resolves and every CONNECT is refused. That case is what
`guide/check-model.mjs` is for — it looks for `checker.js` and `fixer.js` *beside itself* before it
tries the network, so `node guide/check-model.mjs <model.mmd>` performs §1.3's three passes and
exits 0/1/2 with no network at all. An unreachable site is not an unreachable checker, and "could
not determine" is not a verdict the tooling forces on anyone.

## The worked examples

`llms.txt` §1 — the interactive authoring protocol these two models were built
through — is now `llms.txt` §1, whose *walk me through it* pace is the same gated walkthrough.

- **`guide/models/dance-studio.eml.mmd` is §1's worked example.** The section walks a
  booking business end to end and holds the model it builds to a standard — help text on
  every entity and every column, one `%%rbac … .read` per entity, every state backed by a
  declared `%%enum` — so the model is the evidence the standard is reachable. Nine
  entities, two state machines, one saga (it promotes a waitlisted member; the
  moves are action buttons now), 26 `%%rbac` lines (every move granted); 0 errors, 0 warnings, no notes, and 23/23 under `guide/audit-model.mjs`.
  The hospital model scores 23/23 as well, and is the larger worked example: **88
  entities, 1100 columns, 132 enums, 51 state machines, one saga, 3 rules, one hook
  and 355 access rules across 30 roles** (every move granted by name), 0 errors and 0 warnings (21 notes:
  EML502 references with no parent entity, and one EML155 line item of a line item). Its keys are `string id PK`
  (they were `string <entity>_id PK FK`, which `EML104` now reports), and its 51 machines draw named branches
  rather than one unlabelled chain each. It carries 595 `%%report` directives, all derived from its structure, and 300 `%%dashboard` lines. It is held
  byte for byte to `examples/hospital-management-system.mmd` upstream. **Run the scorer on a model before
  publishing it**, not only the checker: a model can be 0/0 and still be missing half the
  language.

  **Its rules were rewritten once, late, and the reason is worth knowing before editing
  any model's `%%action` lines.** The generated `bus.service.ts` runs the `beforeCreate` /
  `beforeUpdate` hooks and only then `enforceBusinessRules(tableName, data, action)` — so
  a rule is evaluated against **the record being written and nothing else**, exactly as
  `ruleNodes.actions.whenForm` in `appwithai-language.json` says. A condition naming a
  parent's column or a count of children is undefined at evaluation, the comparison is
  false, and the rule silently never fires: seeded, visible in the admin screen, drawn by
  the viewer, and inert. Sixteen of this model's actions were written that way. The fix
  is the order the generated service already implies — **a handler resolves, the rule
  decides and acts**: a `%%hook` puts the fact on the row, and the rule reads it as an
  ordinary column.
  Dance studio comes from
  `language/examples/` upstream, **not** `html/models/`, so the
  byte-parity rule that binds `crm` and `drug-discovery` does not apply to it — keep it in
  step with `language/examples/dance-studio.eml.mmd` instead.
- **`guide/models/airport-management-system.eml.mmd` — `#airport`.** An airport in 23 entities, 12 state
  machines, one saga, 13 rules, 10 hooks, **137 access restrictions across 8 roles** and 102 `%%report`
  directives; checker 0 errors and 0 warnings, 23/23 under the audit. Held to
  `examples/airport-management-system.eml.mmd` upstream, where a full application generated from it with
  the `appwithai` CLI was migrated, seeded and driven before it was published here. Its cards state those
  figures as digits, which is what `website-e2e.mjs` measures them against.
- Every published model lays out every form with `%%section` — headed sections of
  two-column rows. Re-vendor them from upstream rather than editing them here.

## Reporting minimums — every role, every published model

Every role a model declares in `%%rbac` needs at least **50 charted `%%report` directives it can run** and
at least **10 `%%dashboard` lines of three or more reports**. The checker reports a shortfall as `EML298`
(reports) and `EML299` (dashboards); both are warnings, so `check-model.mjs` still exits 0, and the
closing line names them as reporting coverage gaps. What stops a delivery is the audit: its
"three checker passes clean" check fails on any warning. `tests.yml` holds that with a finished model
stripped of its reports.

- **All twelve published models meet it**, and `website-e2e.mjs` states their `%%report` counts from the
  reader, so a page that goes stale fails. The counts on `try-it-yourself.html` and chapter 09 are the
  models' totals, authored and derived together.
- **Most of the reports are derived, not authored.** Upstream a script wrote them from each model's own
  structure (lifecycles, enumerated columns, dates, yes/no flags, measures, parents, optional fields), so
  each entity has a few and the narrowest role clears 56. They are generic by design; the hand-written ones
  in each model are the real questions. Each model's header says which is which.
- **A few roles had their read lists widened** to reach the minimum (investment: two finance roles; sales:
  `compliance_officer`; hospital: `medical_director`; unified education: `partner`; construction: five
  roles). Read only; the upstream PRs list every table.
- **A dashboard or a report title is used once** (`EML297` for dashboards, `EML292` for reports, trimmed and
  case-insensitive). The reporting platform upserts by title, so two sharing one collapse into one row and the
  pack is refused; the checker held only the name until this was added.
- **SonarCloud's duplication gate fails on any change that re-vendors the bundles**, because `checker.js`,
  `fixer.js`, `appwithai-wasm.js`, `appwithai-fullstack.js` and `viewers/eml-model.js` inline the same checker.
  Excluding them is a SonarCloud project setting (Administration → Analysis Scope → Duplications); a
  `sonar-project.properties` in the repository is not read by the PR analysis.
- **`check-spec.mjs` ignores `EML298`/`EML299` in the specification's own examples and probes.** They are
  short on purpose and cannot hold 50 reports; upstream holds them to "no help or layout gaps" for the
  same reason. The published models are held to the minimums by the audit, not by that script.
- **The chapter-09 figures moved with the model:** the CRM pack holds 179 reports and offers the Support
  Agent 76 of them. They come from `buildReportingPack` through the vendored bundle, not from this site.

## CI/CD Pipeline

Two workflows. `tests.yml` gates a pull request when this folder is a repository root (the root `ci.yml` runs the same checks here); `.github/workflows/website-pages.yml` at the repository root deploys `main`.

### `.github/workflows/tests.yml` — the checks

Node only, no install step, because this repository has no `package.json` and
the scripts it runs have no dependencies.

| Step | What it holds |
|---|---|
| `node scripts/check-spec.mjs` | `llms.txt`'s fenced examples and its claims, against the published checker — plus its tooling claims, the new-or-change rules by their wording, and that the four retired files are stubs |
| `node guide/check-model.mjs` on each model | every published model, through the runner §8.4 tells a language model to use |
| `node guide/audit-model.mjs` on each model | the same eight, through the **checklist audit** — every one scores 23/23, because every published model is meant to be a worked example |
| the audit on a bare ERD | it has to still bite. A single entity with a free-text status passes `check-model.mjs` with exit 0 and must fail the audit, or a vendored checker that stopped emitting `EML151`-`EML153` would leave the scorer silently toothless |
| `node scripts/build-validator-source-page.mjs --check` | the page-carried copies of the validators still match the files they carry |
| `node scripts/check-validator-source-pages.mjs` | …and still decode back to those bytes, hash correctly, and *run* |
| `node scripts/website-e2e.mjs` | **the website end-to-end tests** — see below, now including §8, the Model Assistant's promises about the key and the protocol |

**`scripts/website-e2e.mjs` exists because three defects reached the live site,
all of the same shape.** A page described a model it no longer matched
(`try-it-yourself.html` claimed the hospital model had 28 entities, nine state
machines and 87 access restrictions; it has 30, ten and 132 — and three guide
chapters repeated it), and a vendored bundle fell behind the generator
(`appwithai-fullstack.js` predated the acronym fix, so the deployable zip named
a table `bus_k_y_c_record` while every reader of the same model called it
`bus_kyc_record` — the application built, ran and answered, and only a query
written in the model's own words found it).

It asserts nothing by hand. Every figure is measured with **`viewers/eml-model.js`**,
the generator's own reader that this site already vendors, so a disagreement
means the page is stale rather than that the test counts differently. Five
groups:

1. every published model still checks clean through `guide/checker.js`;
2. every figure any page states about a model equals the model's — entities,
   state machines, sagas, rules, hooks, roles, access restrictions and
   `%%report` directives, across `try-it-yourself.html` and guide chapters 09,
   10 and 11;
3. every example a page offers is one chapter 09 can actually select, and every
   `BUILT_IN` key has a card — the two lists cannot drift apart;
4. every published model explains itself and puts its line items where they
   belong — no `EML151`/`EML152`/`EML153` (help that restates its own name, an
   entity with none, columns with none), no `EML150` (a line item still named in
   a `%%category`), no `EML154` (a `%%category` with no `name:`, which the parser
   drops silently). None of these would show up as a wrong figure: a model can be
   re-vendored with complete coverage and worthless help, or having lost a
   `parent:` directive, and every page still renders correctly;
5. the vendored bundles still behave: an entity whose name begins with an
   acronym resolves to `bus_kyc_record`, and `checker.js` and `eml-model.js`
   report one language version;
6. **the reporting application the deployable archive carries.** It generates
   the whole thing from `appwithai-fullstack.js` — the byte this site serves,
   not the generator upstream — and holds chapter 09's reporting figures to the
   pack that comes out: the tables a role reads, the reports it is offered, one
   reporting role per declared role, and that every table the pack's SQL names
   is one the generated migration creates. It is the slow group, and it says so
   and skips itself when `stack-templates.json` is absent rather than passing
   without running.
7. **the four prompts on `try-it-yourself.html`.** Each pair is identical below
   its first line, each first line names the document and section it should, and
   every document the four name is one this site actually serves. Both
   enhancement prompts are held to attaching the user's model and asking for the
   whole file back. The claim was written on the page and read by nothing: the
   two halves of a pair are four hundred lines apart in the source.


**"Roles" means the roles the model declares.** `readModel().stats.roles` is two
higher — it adds the generated `administrator` and `user` that no model writes —
and counting names in `%%rbac` lines is wrong in the other direction, because
some models name `administrator` there and some do not, so that number silently
means something different per model. The test counts the roles the reader marks
`Declared by %%rbac`. Getting this wrong is not hypothetical: the CRM, hospital
and wealth-management cards each overstated by one until the test was written.

Run it locally with `node scripts/website-e2e.mjs`, or `--verbose` to print
every assertion rather than only failures.

### `.github/workflows/website-pages.yml` (repository root) — the deploy

```yaml
# .github/workflows/website-pages.yml
Trigger: push to main touching website/ only (or manual dispatch)
Runner:  ubuntu-latest
Steps:
  1. actions/checkout@v4, Bun 1.5.0, Node 22
  2. bun scripts/sync-common.ts            (the guide's models and the generator bundles)
  3. bun install + bun run build in website/, then scripts/check-build.mjs
  4. actions/configure-pages@v5, actions/upload-pages-artifact@v3  (uploads website/build)
  5. actions/deploy-pages@v4
```

Concurrency is `group: pages` with **`cancel-in-progress: false`** — a running deploy
is allowed to finish, and only the most recent queued run follows it. A merge therefore
takes a minute or two to appear; that is the workflow behaving correctly, not a stuck
deploy.

## Product Context

**AppWithAI** generates full-stack business applications from natural language descriptions using a multi-agent AI pipeline:

1. Domain Analysis Agent
2. Entity & Relationship Agents
3. Human-in-the-Loop Review (critical gate)
4. ERD Design Agent
5. Application Dictionary Generator
6. Code Generation Engine

**Generated app tech stacks offered:**

- **Modern Web Stack:** TanStack Start / React 19+ / Shadcn UI / TailwindCSS / TanStack
  (Table, Form, Query) / NestJS / Fastify / Kysely / PostgreSQL — plus Mastra.ai,
  GoRules and Better-Auth. This is what `technology.html` and the guide describe, and
  what chapter 10 actually assembles.
- **Enterprise Stack:** OpenUI5 / OData protocol / PostgreSQL

**Key value propositions:**
- 90% faster development
- 75% cost reduction
- Full code ownership
- Enterprise features out of the box (RBAC, field-level security, row-level security, audit trails)

## Skill routing

When the user's request matches an available skill, invoke it via the Skill tool. When in doubt, invoke the skill.

Key routing rules:
- Product ideas/brainstorming → invoke /office-hours
- Strategy/scope → invoke /plan-ceo-review
- Architecture → invoke /plan-eng-review
- Design system/plan review → invoke /design-consultation or /plan-design-review
- Full review pipeline → invoke /autoplan
- Bugs/errors → invoke /investigate
- QA/testing site behavior → invoke /qa or /qa-only
- Code review/diff check → invoke /review
- Visual polish → invoke /design-review
- Ship/deploy/PR → invoke /ship or /land-and-deploy
- Save progress → invoke /context-save
- Resume context → invoke /context-restore
- Author a backlog-ready spec/issue → invoke /spec
