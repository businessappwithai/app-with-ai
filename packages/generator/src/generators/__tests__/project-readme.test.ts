/**
 * The README at the root of a generated project describes what that project holds, and nothing else:
 * a project written without the chat assistant or the phone app must not explain how to start one.
 */
import { describe, expect, it } from "vitest";
import type { ReportingPack } from "../../reporting/pack";
import {
  type ProjectReadmeOptions,
  renderProjectReadme,
  stripServerSections,
} from "../project-readme";

const pack = {
  access: { appPassword: "admin123", reportPassword: "admin" },
} as unknown as ReportingPack;
const all: ProjectReadmeOptions = {
  name: "Northwind CRM",
  description: "Sales",
  backendPort: 4001,
  frontendPort: 4000,
  chat: true,
  mobile: true,
  tests: true,
  reportingPack: pack,
};

describe("the root README", () => {
  it("explains how to start, stop and configure all four applications", () => {
    const readme = renderProjectReadme(all);
    expect(readme).toContain("This project holds four applications");
    for (const text of [
      "./start.sh --docker",
      "docker compose up --build -d",
      "./stop.sh --volumes",
      "./start.sh --compiled",
      "bun build --compile",
      "docker compose stop report",
      "docker compose stop gateway assistant",
      "docker compose stop mobile mobile-api",
      "bun reporting/run-reporting.ts",
      "bun assistant/scripts/run-chat.ts",
      "bun mobile/run-mobile.ts",
      "`AI_BASE_URL`",
      "`MOBILE_PUBLIC_ORIGIN`",
      "`REPORT_ENCRYPTION_KEY`",
      "DATABASE_URL=postgresql://<user>:<password>@localhost:5432/northwind_crm",
    ]) {
      expect(readme).toContain(text);
    }
    expect(readme).not.toMatch(/undefined|\[object|needs? Node/);
  });

  it("has every section its contents list links to", () => {
    const readme = renderProjectReadme(all);
    const anchors = [...readme.matchAll(/^#+ (.+)$/gm)].map((m) =>
      (m[1] ?? "")
        .toLowerCase()
        .replace(/[^a-z0-9 -]/g, "")
        .replaceAll(" ", "-")
    );
    for (const [, link] of readme.matchAll(/\]\(#([^)]+)\)/g)) expect(anchors).toContain(link);
  });

  it("leaves out an application the project does not have", () => {
    const readme = renderProjectReadme({ ...all, chat: false, mobile: false });
    expect(readme).toContain("This project holds two applications");
    expect(readme).not.toMatch(/chat assistant|phone app|AI_BASE_URL|MOBILE_|4080|4090/i);
    expect(readme).toContain("http://localhost:3100");
  });

  it("keeps only the code section where there is no server and no container", () => {
    const readme = stripServerSections(renderProjectReadme(all));
    expect(readme).toContain("# Install dependencies\nbun install");
    expect(readme).toContain("cd backend && bun run db:setup");
    expect(readme).not.toMatch(/docker|start\.sh|<!--/i);
  });
});
