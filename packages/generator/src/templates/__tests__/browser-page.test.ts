/**
 * The page driver every generated browser test uses (`tests/ui/page.ts`), run in a real browser.
 *
 * Two things the hospital's and the service desk's runs on GitHub taught:
 * - A list drawn again under `clickText` took away the mark it had put on the element, and the
 *   press waited a minute for an element that could not come back.
 * - A wait that ran out showed 400 letters of the side menu, and not the dialog standing open, the
 *   message on the screen or whether the change had been sent.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const template = readFileSync(
  join(import.meta.dirname, "../../../templates/tanstack-start-nestjs/tests/ui/page.ts.hbs"),
  "utf-8"
);

/** A search whose answer draws the list anew, as the recipients of a record are. */
const SEARCH = `<main><ul></ul><p id="chosen"></p></main><script>
  const draw = () => { document.querySelector('ul').innerHTML = '<li><label>Ann</label></li><li><label>Bob</label></li>';
    for (const at of document.querySelectorAll('label')) at.onclick = () => { document.querySelector('#chosen').textContent += at.textContent; }; };
  draw();
  // Drawn again as soon as somebody has marked an element: the moment that lost the press.
  let again = 0;
  new MutationObserver((seen) => { if (seen.some((one) => one.type === 'attributes') && again++ < 2) draw(); })
    .observe(document.querySelector('ul'), { subtree: true, attributes: true });
</script>`;

/** A dialog left open over a page with a long menu, and a change that was refused. */
const STUCK = `<nav>${"Menu ".repeat(200)}</nav><main>The record of Ann</main>
  <div role="alertdialog">Delete this record?</div><div data-sonner-toast>It is in use</div>
  <script>fetch('/api/thing', { method: 'DELETE' });</script>`;

const DRIVER = `
import { Page } from "./ui/page.ts";
const html = { "/search": ${JSON.stringify(SEARCH)}, "/stuck": ${JSON.stringify(STUCK)} };
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch(request) {
  const body = html[new URL(request.url).pathname];
  return body ? new Response("<!doctype html><body>" + body, { headers: { "content-type": "text/html" } }) : new Response("no", { status: 409 });
} });
const page = await Page.open();
const out = {};
await page.goto(server.url + "search");
out.pressed = await page.clickText("label", "Bob").then(() => page.evaluate("document.querySelector('#chosen').textContent"), String);
await page.goto(server.url + "stuck");
await page.until("the change to be answered", "performance.getEntriesByName(location.origin + '/api/thing').length");
out.said = await page.until("the list", "false", 300).catch((error) => error.message);
page.close();
await server.stop(true);
console.log("RESULT " + JSON.stringify(out));
process.exit(0);
`;

describe("the page driver of the generated browser tests", () => {
  let folder = "";
  let result: { pressed: string; said: string };

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), "browser-page-"));
    for (const name of ["ui", "harness"]) mkdirSync(join(folder, name));
    writeFileSync(
      join(folder, "ui/page.ts"),
      template.replace("{{now}}", "").replace("{{project.name}}", "")
    );
    writeFileSync(
      join(folder, "harness/config.ts"),
      `export const config = { origin: "http://127.0.0.1", admin: { email: "", password: "" } };`
    );
    writeFileSync(
      join(folder, "harness/testing.ts"),
      `export const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));`
    );
    writeFileSync(join(folder, "drive.ts"), DRIVER);
    const child = Bun.spawn(["bun", "drive.ts"], {
      cwd: folder,
      env: { ...process.env, E2E_UI_PATIENCE_MS: "8000" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [out, err] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    const line = out.split("\n").find((text) => text.startsWith("RESULT "));
    if (!line) throw new Error(`the page driver did not finish: ${out}${err}`);
    result = JSON.parse(line.slice("RESULT ".length));
  }, 60_000);

  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  it("presses an element of a list that is drawn again, and presses it once", () => {
    expect(result.pressed).toBe("Bob");
  });

  it("says what stands open, what the messages say and what was sent when a wait runs out", () => {
    expect(result.said).toContain("Open over it: Delete this record?");
    expect(result.said).toContain("Messages: It is in use");
    expect(result.said).toContain("Last sent: DELETE /api/thing (409)");
    expect(result.said).toContain("It shows: The record of Ann");
    expect(result.said).not.toContain("Menu Menu");
  });
});
