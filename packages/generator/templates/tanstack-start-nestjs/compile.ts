#!/usr/bin/env bun
/**
 * Compile this project's applications into one executable with `bun build --compile`.
 *
 *   bun compile.ts                       # bin/app, with every application the project has
 *   bun compile.ts app reporting         # only these (app, reporting, chat, phone)
 *   bun compile.ts --zip                 # the same, and a folder and a zip that run without Bun,
 *                                        # without node_modules and without this source: release/
 *
 * `bin/app` holds the API, the web front end, the migrations and sample data, the reporting platform,
 * the chat assistant and the phone app's server, with Bun 1.5.0 and all of their dependencies. Its
 * first word says which one to be: `bin/app api`, `bin/app web`, and so on. One file rather than one
 * per server, because most of each would be the same Bun. It is also a Bun itself (BUN_BE_BUN=1),
 * which is how `start.sh` runs on a machine that has none.
 *
 * It runs on the kind of machine that made it (system and processor), and finds settings, static files
 * and the model in the folder above `bin/`.
 */
import {
  chmodSync,
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";

const PROJECT = import.meta.dir;
const BIN = join(PROJECT, "bin");
const STAGE = join(PROJECT, ".compile");
const PARTS = ["app", "reporting", "chat", "phone"] as const;
type Part = (typeof PARTS)[number];

const words = process.argv.slice(2);
const zip = words.includes("--zip");
const named = words.filter((word) => word !== "--zip");
for (const name of named) {
  if (!PARTS.includes(name as Part)) fail(`unknown application "${name}" — use ${PARTS.join(", ")} or --zip.`);
}
const present: Record<Part, boolean> = {
  app: true,
  reporting: existsSync(join(PROJECT, "reporting/run-reporting.ts")),
  chat: existsSync(join(PROJECT, "assistant/scripts/run-chat.ts")),
  phone: existsSync(join(PROJECT, "mobile/run-mobile.ts")),
};
const parts = PARTS.filter((part) => present[part] && (named.length === 0 || named.includes(part)));

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function run(command: string[], cwd = PROJECT): Promise<void> {
  const child = Bun.spawn(command, { cwd, stdout: "inherit", stderr: "inherit" });
  if ((await child.exited) !== 0) fail(`${command.join(" ")} failed.`);
}

/** What `bin/app <word>` runs. */
const servers: Record<string, string> = {};
/** The migrations and the seeds, which migrate.ts loads by the name of their file. */
const scripts: string[] = [];

rmSync(STAGE, { recursive: true, force: true });
mkdirSync(STAGE, { recursive: true });

if (parts.includes("app")) {
  if (!existsSync(join(PROJECT, "node_modules"))) await run(["bun", "install"]);
  servers.api = "backend/src/main.ts";
  servers.migrate = "backend/src/migrate.ts";
  for (const folder of ["backend/src/migrations", "backend/seeds"]) {
    for (const file of readdirSync(join(PROJECT, folder))) if (file.endsWith(".ts")) scripts.push(`${folder}/${file}`);
  }

  console.log("building the web front end");
  await run(["bun", "run", "build"], join(PROJECT, "frontend"));
  // The built server names a trimmed copy of its dependencies, which the compiler cannot follow;
  // from beside `.output` it finds the installed ones. It looks for the static files next to its own
  // address, which inside an executable is not a real directory: give it the one they are in.
  const staged = join(PROJECT, "frontend/.compile");
  rmSync(staged, { recursive: true, force: true });
  cpSync(join(PROJECT, "frontend/.output/server"), staged, {
    recursive: true,
    filter: (file) => !/[\\/]\.output[\\/]server[\\/]node_modules/.test(file),
  });
  const entry = join(staged, "index.mjs");
  const source = readFileSync(entry, "utf8");
  if (!source.includes("url:import.meta.url")) fail(`${entry} is not the server this script knows how to compile.`);
  writeFileSync(
    entry,
    source.replace("url:import.meta.url", "url:`file://${process.env.APP_ROOT}/frontend/.output/server/index.mjs`")
  );
  servers.web = "frontend/.compile/index.mjs";
}
if (parts.includes("reporting")) {
  await run(["bun", "reporting/run-reporting.ts", "--build-only"]);
  servers.reporting = "reporting/.build/server-static-wrapper.mjs";
  servers["reporting-seed"] = "reporting/.build/scripts/seed-reporting-pack.ts";
}
if (parts.includes("chat")) {
  await run(["bun", "assistant/scripts/run-chat.ts", "--build-only"]);
  servers.chat = "assistant/server.ts";
}
if (parts.includes("phone")) {
  await run(["bun", "mobile/run-mobile.ts", "--build-only"]);
  servers.phone = "mobile/.build/services/agent-api/src/main.ts";
}

/** Source that asks where it is gets the folder it would be in beside `bin/`, not one inside the executable. */
const located: Bun.BunPlugin = {
  name: "located",
  setup(build) {
    build.onLoad({ filter: /[\\/](backend[\\/](src|seeds)|assistant)[\\/].*\.ts$/ }, async ({ path }) => {
      const loader = "ts" as const;
      let contents = await Bun.file(path).text();
      const inside = relative(PROJECT, path);
      if (inside.startsWith("..") || inside.includes("node_modules")) return { contents, loader };
      const at = (value: string): string => `(process.env.APP_ROOT + ${JSON.stringify(`/${value}`)})`;
      contents = contents
        .replace(/\b__dirname\b/g, at(dirname(inside)))
        .replace(/\bimport\.meta\.dir\b/g, at(dirname(inside)))
        .replace(/\b__filename\b/g, at(inside));
      if (inside === join("backend", "src", "migrate.ts")) {
        const loads = /await import\((migrationPath|seedPath)\)/g;
        if ((contents.match(loads) ?? []).length !== 2) fail("backend/src/migrate.ts loads its files in a way this script does not know.");
        contents = contents.replace(loads, "await (globalThis as any).__scripts[path.basename($1)]()");
      }
      return { contents, loader };
    });
  },
};

const at = (file: string): string => JSON.stringify(`../${file}`);
const main = join(STAGE, "main.ts");
writeFileSync(
  main,
  `import { dirname } from "node:path";
process.env.APP_ROOT = dirname(dirname(process.execPath));
(globalThis as any).__scripts = {
${scripts.map((file) => `  ${JSON.stringify(file.split("/").pop())}: () => import(${at(file)}),`).join("\n")}
};
const servers: Record<string, () => Promise<unknown>> = {
${Object.entries(servers).map(([name, file]) => `  ${JSON.stringify(name)}: () => import(${at(file)}),`).join("\n")}
};
const wanted = process.argv[2] ?? "";
if (!Object.hasOwn(servers, wanted)) {
  console.error("use one of: " + Object.keys(servers).join(", "));
  process.exit(2);
}
process.argv.splice(2, 1);
await servers[wanted]!();
`
);
console.log(`compiling ${parts.join(", ")} into bin/app`);
mkdirSync(BIN, { recursive: true });
const result = await Bun.build({
  entrypoints: [main],
  target: "bun",
  plugins: [located],
  // Style sheets are among the static files; the servers only mention them.
  loader: { ".css": "empty" as never },
  // Optional parts of NestJS this application does not use, so they are not installed.
  external: ["@nestjs/microservices", "@nestjs/platform-express", "@nestjs/websockets/socket-module", "@fastify/view"],
  compile: { outfile: join(BIN, "app") },
  throw: false,
});
if (!result.success) fail(result.logs.join("\n"));
rmSync(STAGE, { recursive: true, force: true });
rmSync(join(PROJECT, "frontend/.compile"), { recursive: true, force: true });
writeFileSync(join(BIN, "holds"), `${parts.join("\n")}\n`);
console.log(`compiled into ${join(BIN, "app")}`);

// ── --zip: what runs elsewhere, and nothing else ──────────────────────────────

if (zip) {
  const machine = `${process.platform}-${process.arch}`;
  const project = (JSON.parse(readFileSync(join(PROJECT, "package.json"), "utf8")) as { name: string }).name;
  const name = `${project}-${machine}`;
  const out = join(PROJECT, "release", name);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, "bin"), { recursive: true });
  const kept: Record<Part, string[]> = {
    app: [
      "start.sh", "stop.sh", ".env", ".env.example", "password_list.txt", "model", "definition", "bin/app",
      "backend/.env", "backend/.env.example", "backend/src/migrations", "backend/seeds",
      "backend/src/common/logging/log-spec.json", "backend/src/modules/rules/jdm", "frontend/.output/public",
    ],
    reporting: [
      "reporting/run-reporting.ts", "reporting/subpath-overlay.ts", "reporting/reporting-pack.json",
      "reporting/password_list.txt", "reporting/README.md", "reporting/.build/dist/client", "reporting/.build/public",
    ],
    chat: [
      "assistant/scripts/run-chat.ts", "assistant/scripts/gateway.ts", "assistant/dist/client", "assistant/README.md",
      "assistant/NOTICE", "assistant-skills",
    ],
    phone: ["mobile/run-mobile.ts", "mobile/agent", "mobile/README.md", "mobile/.build/apps/web/dist"],
  };
  for (const file of parts.flatMap((part) => kept[part])) {
    if (existsSync(join(PROJECT, file))) cpSync(join(PROJECT, file), join(out, file), { recursive: true });
  }
  if (!existsSync(join(out, "backend/.env"))) {
    cpSync(join(PROJECT, "backend/.env.example"), join(out, "backend/.env"));
  }
  // start.sh reads this: nothing to install or compile here, and bin/bun is the Bun.
  writeFileSync(join(out, "bin/release"), `${machine}\n`);
  writeFileSync(join(out, "bin/bun"), '#!/bin/sh\n# The Bun inside the executable beside this file.\nBUN_BE_BUN=1 exec "$(dirname "$0")/app" "$@"\n');
  for (const file of ["start.sh", "stop.sh", "bin/app", "bin/bun"]) chmodSync(join(out, file), 0o755);
  writeFileSync(join(out, "README.md"), releaseReadme(project, machine));
  console.log(`packing release/${name}.zip`);
  const archive = join(PROJECT, "release", `${name}.zip`);
  writeZip(out, archive);
  console.log(`release/${name}.zip, ${Math.round(statSync(archive).size / 1e6)} MB: unzip it on a ${machine} machine and follow its README.md`);
}

function releaseReadme(project: string, machine: string): string {
  const has = (part: Part): boolean => parts.includes(part);
  return `# ${project}, ready to run

For **${machine}** machines. Bun, Node and this project's source are not needed: \`bin/app\` is one
executable that holds ${parts.length === 1 ? "the application" : "all of the applications"}, with Bun 1.5.0 inside it. It needs \`curl\`, \`bash\` and PostgreSQL 14 or
later with the \`pgvector\` extension.

1. Have a database. With Docker, for example:

   \`\`\`bash
   docker run -d --name ${project}-db -p 5432:5432 -e POSTGRES_PASSWORD=change-me -e POSTGRES_DB=app pgvector/pgvector:pg18
   \`\`\`

2. Put its address in \`backend/.env\`${has("reporting") ? ". The user must be allowed to create databases: the reporting\n   platform keeps its own beside this one" : ""}:

   \`\`\`
   DATABASE_URL=postgresql://postgres:change-me@localhost:5432/app
   \`\`\`

3. Start everything. The first start creates the tables and the sample data:

   \`\`\`bash
   ./start.sh
   \`\`\`

4. Stop it: \`./stop.sh\`

| Application | Where |
| --- | --- |
| The application | http://localhost:4000 |
${has("reporting") ? `| Reports | ${has("chat") ? "http://localhost:4080/report/" : "http://localhost:3100"} |\n` : ""}${has("chat") ? "| Chat assistant | http://localhost:4080/chat/ |\n" : ""}${has("phone") ? "| Phone app | http://localhost:4090 |\n" : ""}
Sign in as \`admin@admin.com\`; the passwords are in \`password_list.txt\`.${has("chat") ? " The chat assistant needs a language\nmodel: set \`AI_BASE_URL\` and \`AI_MODEL\` in \`.env\`." : ""}

\`.env\` and \`backend/.env\` hold the secrets of the project this was made from. Keep this folder as private
as they are, and change them before other people use it. The project's own README.md explains every
setting, and how to change the application: that is done there, and compiled again.
`;
}

/** A zip that keeps which files are executable. */
function writeZip(folder: string, archive: string): void {
  const root = folder.split(/[\\/]/).pop()!;
  const file = openSync(archive, "w");
  const directory: Buffer[] = [];
  let offset = 0;
  const visit = (inner: string): void => {
    for (const entry of readdirSync(join(folder, inner), { withFileTypes: true })) {
      const path = inner ? `${inner}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        visit(path);
        continue;
      }
      const bytes = readFileSync(join(folder, path));
      const packed = deflateRawSync(bytes);
      const label = Buffer.from(`${root}/${path}`);
      const about = Buffer.alloc(26);
      about.writeUInt16LE(20, 0);
      about.writeUInt16LE(0x0800, 2); // names are UTF-8
      about.writeUInt16LE(8, 4);
      about.writeUInt16LE(0, 6);
      about.writeUInt16LE(0x5c21, 8); // 2026-01-01: the same input gives the same zip
      about.writeUInt32LE(crc32(bytes), 10);
      about.writeUInt32LE(packed.length, 14);
      about.writeUInt32LE(bytes.length, 18);
      about.writeUInt16LE(label.length, 22);
      const local = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), about, label]);
      const central = Buffer.alloc(46);
      central.writeUInt32LE(0x02014b50, 0);
      central.writeUInt16LE((3 << 8) | 20, 4); // made on Unix, so the mode below is read
      about.copy(central, 6);
      central.writeUInt32LE((statSync(join(folder, path)).mode << 16) >>> 0, 38);
      central.writeUInt32LE(offset, 42);
      directory.push(central, label);
      writeSync(file, local);
      writeSync(file, packed);
      offset += local.length + packed.length;
    }
  };
  visit("");
  const index = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(directory.length / 2, 8);
  end.writeUInt16LE(directory.length / 2, 10);
  end.writeUInt32LE(index.length, 12);
  end.writeUInt32LE(offset, 16);
  writeSync(file, Buffer.concat([index, end]));
  closeSync(file);
}
