#!/usr/bin/env bun
/**
 * Signs in to a running generated application and holds every shipped language to the
 * English one: labels, screen and API messages, direction, no key on screen, and the
 * model's status flows listed. Leaves a screenshot of each screen in each language.
 */
import { chromium, type ConsoleMessage } from "playwright";
import { mkdirSync, readFileSync } from "node:fs";
import { neededKeys, parseMessages } from "../../../packages/generator/src/i18n/catalogue";
const [dir, name, shots] = process.argv.slice(2) as [string, string, string];
if (!dir || !name || !shots)
  throw new Error("usage: bun verify-languages.ts <app-dir> <name> <screenshot-dir>");
mkdirSync(shots, { recursive: true });
let failed = false;
const base = "http://localhost:4000";
const read = (f: string) => JSON.parse(readFileSync(`${dir}/i18n/${f}`, "utf8"));
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH;
const browser = await chromium.launch(executablePath ? { executablePath } : {});
const context = await browser.newContext({ viewport: { width: 1366, height: 850 } });
const page = await context.newPage();
await page.goto(base);
await page.locator('input[type="email"]').fill("admin@admin.com");
await page.locator('input[type="password"]').fill("admin123");
await page.locator('button[type="submit"]').click();
await page.waitForURL(/dashboard/, { timeout: 180000 });
const get = async (path: string, locale?: string) => {
  const r = await context.request.get(base + path, {
    headers: locale ? { "Accept-Language": locale } : {},
  });
  return { status: r.status(), body: await r.json() };
};
const english = (await get("/api/i18n/en/dictionary")).body.entries;
const tables = (await get("/api/sys/tables?limit=500")).body;
const entity = (tables.data ?? tables)
  .map((t: { table_name?: string }) => t.table_name)
  .find((t: string | undefined) => t?.startsWith("bus_"))
  ?.slice(4)
  .replaceAll("_", "-");
const hasStateFlows = /kind:\s*state\b/.test(readFileSync(`${dir}/model/model.eml.mmd`, "utf8"));
for (const locale of ["en", "zh", "hi", "es", "fr", "ar"]) {
  const bad: string[] = [];
  const dictionary = (await get(`/api/i18n/${locale}/dictionary`)).body.entries;
  const missing = Object.keys(english).filter((k) => !dictionary[k]?.name);
  const same = Object.keys(english).filter(
    (k) => dictionary[k]?.name === english[k].name && /[a-z]{3}/.test(english[k].name)
  ).length;
  if (missing.length) bad.push(`labels missing ${missing.length}: ${missing.slice(0, 5)}`);
  if (!["en", "es", "fr"].includes(locale) && same) bad.push(`${same} labels identical to English`);
  const forms = new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
  for (const file of ["ui", "api"]) {
    const served =
      file === "ui"
        ? (await get(`/api/i18n/${locale}/ui`)).body.messages
        : read(`${locale}/${file}.json`);
    const gone = [
      ...neededKeys(
        parseMessages(readFileSync(`${dir}/i18n/en/${file}.json`, "utf8")),
        forms
      ).keys(),
    ].filter((k) => !served[k]);
    if (gone.length) bad.push(`${file} missing ${gone.length}: ${gone.slice(0, 5)}`);
  }
  await context.addCookies([{ name: "app_language", value: locale, url: base }]);
  const refusal = (await get("/api/bus/bus_no_such_thing", locale)).body.message;
  const seen: string[] = [];
  const onConsole = (m: ConsoleMessage) => {
    if (
      /label|i18n|translation/i.test(m.text()) &&
      (m.type() === "warning" || m.type() === "error")
    )
      seen.push(m.text().slice(0, 150));
  };
  const onError = (e: Error) => seen.push(`pageerror ${e.message.slice(0, 150)}`);
  page.on("console", onConsole);
  page.on("pageerror", onError);
  for (const path of ["/dashboard", `/${entity}`, `/${entity}?new=1`, "/admin/state-flows"]) {
    await page.goto(base + path);
    await page
      .locator(".animate-spin")
      .first()
      .waitFor({ state: "detached", timeout: 120000 })
      .catch(() => bad.push(`${path} still loading`));
    await page.waitForTimeout(1500);
    const info = await page.evaluate(() => ({
      lang: document.documentElement.lang,
      dir: document.documentElement.dir,
      keys: document.body.innerText.match(
        /\b(window|field|tab|list|category|section|status|action)\.[a-z0-9_]+\.?[a-z0-9_.]*/g
      ),
      chars: document.body.innerText.length,
    }));
    if (info.lang !== locale || info.dir !== (locale === "ar" ? "rtl" : "ltr"))
      bad.push(`${path} lang=${info.lang} dir=${info.dir}`);
    if (info.keys) bad.push(`${path} shows keys ${[...new Set(info.keys)].slice(0, 4)}`);
    if (info.chars < 80) bad.push(`${path} is empty`);
    if (
      path === "/admin/state-flows" &&
      hasStateFlows &&
      (await page.locator('[data-testid^="model-flow-"]').count()) === 0
    )
      bad.push("state flows page lists none of the model's flows");
    const shot =
      path === "/dashboard"
        ? "dashboard"
        : path.endsWith("new=1")
          ? "new"
          : path.endsWith("state-flows")
            ? "state-flows"
            : "list";
    await page.screenshot({ path: `${shots}/${name}-${locale}-${shot}.png` });
  }
  // An empty form is refused in the reader's language, never in the validator's own English.
  await page.goto(`${base}/${entity}?new=1`);
  await page
    .locator(".animate-spin")
    .first()
    .waitFor({ state: "detached", timeout: 120000 })
    .catch(() => undefined);
  await page.locator('button[type="submit"]').last().click();
  await page.waitForTimeout(1500);
  if ((await page.locator("body").innerText()).includes("Invalid input"))
    bad.push("form errors are not translated");
  // At a phone's width no table may widen the page; right to left is where it did.
  await page.setViewportSize({ width: 375, height: 800 });
  for (const path of ["/admin/users", "/admin/roles", "/admin/access-controls"]) {
    await page.goto(base + path);
    await page.waitForLoadState("networkidle");
    const over = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    if (over > 4) bad.push(`${path} scrolls sideways by ${over}px at 375px`);
  }
  await page.setViewportSize({ width: 1366, height: 850 });
  page.off("console", onConsole);
  page.off("pageerror", onError);
  bad.push(...[...new Set(seen)].slice(0, 3));
  if (bad.length) failed = true;
  console.log(
    `${bad.length ? "FAIL" : "PASS"} ${name} ${locale} labels=${Object.keys(english).length} refusal="${refusal}" ${bad.join("; ")}`
  );
}
await browser.close();
if (failed) process.exit(1);
