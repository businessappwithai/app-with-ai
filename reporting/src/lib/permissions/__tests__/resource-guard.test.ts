import { describe, expect, test } from "bun:test";
import { administrator, analyst, viewer } from "@/lib/agent/__tests__/roles";
import { AppError, classify } from "@/lib/errors/app-error";
import {
  assertAnyPermission,
  assertOwnerOrAdmin,
  assertPermission,
  refuseUnlessOwnerOrAdmin,
  refuseWithoutPermission,
} from "../resource-guard";

function thrown(run: () => void): AppError {
  try {
    run();
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error("expected a refusal");
}

/*
 * The services throw where the routes used to return a response. A route's caller must not be
 * able to tell the difference: same status, same code, same words.
 */
describe("a thrown refusal says what the returned one said", () => {
  test("a role without the grant", async () => {
    const response = refuseWithoutPermission(viewer, "report", "delete");
    if (!response) throw new Error("the viewer was allowed to delete a report");
    const body = (await response.json()) as { error: { code: string; message: string } };

    const error = thrown(() => assertPermission(viewer, "report", "delete"));
    const answered = classify(error);
    expect(answered.status).toBe(response.status);
    expect(answered.code).toBe(body.error.code);
    expect(answered.message).toBe(body.error.message);
    expect(answered.message).toBe("You do not have permission to delete reports");
  });

  test("someone else's row", async () => {
    const response = refuseUnlessOwnerOrAdmin(analyst, "someone-else", "chart");
    if (!response) throw new Error("the analyst was allowed to change another's chart");
    const body = (await response.json()) as { error: { code: string; message: string } };

    const answered = classify(thrown(() => assertOwnerOrAdmin(analyst, "someone-else", "chart")));
    expect(answered.status).toBe(403);
    expect(answered.code).toBe(body.error.code);
    expect(answered.message).toBe(body.error.message);
  });
});

describe("who passes", () => {
  test("the owner, and an administrator, may change a row", () => {
    expect(() => assertOwnerOrAdmin(analyst, analyst.id, "report")).not.toThrow();
    expect(() => assertOwnerOrAdmin(administrator, "someone-else", "report")).not.toThrow();
  });

  test("a row with no recorded owner is an administrator's to change", () => {
    expect(() => assertOwnerOrAdmin(analyst, null, "report")).toThrow(AppError);
  });

  test("any one of several grants is enough", () => {
    expect(() =>
      assertAnyPermission(analyst, "job", ["create", "execute"], "You do not have permission to create jobs")
    ).not.toThrow();
    const error = thrown(() =>
      assertAnyPermission(viewer, "job", ["create", "execute"], "You do not have permission to create jobs")
    );
    expect(error.message).toBe("You do not have permission to create jobs");
  });

  test("monitoring rules are named in a refusal", () => {
    expect(thrown(() => assertPermission(viewer, "monitoring_rule", "view")).message).toBe(
      "You do not have permission to view monitoring rules"
    );
  });
});
