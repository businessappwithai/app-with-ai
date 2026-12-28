#!/usr/bin/env bun
/**
 * Pack a generated project as the Docker Compose download the website offers.
 *
 *   bun scripts/release/compose-zip.ts <generated project> <out folder> <model name>
 *
 * The zip is the project's source with every secret left blank, plus `setup.yml`, which makes this
 * copy's own secrets with nothing but Docker, and a README that starts with `docker compose`.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

const [from, to, model] = process.argv.slice(2);
if (!from || !to || !model) {
  console.error(
    "usage: bun scripts/release/compose-zip.ts <generated project> <out folder> <model name>"
  );
  process.exit(1);
}
const project = resolve(from);
const work = mkdtempSync(join(tmpdir(), "compose-zip-"));
const folder = join(work, model);

/** What is built or run here, which a download does not carry. */
const LEFT_OUT = new Set([
  "node_modules",
  ".git",
  "dist",
  ".output",
  ".vinxi",
  ".nitro",
  ".compile",
  ".build",
  ".checkout",
  ".checkouts",
  "bin",
  "release",
  "test-results",
  ".env.local",
]);
cpSync(project, folder, {
  recursive: true,
  filter: (file) => file === project || (!LEFT_OUT.has(basename(file)) && !file.endsWith(".log")),
});

const SECRET = /^([A-Za-z0-9_]*(?:SECRET|ENCRYPTION_KEY|TOKEN|CREDENTIAL)[A-Za-z0-9_]*)=(.*)$/;
const generated: string[] = [];
for (const name of [".env", "backend/.env", "reporting/.env"]) {
  const path = join(folder, name);
  if (!existsSync(path)) continue;
  const lines = readFileSync(path, "utf8")
    .split("\n")
    .map((line) => {
      const match = SECRET.exec(line);
      if (!match?.[2]) return line;
      generated.push(match[2]);
      return `${match[1]}=`;
    });
  writeFileSync(path, lines.join("\n"));
}

writeFileSync(
  join(folder, "setup.yml"),
  `# Makes this copy's own secrets, once, before the first start:
#
#   docker compose -f setup.yml run --rm setup
services:
  setup:
    image: oven/bun:1.5.0-alpine
    working_dir: /project
    volumes:
      - .:/project
    command: ["bun", "first-start.ts"]
`
);
cpSync(join(import.meta.dir, "first-start.ts"), join(folder, "first-start.ts"));

const has = (path: string): boolean => existsSync(join(folder, path));
const readme = readFileSync(join(folder, "README.md"), "utf8");
const title = /^# .*$/m.exec(readme)?.[0] ?? `# ${model}`;
const chat = has("assistant");
// Built all at once, the images need more than a 16 GB machine has and the kernel kills the front
// end's build. The two heavy ones are built by themselves first, which works on every Compose.
const builtAlone = ["frontend", ...(has("reporting") ? ["report"] : [])];
const rows = [
  ["The application", chat ? "http://localhost:4080" : "http://localhost:4000"],
  ["Reports", chat ? "http://localhost:4080/report/" : "http://localhost:3100"],
  ...(chat ? [["Chat assistant", "http://localhost:4080/chat/"]] : []),
  ...(has("mobile") ? [["Phone app", "http://localhost:4090"]] : []),
];
const start = `## Start here: Docker Compose

You need Docker with Compose 2.17 or later, 12 GB of memory or more given to Docker and 20 GB of
free disk. Nothing else: no Bun, no Node and no database. Open a terminal in this folder.

1. Make this copy's own secrets. Once, before the first start:

   \`\`\`
   docker compose -f setup.yml run --rm setup
   \`\`\`

2. Build and start everything. Run these one after another: the largest images are built by
   themselves, because building them together needs much more memory. The first build takes a while;
   the last command creates the database and loads the data:

   \`\`\`
${builtAlone.map((service) => `   docker compose build ${service}`).join("\n")}
   docker compose up --build -d
   \`\`\`

   If a build is stopped for lack of memory, build the other services one at a time too, with
   \`docker compose build <service>\`, then run the last command again.

3. Watch it come up with \`docker compose ps\`, and read a service's log with \`docker compose logs -f <service>\`.

| Application | Where |
| --- | --- |
${rows.map(([what, where]) => `| ${what} | ${where} |`).join("\n")}

Sign in as \`admin@admin.com\`; the passwords are in \`password_list.txt\`. **They are the published
starting passwords: change them before anyone else can reach this machine.**${chat ? "\nThe chat assistant needs a language model: set `AI_BASE_URL` and `AI_MODEL` in `.env`." : ""}

To stop: \`docker compose down\`. To stop and delete the data as well: \`docker compose down -v\`.

Keep \`.env\` and \`backend/.env\` private: after step 1 they hold this copy's secrets.

Docker Compose is the main way to run this project. The sections below also cover running it on Bun
without Docker, and compiling it into one executable.
`;
writeFileSync(join(folder, "README.md"), readme.replace(title, `${title}\n\n${start}`));

mkdirSync(resolve(to), { recursive: true });
const archive = join(resolve(to), `${model}-docker-compose.zip`);
rmSync(archive, { force: true });
const zip = Bun.spawnSync(["zip", "-q", "-r", "-X", archive, model], {
  cwd: work,
  stderr: "inherit",
});
rmSync(work, { recursive: true, force: true });
if (zip.exitCode !== 0) process.exit(1);
console.log(`${archive} (${generated.length} secrets left blank)`);
