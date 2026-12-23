/**
 * What every page of the platform asked for, wrongly, until it was seen in a browser: a font from
 * Google that no style used, Monaco from "/vs", which is another application's page when the platform lives under
 * /report, and GET …/copilotkit/info, which this runtime answers with a 405.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const SRC = join(import.meta.dir, "../../..");

describe("requests every page makes", () => {
  test("Monaco is loaded from under the platform's own path", () => {
    const wrapper = readFileSync(join(SRC, "components/sql-editor/monaco-editor-wrapper.tsx"), "utf8");
    expect(wrapper).toContain("vs: `${import.meta.env.BASE_URL}vs`");
  });

  test("nothing is fetched from another company's servers", () => {
    for (const file of ["routes/__root.tsx", "server.ts"]) {
      expect(readFileSync(join(SRC, file), "utf8"), file).not.toMatch(/fonts\.g|telemetry\.copilotkit/);
    }
  });

  test("every CopilotKit provider speaks to the runtime's one address", async () => {
    const providers: string[] = [];
    for await (const file of new Bun.Glob("**/*.tsx").scan(SRC)) {
      const text = readFileSync(join(SRC, file), "utf8");
      for (const [tag] of text.matchAll(/<CopilotKit\s[^>]*>/g)) {
        providers.push(file);
        expect(tag, file).toContain("useSingleEndpoint");
      }
    }
    expect(providers.length).toBeGreaterThan(10);
  });
});
