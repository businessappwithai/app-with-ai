import { describe, expect, it } from "vitest";
import type { AgentDefinition } from "@lap/agent-domain";
import { selectAgents } from "./agentSelection.js";

const def = (code: string) => ({ code }) as AgentDefinition;
const installed = [def("shipping-information"), def("yard-operations"), def("business-application")];

describe("selectAgents (ADR-0015)", () => {
  it("unset: every package, shipping-information first as before", () => {
    const s = selectAgents(installed);
    expect(s.agents.map((a) => a.code)).toEqual(["shipping-information", "yard-operations", "business-application"]);
    expect(s.defaultCode).toBe("shipping-information");
  });

  it("ENABLED_AGENTS narrows the picker, in its own order, and the first opens", () => {
    const s = selectAgents(installed, { enabled: ["business-application", "yard-operations"] });
    expect(s.agents.map((a) => a.code)).toEqual(["business-application", "yard-operations"]);
    expect(s.defaultCode).toBe("business-application");
  });

  it("DEFAULT_AGENT chooses among the enabled", () => {
    expect(selectAgents(installed, { enabled: ["business-application", "yard-operations"], defaultAgent: "yard-operations" }).defaultCode)
      .toBe("yard-operations");
  });

  it("refuses a name that is not installed, or a default that is not enabled", () => {
    expect(() => selectAgents(installed, { enabled: ["crm-mobile"] })).toThrowError(/not installed/);
    expect(() => selectAgents(installed, { enabled: ["yard-operations"], defaultAgent: "shipping-information" }))
      .toThrowError(/not an enabled/);
  });
});
