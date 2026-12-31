/**
 * The README at the root of a generated project: what is in it, and how to start, stop and configure
 * each application it holds.
 *
 * Text only, from the options it is given: a project has a chat assistant or a phone app only when it
 * was generated with one, and the README must not describe what is not there.
 *
 * The part between `SERVERS` markers is about PostgreSQL, Docker and `start.sh`. The WebAssembly
 * overlay removes it (`stripServerSections`): that project has none of the three.
 */
import type { ReportingPack } from "../reporting/pack";

const OPEN = "<!-- servers -->\n";
const CLOSE = "<!-- /servers -->\n";
const SERVERS = (text: string): string => `${OPEN}${text}${CLOSE}`;

/** The README of a project with no database server and no containers. */
export const stripServerSections = (readme: string): string =>
  readme.replace(/<!-- servers -->\n[\s\S]*?<!-- \/servers -->\n/g, "");

export interface ProjectReadmeOptions {
  name: string;
  description: string;
  backendPort: number;
  frontendPort: number;
  chat: boolean;
  mobile: boolean;
  tests: boolean;
  reportingPack?: ReportingPack;
}

type Row = [string, ...string[]];
const table = (head: Row, rows: Array<Row | false>): string =>
  [head, head.map(() => "---"), ...rows.filter((row): row is Row => row !== false)]
    .map((row) => `| ${row.join(" | ")} |`)
    .join("\n");

export function renderProjectReadme(options: ProjectReadmeOptions): string {
  const { name, backendPort, frontendPort, chat, mobile, tests } = options;
  const pack = options.reportingPack;
  const database = name.toLowerCase().replace(/[^a-z0-9]+/g, "_");
  const app = `http://localhost:${frontendPort}`;
  const reports = chat ? "http://localhost:4080/report/" : "http://localhost:3100";
  const appPassword = pack?.access.appPassword ?? "admin123";
  const reportPassword = pack?.access.reportPassword ?? "admin";
  const count = 1 + (pack ? 1 : 0) + (chat ? 1 : 0) + (mobile ? 1 : 0);
  const applications = [
    "one application",
    "two applications",
    "three applications",
    "four applications",
  ][count - 1];

  const overview = `# ${name}

${options.description}

${SERVERS(`This project holds ${applications}, built from one model of your business:

${table(
  ["Application", "What it is for", "Where it is", "Its folder"],
  [
    [
      `**${name}**`,
      "The business application: dashboard, lists, forms, rules, workflows, administration",
      app,
      "`backend/`, `frontend/`",
    ],
    !!pack && [
      "**Enterprise Reporting**",
      "Reports, charts and dashboards over the application's data",
      reports,
      "`reporting/`",
    ],
    chat && [
      "**Chat assistant**",
      "Ask for records and reports in plain words and work on them inside the conversation",
      "http://localhost:4080/chat/",
      "`assistant/`",
    ],
    mobile && [
      "**Phone app**",
      "Look up records and press their action buttons on the go",
      "http://localhost:4090",
      "`mobile/`",
    ],
  ]
)}

## Contents

1. [Start and stop everything](#start-and-stop-everything)
2. [Sign in](#sign-in)
3. [Start and stop one application](#start-and-stop-one-application)
4. [Configure](#configure)
5. [Before other people use it](#before-other-people-use-it)
6. [When something does not work](#when-something-does-not-work)
7. [Working on the code](#working-on-the-code)

## Start and stop everything

There are two ways to run it. Docker is the easier one; choose the other to change the code.

### With Docker

You need Docker with Compose 2.17 or later, 8 GB of memory for Docker (more is faster), about 20 GB of
free disk, and an internet connection for the first build.

\`\`\`bash
./start.sh --docker
\`\`\`

It builds the images one at a time, starts everything in the background and prints the addresses. The
first start takes a while (often 15 to 30 minutes, depending on the machine and the connection); later
ones reuse the images.${pack ? " The reporting application is empty until its loader has finished, a few minutes\nafter the application answers." : ""}

The same thing in plain Docker commands, which builds the images together and so needs more memory:

\`\`\`bash
docker compose up --build -d
\`\`\`

Stop it. The data is kept:

\`\`\`bash
./stop.sh
\`\`\`

Stop it and delete the database, to begin again from nothing. It asks first:

\`\`\`bash
./stop.sh --volumes
\`\`\`

See what is running, and read the logs:

\`\`\`bash
docker compose ps
\`\`\`

\`\`\`bash
docker compose logs -f
\`\`\`

If your unzip program did not keep the scripts executable, run \`chmod +x start.sh stop.sh\` once. On
Windows, use WSL or the plain Docker commands.

### Without Docker

Everything runs on **Bun 1.5.0**, and on no other version; Node, npm and pnpm are not used. You also need
PostgreSQL 14 or later with the \`pgvector\` extension available${chat ? ", and git for the chat assistant's first\nbuild" : ""}. To install that Bun:

\`\`\`bash
curl -fsSL https://bun.sh/install | bash -s bun-v1.5.0
\`\`\`

1. Create a database, and put its address in \`backend/.env\` as \`DATABASE_URL\`:

   \`\`\`bash
   createdb ${database}
   \`\`\`

   \`\`\`
   DATABASE_URL=postgresql://<user>:<password>@localhost:5432/${database}
   \`\`\`
${
  pack
    ? `
   The user must be allowed to create databases: the reporting platform keeps its own beside this one.
`
    : ""
}
2. Start everything:

   \`\`\`bash
   ./start.sh
   \`\`\`

   It installs what is missing, creates the tables and sample data, starts the application and waits for
   it, then builds and starts the others one after another. The first start takes several minutes.

3. Stop everything it started:

   \`\`\`bash
   ./stop.sh
   \`\`\`

Do not run both ways at once: they use the same ports.

### Compiled into one executable

\`bun build --compile\` turns servers into one executable file that carries Bun and all of their code and
dependencies. ${count > 1 ? "All of the applications" : "The application"} can run that way. To compile what is not compiled yet and
start it, with everything else as above:

\`\`\`bash
./start.sh --compiled
\`\`\`

To only compile, which makes \`bin/app\` (about 400 MB with every application in it):

\`\`\`bash
bun compile.ts
\`\`\`

\`bin/app\` is every server at once, and its first word says which one to be: \`bin/app api\`, \`bin/app web\`,
\`bin/app migrate\`${pack ? ", `bin/app reporting`" : ""}${chat ? ", `bin/app chat`" : ""}${mobile ? ", `bin/app phone`" : ""}. \`start.sh\` gives each its settings.

### A zip that runs without Bun

\`\`\`bash
bun compile.ts --zip
\`\`\`

This writes \`release/\`, with a folder and a zip of it that hold the executable, the static files, the
settings and \`start.sh\` and \`stop.sh\`. Unzip it on another machine, put that machine's database in
\`backend/.env\` and run \`./start.sh\`: nothing is installed or built there, and neither Bun nor Node nor
this source is needed. Its own \`README.md\` says the same.

What to know before you hand one over:

- It runs on one kind of machine, the one that compiled it unless you name others:
  \`bun compile.ts --zip --for linux-x64,macos-arm64,macos-x64,windows-x64\` makes a zip for each, from here.
  The one for Windows starts with \`start.cmd\` and stops with \`stop.cmd\`.
- PostgreSQL with \`pgvector\` is still needed. It is not in the zip.
- It holds this project's \`.env\` and \`backend/.env\`, with their secrets. Keep it as private as they are.
  To give one to anybody, make it with \`bun compile.ts --share\`: it carries none of them, and makes its own the
  first time it is started.
- It always runs in production mode, so set the secrets listed under
  [Before other people use it](#before-other-people-use-it) first.

## Sign in

${table(
  ["Application", "E-mail", "Password"],
  [
    [
      `${name}${mobile ? ", the phone app" : ""}${chat ? " and the chat assistant" : ""}`,
      "`admin@admin.com`",
      `\`${appPassword}\``,
    ],
    !!pack && ["Enterprise Reporting", "`admin@admin.com`", `\`${reportPassword}\``],
  ]
)}

${
  pack
    ? `The reporting application has its own accounts: its password does not work in the application, nor the
other way round. ${chat || mobile ? `${chat && mobile ? "The chat assistant and the phone app" : chat ? "The chat assistant" : "The phone app"} opens reports for you without a second sign-in.` : ""}`
    : ""
}

There is also one account for each role in the model${pack ? `, listed in \`reporting/README.md\`` : ""}. The application's sign-in page
lists them while \`password_list.txt\` is in this folder.

## Start and stop one application

Leave one out when you start everything, with either way of running it:

\`\`\`bash
${[pack && "REPORTING=off", chat && "CHAT=off", mobile && "MOBILE=off"].filter(Boolean).join(" ") || "./start.sh"}${pack || chat || mobile ? " ./start.sh --docker" : ""}
\`\`\`

With Docker, one application is one or two services:

${table(
  ["Application", "Services", "Start", "Stop"],
  [
    [
      `**${name}**`,
      "`backend`, `frontend` (with `postgres`, `electric`)",
      "`docker compose up -d backend frontend`",
      "`docker compose stop frontend backend`",
    ],
    !!pack && [
      "**Enterprise Reporting**",
      "`report`, `report-seeder` (loads the reports, then exits)",
      "`docker compose up -d report report-seeder`",
      "`docker compose stop report`",
    ],
    chat && [
      "**Chat assistant**",
      "`assistant`, `gateway`",
      "`docker compose up -d assistant gateway`",
      "`docker compose stop gateway assistant`",
    ],
    mobile && [
      "**Phone app**",
      "`mobile`, `mobile-api`",
      "`docker compose up -d mobile`",
      "`docker compose stop mobile mobile-api`",
    ],
  ]
)}

After changing \`.env\`, run the start command again: Compose restarts only what changed. After changing
code, add \`--build\`. One service's log: \`docker compose logs -f <service>\`.

Without Docker, each runs in its own terminal and stops with Ctrl+C. The application has to be running
for the others to be of use:

${table(
  ["Application", "Start", "Log, when `./start.sh` started it"],
  [
    [
      `**${name}**`,
      `\`${[pack && "REPORTING=off", chat && "CHAT=off", mobile && "MOBILE=off", "./start.sh"].filter(Boolean).join(" ")}\``,
      "`.backend.log`, `.frontend.log`",
    ],
    !!pack && ["**Enterprise Reporting**", "`bun reporting/run-reporting.ts`", "`.reporting.log`"],
    chat && ["**Chat assistant**", "`bun assistant/scripts/run-chat.ts`", "`.chat.log`"],
    mobile && ["**Phone app**", "`bun mobile/run-mobile.ts`", "`.mobile.log`"],
  ]
)}

## Configure

Settings live in two files, neither of which is committed:

- **\`.env\`** in this folder: everything Docker reads, and what the applications beside the main one read
  either way.
- **\`backend/.env\`**: the application's API when it runs without Docker.

The generator has already written both, with secrets made for this project. Add lines to them; do not
replace them. \`.env.example\` explains each setting of the first and \`backend/.env.example\` of the
second. Every setting has a default, so nothing below is needed for a first look.

### ${name}

${table(
  ["Setting", "File", "Default", "What it does"],
  [
    ["`DATABASE_URL`", "`backend/.env`", "your local PostgreSQL", "The database, without Docker"],
    [
      "`DB_USER`, `DB_PASSWORD`",
      "`.env`",
      "`app`, `app`",
      "The database container's account. Set before the first start",
    ],
    [
      "`FRONTEND_PORT`, `BACKEND_PORT`",
      "`.env`",
      `\`${frontendPort}\`, \`${backendPort}\``,
      `The ports Docker publishes. With another \`FRONTEND_PORT\`, add its address to ${mobile ? "`MOBILE_BACKEND_CORS_ORIGIN`" : "`CORS_ORIGIN`"}`,
    ],
    [
      "`ADMIN_PASSWORD`",
      "both",
      `\`${appPassword}\``,
      "The administrator's password, at least 8 characters. Set before the first start",
    ],
    [
      "`BETTER_AUTH_SECRET`, `JWT_SECRET`, `SESSION_SECRET`",
      "both",
      "a placeholder",
      "Sign sessions. Change them before other people use it",
    ],
    [
      mobile ? "`MOBILE_BACKEND_CORS_ORIGIN`" : "`CORS_ORIGIN`",
      "`.env`",
      "this machine's addresses",
      "The addresses people may sign in from. Add yours when it is not localhost",
    ],
    ["`CORS_ORIGIN`", "`backend/.env`", "this machine's addresses", "The same, without Docker"],
    ["`LOG_LEVEL`", "both", "`info`", "`debug`, `info`, `warn` or `error`"],
  ]
)}

Windows, tabs, fields, roles, rules and workflows are not in a file. An administrator changes them in the
application, under **Admin**, and they take effect at once.
${
  pack
    ? `
### Enterprise Reporting

${table(
  ["Setting (`.env`)", "Default", "What it does"],
  [
    ["`REPORT_PORT`", "`3100`", "The platform's own port"],
    [
      "`REPORT_ADMIN_PASSWORD`",
      `\`${reportPassword}\``,
      "The reporting administrator's password. Set before the first start",
    ],
    ["`REPORT_AUTH_SECRET`", "a placeholder", "Signs sessions; at least 32 characters"],
    [
      "`REPORT_ENCRYPTION_KEY`",
      "a placeholder",
      "Encrypts the stored database password; exactly 64 hex characters. Never change it afterwards",
    ],
    [
      "`REPORT_DATABASE_URL`",
      `\`${database}_reporting\` beside the application's`,
      "The platform's own database, without Docker",
    ],
  ]
)}

${
  chat
    ? `Open it at ${reports}, through the same address as the application. Its own port answers under
\`/report/\` too, for checking it on its own.

`
    : ""
}\`reporting/reporting-pack.json\` holds the reports, charts and dashboards made from your model. After
changing it, load it again with \`docker compose up report-seeder\`. More: \`reporting/README.md\`.
`
    : ""
}${
  chat
    ? `
### Chat assistant

The assistant needs a language model, which is **not** in this project: any server that speaks the OpenAI
chat API, on your own machine or hosted, with a model that can call tools. Until one answers, the
assistant opens and signs you in, and says that it could not reply.

${table(
  ["Setting (`.env`)", "Default", "What it does"],
  [
    [
      "`AI_BASE_URL`",
      "`http://host.docker.internal:8000/v1`",
      "The model server. `host.docker.internal` is this machine, seen from a container; `./start.sh` reads it as localhost",
    ],
    ["`AI_MODEL`", "`qwen3.6:27b-mlx`", "The model's name on that server"],
    ["`AI_API_KEY`", "`local`", "The key, for a server that asks for one"],
    [
      "`GATEWAY_PORT`",
      "`4080`",
      "The port of the one address in front of the application, the assistant and the reports",
    ],
    [
      "`PUBLIC_ORIGIN`",
      "`http://localhost:4080`",
      `That address as people type it. Change it with the port or the host name, and add it to ${mobile ? "`MOBILE_BACKEND_CORS_ORIGIN`" : "`CORS_ORIGIN`"}`,
    ],
  ]
)}

With [Ollama](https://ollama.com) on this machine, for example:

\`\`\`
AI_BASE_URL=http://host.docker.internal:11434/v1
AI_MODEL=<the name \`ollama list\` shows>
\`\`\`

The assistant acts as the person signed in and can do nothing they could not. An administrator turns it
off, or makes it the only way in, under **Admin → System Config** (\`CHAT_ENABLED\`, \`CHAT_ONLY_MODE\`).
\`COMPOSE_PROFILES=chat\` in \`.env\` is what makes \`docker compose up\` start it. More:
\`assistant/README.md\`.
`
    : ""
}${
  mobile
    ? `
### Phone app

${table(
  ["Setting (`.env`)", "Default", "What it does"],
  [
    [
      "`MOBILE_PORT`",
      "`4090`",
      "The phone app's port. With another, also set `MOBILE_ORIGIN=http://localhost:<port>` and add that address to `MOBILE_BACKEND_CORS_ORIGIN`",
    ],
    [
      "`MOBILE_PUBLIC_ORIGIN`",
      "empty",
      "The `https://` address real phones open. Empty means this machine only",
    ],
    [
      "`MOBILE_BRIDGE_SECRET`, `APPWITHAI_TENANT_ID`",
      "made for this project",
      "Connect the phone app to the application. Leave them as they are",
    ],
  ]
)}

**What appears on the phone is your choice, and it starts empty** unless the model says otherwise. An
administrator turns on each window under **Admin → Windows** (*Mobile app*)${pack ? ", and each report, chart and\ndashboard with the same switch in the reporting application's lists" : ""}.

**A real phone needs https.** Put a reverse proxy or a tunnel in front of port 4090, set its address as
\`MOBILE_PUBLIC_ORIGIN\` and start again; browsers do not let the app protect its data on plain http. The
phone app needs no language model. More: \`mobile/README.md\`.
`
    : ""
}
## Before other people use it

The defaults are for one person trying it on one machine. Before anyone else can reach it:

1. Set these in \`.env\` **before the first start with real data**. Make a value with
   \`openssl rand -hex 32\`, a different one each time:

   \`\`\`
   BETTER_AUTH_SECRET=
   JWT_SECRET=
   SESSION_SECRET=
   DB_PASSWORD=
   ADMIN_PASSWORD=${
     pack
       ? `
   REPORT_AUTH_SECRET=
   REPORT_ENCRYPTION_KEY=
   REPORT_ADMIN_PASSWORD=`
       : ""
   }
   \`\`\`

2. Delete the sample accounts you do not need in **Admin → Users**, or change their passwords, and delete
   \`password_list.txt\`${pack ? " and `reporting/password_list.txt`, then build again" : ""}.
3. Put a reverse proxy with https in front, and set ${chat ? "`PUBLIC_ORIGIN`" : "the public address"}${mobile ? " and `MOBILE_PUBLIC_ORIGIN`" : ""}. Add the same address to
   ${mobile ? "`MOBILE_BACKEND_CORS_ORIGIN`" : "`CORS_ORIGIN`"}, or signing in answers "Invalid origin".
4. Back up the database. With Docker:

   \`\`\`bash
   docker compose exec -T postgres pg_dumpall -U app > backup.sql
   \`\`\`

## When something does not work

${table(
  ["What you see", "What to do"],
  [
    [
      '"port … is already answering"',
      "Something else uses that port. Stop it, or set another port in `.env`",
    ],
    [
      '"this project runs on Bun 1.5.0"',
      "Another Bun is installed. Install 1.5.0 with the command under [Without Docker](#without-docker)",
    ],
    [
      'A build stops with "Killed" or exit code 137',
      "Docker ran out of memory. Give it more, and build with `./start.sh --docker`, which builds one image at a time",
    ],
    [
      '"Invalid origin" when signing in',
      `Open the address in the table at the top, or add yours to ${mobile ? "`MOBILE_BACKEND_CORS_ORIGIN`" : "`CORS_ORIGIN`"}`,
    ],
    [
      '"migration failed"',
      "`DATABASE_URL` in `backend/.env` is wrong, or PostgreSQL is not running",
    ],
    !!pack && [
      "The reporting application is empty",
      "Its loader is still working, or failed: `docker compose logs report-seeder`, or `.reporting.log`",
    ],
    chat && [
      "The chat assistant answers that it could not reply",
      "No model answered at `AI_BASE_URL`, or it has no model called `AI_MODEL`",
    ],
    chat && [
      "http://localhost:4080 answers 502",
      "What is behind it is still starting. Try again in a minute",
    ],
    mobile && [
      "The phone app shows nothing",
      "Nothing is switched on for it yet: see [Phone app](#phone-app)",
    ],
  ]
)}
${
  tests
    ? `
The project carries its own tests, written from the same model: every record type, business rule, workflow
and status flow, through the API and in a browser. This starts everything, tests it and stops it again. The
tests leave test records behind, so do not run them on real data:

\`\`\`bash
./start.sh --docker --test     # with Docker
./start.sh --test              # with Bun and PostgreSQL
\`\`\`

\`tests/README.md\` says what is covered and how to run a part of it.
`
    : ""
}
`)}`;

  return `${overview}## Working on the code

- **Backend**: NestJS + Fastify + Kysely, in \`backend/\`
- **Frontend**: TanStack Start + Shadcn UI + TanStack Query/Table/Form, in \`frontend/\`
- **The labels** on every screen: \`i18n/en/dictionary.json\`. Renaming a window, tab or field in the
  administration screens rewrites it, so change an English name there and not in the file
- **The other words**: \`i18n/en/ui.json\` for the screens and \`i18n/en/api.json\` for the API's messages.
  Correct them in the file
- **Another language**: Admin → Translations. Add the language there and translate each text beside its English;
  the texts are kept in \`i18n/<language>/\`. People choose the language in the header, else their browser's is
  used, and anything not translated stays in English
- **The model** it was generated from: \`model/model.eml.mmd\`

You need **Bun.js 1.5.0** (this exact version)

\`\`\`bash
# Install dependencies
bun install

# Create the tables and the sample data
cd backend && bun run db:setup
\`\`\`

\`\`\`bash
# Start both, reloading on a change
bun run dev

# Or one of them
bun run dev:backend   # API on http://localhost:${backendPort}
bun run dev:frontend  # App on ${app}
\`\`\`

\`\`\`bash
bun run build
\`\`\`

The Application Dictionary (the \`sys_\` tables) describes every window, tab and field, and the screens are
drawn from it; your business records are in the \`bus_\` tables. Generating the application again replaces
the generated source. It never replaces \`.env\` or \`backend/.env\`.
`;
}
