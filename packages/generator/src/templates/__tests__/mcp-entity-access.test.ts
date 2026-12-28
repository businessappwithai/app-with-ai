/**
 * Regression: the application's MCP server answered past `%%rbac`.
 *
 * `POST /api/mcp` sat behind SessionAuthGuard alone. EntityAccessGuard reads the entity
 * from `request.params.entity`, and the one MCP route has no such parameter, so the guard
 * would have seen nothing even if it had been there: a Support Agent refused an entity on
 * /bus could list and read it through `list_<entity>` / `read_<entity>`, and `tools/list`
 * named every entity to everyone. The decision now lives in EntityAccessPolicy, which the
 * guard and the MCP service both ask. What the running server answers is held by generated
 * suite 31-app-mcp; this holds the templates to the shape that makes it so.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const TEMPLATES = join(import.meta.dirname, "../../../templates/tanstack-start-nestjs");
const read = (path: string) => readFileSync(join(TEMPLATES, path), "utf8");

const service = read("backend/src/modules/mcp/mcp.service.ts");
const guard = read("backend/src/modules/auth/guards/entity-access.guard.ts.hbs");
const policy = read("backend/src/modules/auth/entity-access.policy.ts.hbs");
const state = read("backend/src/modules/mcp/mcp-state.ts");

/** The body of one method, from its signature to the next method at the same indent. */
function method(source: string, signature: string): string {
  const start = source.indexOf(signature);
  expect(start, `${signature} not found`).toBeGreaterThan(-1);
  const next = source.indexOf("\n  private ", start + signature.length);
  const nextPublic = source.indexOf("\n  async ", start + signature.length);
  const ends = [next, nextPublic].filter((i) => i > -1);
  return source.slice(start, ends.length ? Math.min(...ends) : undefined);
}

describe("the MCP server asks the same %%rbac policy as the REST guard", () => {
  it("the guard is an adapter over EntityAccessPolicy, not a second decision", () => {
    expect(guard).toContain("policy.check(");
    expect(guard).not.toContain("capabilities.decide(");
    expect(policy).toContain("this.capabilityService!.decide(");
  });

  it("every entity tool call is checked by the policy before it reaches a service", () => {
    const callTool = method(service, "async callTool(");
    for (const action of ["read", "list", "actions", "create", "update", "delete", "transition"]) {
      const branch = callTool.slice(callTool.indexOf(`case "${action}"`));
      const checked = branch.indexOf("this.policy.check(");
      const handled = branch.search(/this\.handle[A-Z]/);
      expect(checked, `${action}_ never asks the policy`).toBeGreaterThan(-1);
      expect(checked, `${action}_ reaches its handler before the policy`).toBeLessThan(handled);
    }
  });

  it("tools/list is filtered by what the caller's roles allow", () => {
    const listTools = method(service, "async listTools(");
    expect(listTools).toContain("this.policy.allows(");
    expect(listTools).toContain('if (!allowed.has("read")) continue;');
  });

  it("a refused entity answers as a missing one", () => {
    expect(service).toContain("if (err instanceof AccessDenied) return notAvailable();");
    expect(service).toContain("if (status === 404) return notAvailable();");
    // A constraint violation answers as REST does (UNIQUE_VIOLATION), not as a JSON-RPC 500.
    expect(service).toContain("mapDatabaseError(err, method)");
    expect(policy).toContain("throw new AccessDenied(");
  });

  it("writes name the version they were read at", () => {
    const callTool = method(service, "async callTool(");
    for (const action of ["update", "transition"]) {
      const branch = callTool.slice(callTool.indexOf(`case "${action}"`));
      expect(
        branch.indexOf("versionRequired()"),
        `${action}_ runs without a version`
      ).toBeGreaterThan(-1);
    }
  });

  it("offers the tools the chat assistant reads the person and the application through", () => {
    for (const name of ["session_me", "catalog_entities", "catalog_admin_pages", "app_info"]) {
      expect(service).toContain(`name: "${name}"`);
      expect(service).toContain(`case "${name}":`);
    }
    expect(service).toContain("name: `actions_${entity}`");
    expect(service).toContain("this.busService.list(");
    expect(service).toContain("this.transitionService.awaitingCondition(");
  });
});

describe("the MCP state secret has no published fallback", () => {
  it("never signs with another service's secret or a constant", () => {
    expect(state).not.toContain("BETTER_AUTH_SECRET");
    expect(state).not.toContain("mcp-state-dev-only");
    expect(state).toContain('process.env.NODE_ENV === "production"');
  });
});
