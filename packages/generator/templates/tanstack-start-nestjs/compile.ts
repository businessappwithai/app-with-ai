#!/usr/bin/env bun
/**
 * Compile the application and the reporting platform into single executables with
 * `bun build --compile`. Each one carries Bun 1.5.0 and its own code and dependencies.
 *
 *   bun compile.ts                 # all of them
 *   bun compile.ts app             # bin/app-api and bin/app-web
 *   bun compile.ts reporting       # bin/reporting
 *
 * `./start.sh --compiled` runs this when bin/ is empty or older than the source, and starts what it
 * made. An executable runs on the kind of machine that built it (system and processor), and reads its
 * settings and static files from this project, so run it from the directory shown in README.md.
 */
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const PROJECT = import.meta.dir;
const BIN = join(PROJECT, "bin");
const wanted = process.argv.slice(2);
for (const name of wanted) {
  if (name !== "app" && name !== "reporting") fail(`unknown application "${name}" — use app or reporting.`);
}
const wants = (name: string): boolean => wanted.length === 0 || wanted.includes(name);

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function run(command: string[], cwd: string): Promise<void> {
  const child = Bun.spawn(command, { cwd, stdout: "inherit", stderr: "inherit" });
  if ((await child.exited) !== 0) fail(`${command.join(" ")} failed.`);
}

mkdirSync(BIN, { recursive: true });

if (wants("app")) {
  if (!existsSync(join(PROJECT, "node_modules"))) await run(["bun", "install"], PROJECT);

  console.log("compiling the API");
  await run(
    [
      "bun", "build", "--compile", "src/main.ts", `--outfile=${join(BIN, "app-api")}`,
      // Optional parts of NestJS this application does not use, so they are not installed.
      "--external", "@nestjs/microservices",
      "--external", "@nestjs/platform-express",
      "--external", "@nestjs/websockets/socket-module",
      "--external", "@fastify/view",
    ],
    join(PROJECT, "backend")
  );

  console.log("building the web front end");
  const frontend = join(PROJECT, "frontend");
  await run(["bun", "run", "build"], frontend);

  // The built server names a trimmed copy of its dependencies, which the compiler cannot follow;
  // from beside `.output` it finds the installed ones. It looks for the static files next to its own
  // address, which inside an executable is not a real directory: give it the one they are in.
  console.log("compiling the web front end");
  const staging = join(frontend, ".compile");
  rmSync(staging, { recursive: true, force: true });
  cpSync(join(frontend, ".output/server"), staging, {
    recursive: true,
    filter: (file) => !/[\\/]\.output[\\/]server[\\/]node_modules/.test(file),
  });
  const entry = join(staging, "index.mjs");
  const source = await Bun.file(entry).text();
  if (!source.includes("url:import.meta.url")) fail(`${entry} is not the server this script knows how to compile.`);
  await Bun.write(
    entry,
    source.replace("url:import.meta.url", "url:`file://${process.cwd()}/.output/server/index.mjs`")
  );
  const result = await Bun.build({
    entrypoints: [entry],
    target: "bun",
    // Style sheets are among the static files; the server only mentions them.
    loader: { ".css": "empty" as never },
    compile: { outfile: join(BIN, "app-web") },
    throw: false,
  });
  rmSync(staging, { recursive: true, force: true });
  if (!result.success) fail(result.logs.join("\n"));
}

if (wants("reporting") && existsSync(join(PROJECT, "reporting/run-reporting.ts"))) {
  await run(["bun", "reporting/run-reporting.ts", "--build-only"], PROJECT);
  console.log("compiling the reporting platform");
  await run(
    ["bun", "build", "--compile", "server-static-wrapper.mjs", `--outfile=${join(BIN, "reporting")}`],
    join(PROJECT, "reporting/.build")
  );
}
console.log(`compiled into ${BIN}`);
