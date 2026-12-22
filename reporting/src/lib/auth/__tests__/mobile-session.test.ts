import { describe, expect, test } from "bun:test";
import { mobileMayReach } from "../mobile-session";

const may = (path: string, method = "GET") =>
  mobileMayReach({ method, url: `http://localhost:3100${path}` });

describe("what the phone app's session reaches", () => {
  test("the reads the phone app makes, with or without a base path", () => {
    for (const path of [
      "/api/reports?page=0&pageSize=100",
      "/api/reports/r-1",
      "/api/reports/r-1/data?page=0",
      "/api/charts",
      "/api/charts/c-1/data",
      "/api/dashboards/d-1",
      "/api/dashboards/d-1/widgets",
      "/api/search?q=beds",
      "/report/api/reports/r-1/data",
    ]) {
      expect(may(path), path).toBe(true);
    }
  });

  test("nothing it has no screen for, and no write", () => {
    for (const path of [
      "/api/queries",
      "/api/queries/q-1",
      "/api/reports/r-1/export",
      "/api/sql/execute",
      "/api/admin/users",
      "/api/mcp",
      "/api/data-sources",
      "/_serverFn/listReports",
      "/reports",
    ]) {
      expect(may(path), path).toBe(false);
    }
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      expect(may("/api/reports/r-1", method), method).toBe(false);
    }
  });
});
