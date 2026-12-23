import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Bun 1.5.0 runs everything in this repository, and nothing runs on Node.
 *
 * `bun run x` alone does not make it so: a tool installed from npm says `#!/usr/bin/env node`, and
 * on a machine that has Node that is what runs it. The unit tests ran on Node that way for months.
 * So a tool is started with `bun --bun`, and this reads every place one can be started from.
 *
 * The WASM build is the one exception (CLAUDE.md, "Bun 1.5.0, and only Bun 1.5.0").
 */
const ROOT = resolve(import.meta.dirname, "../../../../..");
const files = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" })
  .split("\0")
  .filter((file) => file && !/^docs\/|\.generated\.|templates\/wasm/.test(file));
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");
const of = (pattern: RegExp) => files.filter((file) => pattern.test(file));

const NODE = /(?:^|[\s"'(&|;=])(?:node|npm|npx|pnpm|yarn)\s+[-\w./$"']/;
const TOOL =
  /(?<!bun --bun )(?<!bunx --bun )(?<![\w/.-])(?:vite|vitest|vinxi|playwright|docusaurus|mastra|tsc|tsx|tsr|nest|eslint)(?=\s|$)/;
const COMMAND = /(?:run:|&&|\||^)\s*(?:node|npm|npx|pnpm|yarn)\s+[-\w./$"']/;

describe("everything runs on Bun", () => {
  it.each(of(/(^|\/)package\.json(\.hbs)?$/))("%s", (file) => {
    const block = /"scripts":\s*\{([\s\S]*?)\n\s*\}/.exec(read(file))?.[1] ?? "";
    const scripts = [...block.matchAll(/"([^"]+)":\s*"((?:[^"\\]|\\.)*)"/g)];
    const bad = scripts.filter(
      ([, name, run]) =>
        !name!.startsWith("test:wasm") &&
        (NODE.test(run!.replaceAll("--target node", "")) || TOOL.test(run!))
    );
    expect(bad.map(([, name, run]) => `${name}: ${run}`)).toEqual([]);
  });

  it.each(of(/Dockerfile|workflows\/.*\.ya?ml|compose.*\.yml|\.sh(\.hbs)?$/))("%s", (file) => {
    let text = read(file);
    // The jobs that build and open the WASM application, which has no Bun by design.
    if (file === ".github/workflows/ci.yml") {
      text = text.replace(
        /\n {2}(?:generated-wasm-app|wasm-e2e):\n[\s\S]*?(?=\n {2}[\w-]+:\n)/g,
        "\n"
      );
    }
    const bad = text
      .split("\n")
      .filter((line) => !/^\s*(#|echo)/.test(line))
      .filter((line) => /setup-node|FROM node:/.test(line) || COMMAND.test(line));
    expect(bad).toEqual([]);
  });

  it("no script has a Node shebang", () => {
    // The published validators run in other people's sandboxes, which have Node and no Bun.
    const scripts = of(/\.(ts|js|mjs|cjs|sh)$/).filter(
      (file) => !/^website\/html\/|cli-wasm/.test(file)
    );
    expect(scripts.filter((file) => read(file).startsWith("#!/usr/bin/env node"))).toEqual([]);
  });
});
