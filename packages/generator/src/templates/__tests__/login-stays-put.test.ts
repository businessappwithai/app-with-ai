/**
 * The sign-in form does not move while a person is using it.
 *
 * The seeded accounts are read after the form is drawn and listed under it. The page centred the
 * form, so the list pushed it up 175 pixels as it arrived, and a press on Sign In at that moment
 * landed where the button had been: nothing was sent and nothing was said.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const page = readFileSync(
  join(
    import.meta.dirname,
    "../../../templates/tanstack-start-nestjs/frontend/src/routes/auth/login.tsx"
  ),
  "utf8"
);

describe("the sign-in form", () => {
  it("is placed from the top of the page, so what arrives under it cannot move it", () => {
    const outer = page.match(/className="([^"]*min-h-screen[^"]*)"/)?.[1] ?? "";
    expect(outer).toContain("items-start");
    expect(outer).not.toContain("items-center");
  });

  it("lists the accounts that arrive late after the form, not above it", () => {
    expect(page.indexOf("demoAccounts.length > 0")).toBeGreaterThan(page.indexOf("</form>"));
  });

  it("shows the way to the manual under the form, before the long list of accounts", () => {
    const link = page.indexOf('href="/manual.html"');
    expect(link).toBeGreaterThan(page.indexOf("</form>"));
    expect(link).toBeLessThan(page.indexOf("demoAccounts.length > 0"));
  });
});
