#!/usr/bin/env bun
/**
 * Compile this project's applications into one executable with `bun build --compile`.
 *
 *   bun compile.ts                       # bin/app, with every application the project has
 *   bun compile.ts app reporting         # only these (app, reporting, chat, phone)
 *   bun compile.ts --zip                 # the same, and a folder and a zip that run without Bun,
 *                                        # without node_modules and without this source: release/
 *   bun compile.ts --zip --share         # a zip to give to anyone: it carries none of this project's
 *                                        # secrets, and makes its own the first time it is started
 *   bun compile.ts --share --for macos-arm64,windows-x64      # zips for other kinds of machine, from this one
 *
 * `bin/app` holds the API, the web front end, the migrations and sample data, the reporting platform,
 * the chat assistant and the phone app's server, with Bun 1.5.0 and all of their dependencies. Its
 * first word says which one to be: `bin/app api`, `bin/app web`, and so on. One file rather than one
 * per server, because most of each would be the same Bun. It is also a Bun itself (BUN_BE_BUN=1),
 * which is how `start.sh` runs on a machine that has none.
 *
 * It runs on one kind of machine (system and processor): this one, or the ones `--for` names. It finds
 * settings, static files and the model in the folder above `bin/`.
 */
import {
  chmodSync,
  closeSync,
  cpSync,
  existsSync,
  ftruncateSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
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

/** The kinds of machine an executable can be made for, as Bun names them. */
const MACHINES: Record<string, Bun.Build.CompileTarget> = {
  "linux-x64": "bun-linux-x64",
  "linux-arm64": "bun-linux-arm64",
  "macos-arm64": "bun-darwin-arm64",
  "macos-x64": "bun-darwin-x64",
  "windows-x64": "bun-windows-x64",
};
const system = { darwin: "macos", win32: "windows" }[process.platform as string] ?? process.platform;
const HERE = `${system}-${process.arch}`;

const words = process.argv.slice(2);
const wantedFor = words.indexOf("--for");
const machines = wantedFor < 0 ? [HERE] : (words.splice(wantedFor, 2)[1] ?? "").split(",");
for (const machine of machines) {
  if (!Object.hasOwn(MACHINES, machine)) fail(`unknown machine "${machine}" — --for takes ${Object.keys(MACHINES).join(", ")}, with commas between.`);
}
const share = words.includes("--share");
const zip = share || words.includes("--zip");
if (wantedFor >= 0 && !zip) fail("--for makes zips: use it with --share or --zip.");
const named = words.filter((word) => word !== "--zip" && word !== "--share");
for (const name of named) {
  if (!PARTS.includes(name as Part)) fail(`unknown application "${name}" — use ${PARTS.join(", ")}, --zip, --share or --for.`);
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
  // The rules engine is native code, one package for each kind of machine.
  if (machines.some((machine) => machine !== HERE)) await run(["bun", "install", "--os", "*", "--cpu", "*"]);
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
    source.replace("url:import.meta.url", 'url:Bun.pathToFileURL(process.env.APP_ROOT+"/frontend/.output/server/index.mjs").href')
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
const executable = (machine: string): string => (machine.startsWith("windows") ? "app.exe" : "app");
mkdirSync(BIN, { recursive: true });
/** Where each machine's executable is; this machine's own is the one `start.sh --compiled` runs. */
const made: Record<string, string> = {};
for (const machine of machines) {
  made[machine] = machine === HERE ? join(BIN, executable(machine)) : join(BIN, "for", machine, executable(machine));
  console.log(`compiling ${parts.join(", ")} for ${machine}`);
  mkdirSync(dirname(made[machine]), { recursive: true });
  const result = await Bun.build({
    entrypoints: [main],
    target: "bun",
    plugins: [located],
    // Style sheets are among the static files; the servers only mention them.
    loader: { ".css": "empty" as never },
    // Optional parts of NestJS this application does not use, so they are not installed.
    external: ["@nestjs/microservices", "@nestjs/platform-express", "@nestjs/websockets/socket-module", "@fastify/view"],
    compile: { target: MACHINES[machine]!, outfile: made[machine] },
    throw: false,
  });
  if (!result.success) fail(result.logs.join("\n"));
  if (machine === "macos-x64") withoutSignature(made[machine]);
  console.log(`compiled into ${made[machine]}`);
}
rmSync(STAGE, { recursive: true, force: true });
rmSync(join(PROJECT, "frontend/.compile"), { recursive: true, force: true });
if (made[HERE]) writeFileSync(join(BIN, "holds"), `${parts.join("\n")}\n`);

/**
 * Takes the signature off an executable for an Intel Mac. It is the one Bun itself was released with,
 * and no longer true of a file with these applications in it; Bun signs again only for Apple silicon.
 * An Intel Mac runs a program with no signature, and may stop one whose signature is wrong.
 */
function withoutSignature(path: string): void {
  const SEGMENT = 0x19;
  const SIGNATURE = 0x1d;
  const file = openSync(path, "r+");
  const header = Buffer.alloc(32);
  readSync(file, header, 0, 32, 0);
  const count = header.readUInt32LE(16);
  const commands = Buffer.alloc(header.readUInt32LE(20));
  readSync(file, commands, 0, commands.length, 32);
  let at = 0;
  let linkedit = -1;
  for (let i = 0; i < count - 1; i++) {
    if (commands.readUInt32LE(at) === SEGMENT && commands.toString("latin1", at + 8, at + 18) === "__LINKEDIT") linkedit = at;
    at += commands.readUInt32LE(at + 4);
  }
  const start = commands.readUInt32LE(at + 8);
  const last = commands.readUInt32LE(at) === SIGNATURE && start + commands.readUInt32LE(at + 12) === statSync(path).size;
  if (linkedit < 0 || !last) fail(`${path} is not laid out in a way this script knows how to take the signature from.`);
  const size = start - Number(commands.readBigUInt64LE(linkedit + 40));
  commands.writeBigUInt64LE(BigInt(Math.ceil(size / 4096) * 4096), linkedit + 32);
  commands.writeBigUInt64LE(BigInt(size), linkedit + 48);
  header.writeUInt32LE(count - 1, 16);
  header.writeUInt32LE(at, 20);
  commands.fill(0, at);
  writeSync(file, header, 0, 32, 0);
  writeSync(file, commands, 0, commands.length, 32);
  ftruncateSync(file, start);
  closeSync(file);
}

// ── --zip: what runs elsewhere, and nothing else ──────────────────────────────

if (zip) for (const machine of machines) pack(machine);
rmSync(join(BIN, "for"), { recursive: true, force: true });

function pack(machine: string): void {
  const windows = machine.startsWith("windows");
  const project = (JSON.parse(readFileSync(join(PROJECT, "package.json"), "utf8")) as { name: string }).name;
  const name = `${project}-${machine}`;
  const out = join(PROJECT, "release", name);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, "bin"), { recursive: true });
  const kept: Record<Part, string[]> = {
    app: [
      ...(windows ? ["windows.ts"] : ["start.sh", "stop.sh"]),
      ".env", ".env.example", "password_list.txt", "model", "definition", "i18n",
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
  cpSync(made[machine]!, join(out, "bin", executable(machine)));
  if (!existsSync(join(out, "backend/.env"))) {
    cpSync(join(PROJECT, "backend/.env.example"), join(out, "backend/.env"));
  }
  if (share) withoutSecrets(out);
  // The start script reads this: nothing to install or compile here.
  writeFileSync(join(out, "bin/release"), `${machine}\n`);
  if (windows) {
    for (const word of ["start", "stop"]) writeFileSync(join(out, `${word}.cmd`), windowsScript(word));
  } else {
    writeFileSync(join(out, "bin/bun"), '#!/bin/sh\n# The Bun inside the executable beside this file.\nBUN_BE_BUN=1 exec "$(dirname "$0")/app" "$@"\n');
    for (const file of ["start.sh", "stop.sh", "bin/app", "bin/bun"]) chmodSync(join(out, file), 0o755);
  }
  writeFileSync(join(out, "README.md"), releaseReadme(project, machine));
  console.log(`packing release/${name}.zip`);
  const archive = join(PROJECT, "release", `${name}.zip`);
  writeZip(out, archive);
  console.log(`release/${name}.zip, ${Math.round(statSync(archive).size / 1e6)} MB: unzip it on a ${machine} machine and follow its README.md`);
}

/** Runs windows.ts with the Bun inside bin/app.exe. Opened with a double click, it waits to be read. */
function windowsScript(word: string): string {
  return [
    "@echo off",
    "setlocal",
    'cd /d "%~dp0"',
    "set BUN_BE_BUN=1",
    `"bin\\app.exe" windows.ts ${word}`,
    "set result=%errorlevel%",
    'echo %cmdcmdline% | find /i "%~nx0" >nul && pause',
    "exit /b %result%",
    "",
  ].join("\r\n");
}

/**
 * The release with nothing of this project's that is private. The secrets every installation needs
 * are left empty and named in bin/first-start, from which start.sh fills them; any other key,
 * password or token is taken out, and the database is the one the README sets up.
 */
function withoutSecrets(out: string): void {
  const needed = [
    "BETTER_AUTH_SECRET", "MCP_STATE_SECRET", "CHAT_BRIDGE_SECRET", "MOBILE_BRIDGE_SECRET",
    ...(parts.includes("reporting") ? ["REPORT_AUTH_SECRET", "REPORT_ENCRYPTION_KEY"] : []),
  ];
  const fresh = new Set<string>();
  for (const file of [".env", "backend/.env"]) {
    const path = join(out, file);
    const lines: string[] = [];
    for (const line of existsSync(path) ? readFileSync(path, "utf8").trimEnd().split("\n") : []) {
      const name = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line)?.[1];
      if (!name) lines.push(line);
      else if (name === "DATABASE_URL") lines.push("DATABASE_URL=postgresql://postgres:change-me@localhost:5432/app");
      else if (name === "AI_API_KEY") lines.push("AI_API_KEY=local");
      else if (needed.includes(name)) {
        // One set to nothing is a feature this project does not use, and stays off.
        if (/=\s*\S/.test(line)) fresh.add(name);
        lines.push(`${name}=`);
      } else if (!/SECRET|KEY|PASSWORD|TOKEN|CREDENTIAL|DATABASE_URL/i.test(name)) lines.push(line);
    }
    if (file === ".env") {
      for (const name of needed.filter((name) => name.startsWith("REPORT_"))) {
        if (!lines.includes(`${name}=`)) lines.push(`${name}=`);
        fresh.add(name);
      }
    }
    writeFileSync(path, `${lines.join("\n")}\n`);
  }
  writeFileSync(join(out, "bin/first-start"), `${[...fresh].join("\n")}\n`);
}

function releaseReadme(project: string, machine: string): string {
  const has = (part: Part): boolean => parts.includes(part);
  const windows = machine.startsWith("windows");
  const kind = {
    "linux-x64": "Linux on x64 (Intel or AMD)",
    "linux-arm64": "Linux on ARM64",
    "macos-arm64": "a Mac with Apple silicon (M1 or later)",
    "macos-x64": "a Mac with an Intel processor",
    "windows-x64": "Windows 10 or 11 on x64 (Intel or AMD)",
  }[machine];
  const shell = windows ? "bat" : "bash";
  // Neither system knows who made the executable, and both stop what a browser downloaded.
  const allow = machine.startsWith("macos")
    ? `3. Tell macOS that you trust this folder. It blocks programs that were downloaded and that Apple has not
   checked, and this one has not been sent to Apple. In Terminal, in this folder:

   \`\`\`bash
   xattr -dr com.apple.quarantine .
   \`\`\`

4.`
    : "3.";
  const blocked = windows
    ? `

   You can also double-click \`start.cmd\`. If Windows says that it protected your PC, choose **More info**, then
   **Run anyway**: the program is not signed. If the firewall asks, private networks are enough.`
    : "";
  const databases = has("reporting") ? ". The user must be allowed to create databases: the reporting\n   platform keeps its own beside this one" : "";
  const secrets = share
    ? `The first start writes secrets of this copy's own into \`.env\` and \`backend/.env\`: keep those two files
private, and carry them over if you later move the same database to a newer copy. The sign-in passwords
are the published sample ones, so change them before other people can reach this machine.`
    : `\`.env\` and \`backend/.env\` hold the secrets of the project this was made from. Keep this folder as private
as they are, and change them before other people use it. The project's own README.md explains every
setting, and how to change the application: that is done there, and compiled again.`;
  return `# ${project}, ready to run

For ${kind}. Bun, Node and this project's source are not needed: \`bin/${executable(machine)}\` is one
executable that holds ${parts.length === 1 ? "the application" : "all of the applications"}, with Bun 1.5.0 inside it. It needs PostgreSQL 14 or
later with the \`pgvector\` extension.

1. Have a database. With Docker, for example:

   \`\`\`${shell}
   docker run -d --name ${project}-db -p 5432:5432 -e POSTGRES_PASSWORD=change-me -e POSTGRES_DB=app pgvector/pgvector:pg18
   \`\`\`

2. ${share ? "\`backend/.env\` already holds the address of that database. For another one, change it there" : "Put its address in \`backend/.env\`"}${databases}:

   \`\`\`
   DATABASE_URL=postgresql://postgres:change-me@localhost:5432/app
   \`\`\`

${allow} Start everything. The first start creates the tables and the sample data:

   \`\`\`${shell}
   ${windows ? "start.cmd" : "./start.sh"}
   \`\`\`${blocked}

To stop it: \`${windows ? "stop.cmd" : "./stop.sh"}\`

| Application | Where |
| --- | --- |
| The application | http://localhost:4000 |
${has("reporting") ? `| Reports | ${has("chat") ? "http://localhost:4080/report/" : "http://localhost:3100"} |\n` : ""}${has("chat") ? "| Chat assistant | http://localhost:4080/chat/ |\n" : ""}${has("phone") ? "| Phone app | http://localhost:4090 |\n" : ""}
Sign in as \`admin@admin.com\`; the passwords are in \`password_list.txt\`.${has("chat") ? " The chat assistant needs a language\nmodel: set \`AI_BASE_URL\` and \`AI_MODEL\` in \`.env\`." : ""}

${secrets}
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
