/**
 * The generated application's two manuals are one document: one page module, a byte copy of
 * which every backend carries, drawn in the application's own colours and made into a PDF by
 * the same renderer in the application and on the website.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseModel } from "../../pipeline/parse-model";
import { renderManual } from "../index";
import { type ManualPage, renderManualPage } from "../page";

const ROOT = join(import.meta.dirname, "../../../../..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf-8");
const COMMON = "packages/generator/templates/common";
const BACKEND = "packages/generator/templates/tanstack-start-nestjs/backend";

const page = renderManual(parseModel(read("common/language/examples/crm.eml.mmd")), {
  name: "CRM",
  version: "1.0.0",
  description: "A manual test",
  stack: "nestjs",
  generatedAt: "2026-01-01T00:00:00.000Z",
});

describe("the manual's page", () => {
  it("is the same module in the generator and in every backend", () => {
    expect(read(`${COMMON}/manual-page.ts`)).toBe(read("packages/generator/src/manual/page.ts"));
    // The browser bundle and the backend both carry it, so it can depend on neither.
    expect(read("packages/generator/src/manual/page.ts")).not.toMatch(/^import /m);
    const service = read(`${BACKEND}/src/modules/bus/manual.service.ts.hbs`);
    expect(service).toContain("renderManualPage(");
    expect(service).not.toContain("<style");
  });

  it("is drawn in the application's colours", () => {
    const { light } = JSON.parse(read(`${COMMON}/design-tokens.json`)) as {
      light: Record<string, string>;
    };
    const root = page
      .slice(page.indexOf(":root"), page.indexOf("}", page.indexOf(":root")))
      .toLowerCase();
    for (const [name, token] of Object.entries({
      bg: "background",
      surface: "surface",
      muted: "muted",
      border: "border",
      text: "foreground",
      soft: "mutedForeground",
      accent: "primary",
    })) {
      expect(root, name).toContain(`--${name}: ${light[token]?.toLowerCase()}`);
    }
  });

  it("gives each business area a colour its words can be read in, light and dark", () => {
    const channel = (value: number) =>
      value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    const light = (hex: string) =>
      [1, 3, 5].reduce(
        (sum, at, i) =>
          sum +
          channel(Number.parseInt(hex.slice(at, at + 2), 16) / 255) *
            ([0.2126, 0.7152, 0.0722][i] ?? 0),
        0
      );
    const contrast = (a: string, b: string) => {
      const [dim = 0, bright = 0] = [light(a), light(b)].sort((x, y) => x - y);
      return (bright + 0.05) / (dim + 0.05);
    };
    const rules = [...page.matchAll(/^\s*\.h\d \{ (.*) \}$/gm)].map((match) =>
      Object.fromEntries(
        [...(match[1] ?? "").matchAll(/--(\w+): (#\w{6})/g)].map((one) => [one[1], one[2] ?? ""])
      )
    );
    expect(rules).toHaveLength(16);
    for (const { band, ink = "", tint = "" } of rules) {
      expect(contrast(ink, tint), `${ink} on ${tint}`).toBeGreaterThanOrEqual(4.5);
      expect(
        contrast(ink, band ? "#fafafa" : "#1a1a1a"),
        `${ink} on the page`
      ).toBeGreaterThanOrEqual(4.5);
      if (band) expect(contrast("#ffffff", band), `white on ${band}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("needs nothing from outside itself", () => {
    expect(page).not.toMatch(/<(link|img)\b|<script[^>]+src=|@import|url\(/);
  });

  it("leads from the contents to places that exist, in the order they are read", () => {
    const contents = page.slice(page.indexOf('<nav class="toc"'), page.indexOf("</nav>"));
    const links = [...contents.matchAll(/href="#([^"]+)"/g)].map((match) => match[1] ?? "");
    expect(links.length).toBeGreaterThan(17);
    const places = links.map((id) => page.indexOf(`id="${id}"`));
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });

  it("puts what a person typed into the page as text", () => {
    const nasty = '<script>alert("1")</script>';
    const field = { label: nasty, control: "Text", help: nasty, choices: [nasty] };
    const entity = {
      id: "a",
      name: nasty,
      help: nasty,
      sections: [{ name: nasty, fields: [field] }],
    };
    const written: ManualPage = {
      name: nasty,
      version: nasty,
      description: nasty,
      generatedAt: "2026-01-01T00:00:00.000Z",
      stack: "nestjs",
      areas: [{ name: nasty, help: nasty, entities: [entity] }],
      processes: [
        {
          id: "p",
          name: nasty,
          on: { to: "a", text: nasty },
          when: nasty,
          steps: [{ label: nasty }],
        },
      ],
      reports: [{ title: nasty, help: nasty }],
    };
    expect(renderManualPage(written)).not.toContain("<script>alert");
  });
});

describe("the manual's PDF", () => {
  it("offers what this copy can do: the application's PDF, the site's module, or printing", () => {
    expect(page).toContain("Print or save as PDF");
    const options = {
      name: "CRM",
      version: "1",
      description: "",
      generatedAt: "2026-01-01T00:00:00.000Z",
    };
    const model = parseModel(read("common/language/examples/crm.eml.mmd"));
    const site = renderManual(model, {
      ...options,
      stack: "browser",
      pdfModule: "https://example.test/manual-pdf/index.js",
    });
    expect(site).toContain('data-module="https://example.test/manual-pdf/index.js"');
    expect(site).toContain("Download as PDF");
  });

  it("is open to everybody for the manual written at generation, from the sign-in page on", () => {
    const written = renderManual(parseModel(read("common/language/examples/crm.eml.mmd")), {
      name: "CRM",
      version: "1",
      description: "",
      pdf: "/api/sys/manual.pdf",
    });
    expect(written).toContain('<a class="button" href="/api/sys/manual.pdf" download>');
    expect(read("packages/generator/src/pipeline/generate-application.ts")).toContain(
      'pdf: "/api/sys/manual.pdf"'
    );
    expect(read(`${BACKEND}/src/modules/sys/sys.controller.ts.hbs`)).toMatch(
      /@Public\(\)\s+@Get\('manual\.pdf'\)/
    );
    expect(read(`${BACKEND}/../frontend/src/routes/auth/login.tsx`)).toContain(
      'href="/manual.html"'
    );
  });

  it("is made with one version of the renderer in the application and on the website", () => {
    const pinned = (JSON.parse(read("package.json")) as { devDependencies: Record<string, string> })
      .devDependencies["takumi-pdf"];
    expect(pinned).toMatch(/^\d+\.\d+\.\d+$/);
    expect(read(`${BACKEND}/package.json.hbs`)).toContain(`"takumi-pdf": "${pinned}"`);
  });
});
