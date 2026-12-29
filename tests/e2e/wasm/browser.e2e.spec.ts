/**
 * The hosted generator page, and the application it produces, in a real browser.
 *
 * This is the half no unit test can reach. Everything interesting here is a
 * browser behaviour rather than a code path: a Service Worker that never sees a
 * `Cookie` header, a Node-API shim that must not claim to be Node, an IndexedDB
 * name that has to differ per application, a page embedded in an iframe that
 * cross-origin isolation would refuse to render. Each of those was a bug found
 * by opening the page, and each is asserted below.
 *
 * The suite runs the page the way a reader does — choose a model, generate, run,
 * sign in, use the application — because that sequence is the product. Splitting
 * it into isolated tests would mean booting PostgreSQL-on-WebAssembly once per
 * test, which is ten seconds each; instead the phases share a page through
 * `test.describe.serial`, and a failure early stops the ones that depend on it.
 */

import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, type FrameLocator, type Page, test } from "@playwright/test";

/**
 * Where the run leaves pictures of what it saw.
 *
 * Playwright keeps screenshots only for failures, which is the wrong way round
 * for a suite whose subject is a user interface: the interesting artefact is
 * what a passing run looked like. These are what a QA write-up is assembled
 * from, and what makes "the application works" checkable by someone who was not
 * watching.
 */
const SHOTS = new URL("../../../pics/wasm-e2e/", import.meta.url).pathname;

async function shoot(page: Page, name: string) {
  await mkdir(SHOTS, { recursive: true });
  // Named for what they show rather than numbered by order: Playwright may
  // restart a worker, and a counter that resets mid-run silently overwrites the
  // earlier picture with a later one under the same number.
  await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: false });
}

/** The generated application lives in an iframe; everything about it is in there. */
const app = (page: Page): FrameLocator => page.frameLocator("#frame");

/** Console errors that are the page's own fault, as opposed to the noise below. */
const IGNORED_CONSOLE = [
  // The page probes for the PGlite served beside it with a HEAD request; a 404
  // there is the probe working (and the run step then says what is missing).
  /assets\/vendor\/pglite/,
  // `/api/auth/me` before sign-in is how the application discovers it has no
  // session. A 401 is the answer, not a failure.
  /401/,
  // The guide ships no favicon. Adding a binary file to quiet a test would be a
  // worse trade than saying so here.
  /favicon\.ico/,
  // The published guide carries the site's Google tag. It is a third-party script the
  // page is not responsible for, and it fails to load wherever that host is blocked.
  /googletagmanager\.com/,
];

function watchConsole(page: Page): string[] {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    // A failed request logs "Failed to load resource: … 404" with the URL in the
    // location rather than the text, so filtering on the text alone cannot tell
    // a missing favicon from a broken application.
    const text = `${message.text()} ${message.location()?.url ?? ""}`;
    if (IGNORED_CONSOLE.some((pattern) => pattern.test(text))) return;
    problems.push(text.trim());
  });
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  return problems;
}

/**
 * Fill in enough of a dictionary-driven form for the write to be accepted.
 *
 * Which fields are mandatory comes from `sys_field`, seeded from the model — so
 * a test that filled a fixed list of columns would be testing the CRM rather
 * than the mechanism, and would break on the next model. Every required control
 * is found by its own marker and given something of the right shape instead.
 */
async function fillMandatoryFields(frame: FrameLocator, name?: string) {
  // Not every entity has a `name`: a person is a first name and a last name,
  // and the loop below fills those like any other required text column.
  if (name !== undefined) await frame.locator("#field-name").fill(name);

  for (const field of await frame.locator(".field:has(.field__required)").all()) {
    const select = field.locator("select.field__input");
    if (await select.count()) {
      // A mandatory list column needs one of its own values, which makes this a
      // check of the enum seed as well as of the write path.
      const options = await select.locator("option").all();
      let chosen = false;
      for (const option of options) {
        const value = await option.getAttribute("value");
        if (value) {
          await select.selectOption(value);
          chosen = true;
          break;
        }
      }
      // A mandatory reference whose parent table is empty has nothing to offer,
      // and the control says so and disables itself rather than inviting someone
      // to type a uuid. Failing here names the missing record, because the
      // alternative — a silent skip — reappears as an unexplained 422 on save.
      if (!chosen) {
        const label = await field.locator(".field__label").innerText();
        const note = await select.locator("option").first().innerText();
        throw new Error(`Required field "${label}" has nothing to select: ${note}`);
      }
      continue;
    }

    const input = field.locator("input.field__input, textarea.field__input");
    if (!(await input.count())) continue;
    if (await input.isDisabled()) continue;
    if ((await input.inputValue()) !== "") continue;

    const type = await input.getAttribute("type");
    await input.fill(type === "number" ? "1" : type === "date" ? "2026-01-01" : "E2E");
  }
}

async function signIn(page: Page, email = "admin@admin.com", password = "admin") {
  await expect(app(page).locator(".login__form")).toBeVisible({ timeout: 180_000 });
  await app(page).locator("#email").fill(email);
  await app(page).locator("#password").fill(password);
  await app(page).locator(".login__form button[type=submit]").click();
  await expect(app(page).locator(".masthead")).toBeVisible({ timeout: 60_000 });
}

/**
 * Read a set of labels, comparably.
 *
 * `innerText` returns text as it is *rendered*, and several of these labels are
 * uppercased by CSS. Asserting on the rendered casing would tie the test to a
 * styling decision it has no opinion about.
 */
async function labelsOf(frame: FrameLocator, selector: string): Promise<string[]> {
  await expect(frame.locator(selector).first()).toBeVisible();
  return (await frame.locator(selector).allInnerTexts()).map((text) =>
    text.trim().toLocaleLowerCase()
  );
}

test.describe.serial("@browser generating and running the CRM", () => {
  let page: Page;
  let problems: string[];

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    problems = watchConsole(page);
  });

  test.afterAll(async () => {
    await page.close();
  });

  test("the page opens on the CRM example", async () => {
    await page.goto("/guide/run-in-browser.html");
    await expect(page.locator("#choice-crm")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#model-summary")).toContainText("crm.eml.mmd");
    await expect(page.locator("#app-name")).toHaveValue("Acme CRM");
    await shoot(page, "model-chosen");
  });

  test("the build monitor appears with the model and reports the check", async () => {
    // The bar is about the whole build, so it exists from the moment there is
    // something to build — and the first phase it reports is the checker, which
    // runs before anything is generated.
    await expect(page.locator("#build")).toBeVisible();
    await expect(page.locator("#build-phases .build__phase").first()).toHaveAttribute(
      "data-state",
      "done"
    );

    const check = page.locator('#build-phases [data-phase="check"]');
    await expect(check).toHaveAttribute("data-state", "done");
    // A clean model reports nothing louder than a count.
    await expect(page.locator("#diagnostics")).toBeHidden();
  });

  test("generating compiles the whole model", async () => {
    // The tests below start from an application whose business tables are empty (a
    // User has to be created before an Account has an owner), and the published
    // page defaults to ten sample rows per entity.
    await page.locator("#sample-records").selectOption("0");
    await page.locator("#generate").click();
    await expect(page.locator("#result.is-shown .tally")).toBeVisible({ timeout: 120_000 });

    const tally: Record<string, string> = {};
    for (const cell of await page.locator(".tally__cell").all()) {
      tally[(await cell.locator(".tally__label").innerText()).trim()] = (
        await cell.locator(".tally__value").innerText()
      ).trim();
    }

    expect(tally.Entities).toBe("17");
    // 10 and 14: a record moves by its action buttons, so no rule or saga
    // moves it; the tenth rule, caseResolution, refuses a case resolved without
    // notes. The processes are the nine status flows and the five sagas.
    expect(tally.Rules).toBe("10");
    expect(tally.Processes).toBe("14");
    // 88: the CRM model declares a `%%rbac … .read` rule per entity on top of
    // its write restrictions, which is what gives each seeded role its own
    // set of windows, and 64 moves, each the button of the roles it names.
    // website/html/models/crm.eml.mmd is the copy this page loads and it must stay identical to
    // common/language/examples/crm.eml.mmd — they had drifted, and this number is
    // what noticed.
    expect(tally["Access rules"]).toBe("132");

    await expect(page.locator("#build-phases .build__phase").nth(2)).toHaveAttribute(
      "data-state",
      "done"
    );
    await shoot(page, "generated");
  });

  test("running it boots PostgreSQL and reaches sign-in", async () => {
    await page.locator("#run").click();
    await expect(page.locator("#stage.is-shown")).toBeVisible({ timeout: 60_000 });
    await expect(app(page).locator(".login__form")).toBeVisible({ timeout: 180_000 });
  });

  test("the progress bar tracks the boot from inside the frame", async () => {
    // The application posts its own boot phases to whoever embedded it, so this
    // is the real thing rather than a timer: without it the bar could only
    // report "started the iframe" and then guess for ten seconds.
    await expect(page.locator("#build-phases .build__phase").nth(4)).toHaveAttribute(
      "data-state",
      "done",
      { timeout: 180_000 }
    );
    await expect(page.locator("#build")).toHaveAttribute("data-state", "done");
    await expect(page.locator("#build-pct")).toHaveText("100%");
    await expect(page.locator("#build-label")).toContainText("running");
    await shoot(page, "progress-complete");
  });

  test("the seeded administrator can sign in", async () => {
    await signIn(page);
    await expect(app(page).locator(".masthead")).toContainText("Acme CRM");
    await shoot(page, "signed-in");
  });

  test("the dashboard groups entities by the categories the model declared", async () => {
    const groups = await labelsOf(app(page), ".category__name");
    expect(groups).toContain("accounts and contacts");
    expect(groups).toContain("sales pipeline");
    // The dictionary is a group of its own, and is what every screen reads from.
    expect(groups).toContain("application dictionary");
    await shoot(page, "dashboard");
  });

  test("a screen left before its data came draws nothing over the next one", async () => {
    const frame = app(page);
    const main = frame.locator(".outlet");
    // Every answer the first screen waits for comes after the second is drawn.
    const leave = (path: string, slow: string) =>
      frame.locator("body").evaluate(
        async (_body, [from, late]) => {
          const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
          const real = window.fetch;
          window.fetch = async (input, init) => {
            if (String(input).includes(late!)) await pause(1500);
            return real(input, init);
          };
          window.location.hash = from!;
          await pause(200);
          window.location.hash = "/processes";
          await pause(3000);
          window.fetch = real;
        },
        [path, slow]
      );
    const save = frame.locator(".actionbar .btn--primary");

    await frame.locator(".card__name", { hasText: "Audit Log" }).first().click();
    await leave("/", "/sys/model-summary");
    await expect(main.locator(".rule__name").first()).toBeVisible();
    await expect(main.locator(".category")).toHaveCount(0);

    // A form that arrives late must not make the action bar's Save its own.
    await leave("/entity/account/new", "/fields/form");
    await expect(main.locator(".rule__name").first()).toBeVisible();
    await expect(main.locator(".record")).toHaveCount(0);
    await expect(save).toBeDisabled();

    await frame.locator(".masthead__name").click();
    await expect(main.locator(".category").first()).toBeVisible();
  });

  test("an entity grid and its form are built from the dictionary", async () => {
    await app(page).locator(".card__name", { hasText: "Account" }).first().click();
    await expect(app(page).locator(".listbar")).toBeVisible();

    await app(page).locator(".actionbar button:nth-of-type(2)").click();
    await expect(app(page).locator("#field-name")).toBeVisible();

    const labels = await labelsOf(app(page), ".field__label");
    // These come from `sys_field`, seeded from the model — not from a template
    // that happens to know what an account is.
    expect(labels).toContain("name");
    expect(labels).toContain("account type");
    await shoot(page, "record-form");
  });

  /**
   * Account requires an owner, and an owner is a User.
   *
   * A generated application starts with every business table empty, so the
   * first Account cannot be created until a User exists — which is exactly
   * what the model says, and what the form now enforces: `owner_id` is a
   * lookup on `bus_user`, and a lookup with nothing to offer is disabled.
   * Creating the parent first is the user's real path through this, so it is
   * the test's path too.
   */
  test("a user can be created, so an account has an owner to point at", async () => {
    await app(page).locator(".masthead__name").click();
    await app(page).locator(".card__name", { hasText: "User" }).first().click();
    await expect(app(page).locator(".listbar")).toBeVisible();

    await app(page).locator(".actionbar button:nth-of-type(2)").click();
    await expect(app(page).locator(".field__label").first()).toBeVisible();
    await fillMandatoryFields(app(page));

    await app(page).locator(".actionbar .btn--primary").first().click();
    await expect(app(page).locator(".table")).toBeVisible({ timeout: 30_000 });
  });

  test("a record can be created and comes back in the grid", async () => {
    await app(page).locator(".masthead__name").click();
    await app(page).locator(".card__name", { hasText: "Account" }).first().click();
    await expect(app(page).locator(".listbar")).toBeVisible();
    await app(page).locator(".actionbar button:nth-of-type(2)").click();
    await expect(app(page).locator("#field-name")).toBeVisible();

    await fillMandatoryFields(app(page), "E2E Account");

    // The owner lookup is a real select over `bus_user` now, so this asserts
    // the row created above is what got chosen — not that a uuid was typed
    // into a text box, which is what this step used to prove.
    const owner = app(page).locator('select[name="owner_id"]');
    await expect(owner).toBeEnabled();
    expect(await owner.inputValue()).not.toBe("");

    await app(page).locator(".actionbar .btn--primary").first().click();

    // Landing back on the grid is the success signal: the record panel replaces
    // itself with the listing once the write goes through.
    await expect(app(page).locator(".table")).toBeVisible({ timeout: 30_000 });
    await expect(app(page).locator(".table")).toContainText("E2E Account");
  });

  /**
   * The grid's CSV download, exercised where it actually runs.
   *
   * The rows are fetched rather than read off the screen, cells go through
   * the same formatter and the same server-resolved labels the table renders
   * with, and the file leads with a byte order mark so Excel reads it as
   * UTF-8. The account created above is what the file has to contain — an
   * export that downloads an empty document would look like working software
   * from the outside.
   */
  test("the grid downloads its rows as CSV", async () => {
    await app(page).locator(".masthead__name").click();
    await app(page).locator(".card__name", { hasText: "Account" }).first().click();
    await expect(app(page).locator(".listbar")).toBeVisible();

    const button = app(page).locator('[data-testid="export-csv"]');
    await expect(button).toBeVisible();
    await expect(button).toBeEnabled();

    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 60_000 }),
      button.click(),
    ]);

    expect(download.suggestedFilename()).toMatch(/^account-\d{4}-\d{2}-\d{2}\.csv$/);

    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
    const text = Buffer.concat(chunks).toString("utf8");

    // The BOM, then a header row of the grid's own column names, then the
    // record. `\r\n` because RFC 4180 says so and because a reader that
    // splits on it must find whole rows.
    expect(text.charCodeAt(0)).toBe(0xfeff);
    const [header, ...rows] = text.slice(1).split("\r\n");
    expect(header.toLowerCase()).toContain("name");
    expect(rows.join("\n")).toContain("E2E Account");
    await shoot(page, "csv-export");
  });

  /**
   * Send, then Pending. The account is active and the administrator may move it on, so
   * it is on their Pending list for its status; the note went to somebody else and is
   * not shown to them. What arrives, for whom, and how it ends is held by
   * `record-sends.test.ts` over the same routes.
   */
  test("a record is sent to a role with a note, and Pending stands beside the list", async () => {
    await app(page).locator(".masthead__name").click();
    await app(page).locator(".card__name", { hasText: "Account" }).first().click();
    const tabs = app(page).locator(".listtabs");
    await expect(tabs).toContainText("Pending");
    await app(page).locator(".table tbody tr", { hasText: "E2E Account" }).click();

    await app(page).locator(".record__send").click();
    const panel = app(page).locator(".sendto");
    await expect(panel).toBeVisible();
    await panel.locator("textarea").fill("Please check this one");
    await panel.locator('[data-testid="record-send-role"]', { hasText: "Support Agent" }).click();
    await panel.locator('[data-testid="record-send-confirm"]').click();
    await expect(app(page).locator("body")).toContainText("Sent to Support Agent");
    await shoot(page, "record-sent");

    await app(page).locator(".masthead__name").click();
    await app(page).locator(".card__name", { hasText: "Account" }).first().click();
    await tabs.getByText("Pending").click();
    await expect(tabs.locator('[aria-current="page"]')).toHaveText("Pending");
    const row = app(page).locator(".table tbody tr", { hasText: "E2E Account" });
    await expect(row).toContainText("Its status is waiting for you or your role");
    await expect(row).not.toContainText("Please check this one");
    await shoot(page, "pending");
  });

  test("the audit trail recorded the write", async () => {
    // Reached the way a person reaches it: the Application Dictionary group on
    // the dashboard carries an Audit Log card. Navigating the outer page instead
    // would tear the frame down and take the database with it.
    await app(page).locator(".masthead__name").click();
    await app(page).locator(".card__name", { hasText: "Audit Log" }).first().click();
    await expect(app(page).locator(".table")).toContainText(/CREATE/i, { timeout: 30_000 });
    await shoot(page, "audit-trail");
  });

  test("the admin screens read the model back", async () => {
    // The three screens that show what the generator made of the model, rather
    // than what the application has since done with it. Between them they are
    // the whole compile step, readable: what each rule decided, what processes
    // the state machines became, and the EML the application was built from.
    await app(page).locator(".masthead__name").click();

    // The cards are named as the application names them — "Business Rules", not
    // "Rules" — because that is what a person clicking would look for.
    await app(page).locator(".card__name", { hasText: "Business Rules" }).first().click();
    const rules = await labelsOf(app(page), ".rule__name");
    expect(rules).toContain("opportunityclosegate");
    // Every decision is either read as an expression or reported as assumed —
    // the one thing this runtime must never do is guess silently.
    await expect(app(page).locator(".decision__reading").first()).toBeVisible();
    await shoot(page, "rules");

    await app(page).locator(".masthead__name").click();
    await app(page).locator(".card__name", { hasText: "Processes" }).first().click();
    const processes = await labelsOf(app(page), ".rule__name");
    expect(processes.join(" ")).toMatch(/opportunitypipeline|leadlifecycle/);

    await app(page).locator(".masthead__name").click();
    await app(page).locator(".card__name", { hasText: "The Model" }).first().click();
    await expect(app(page).locator(".source")).toContainText("erDiagram");
  });

  /**
   * A label is a translation of what the dictionary says, never the dictionary's
   * own name: written under Translations, shown after the language is chosen, and
   * English again when English is.
   */
  test("the application is read in another language", async () => {
    const frame = app(page);
    let saved = 0;
    const translate = async (key: string, text: string, plural?: string) => {
      await frame.locator(".translations__search input").fill(key);
      const row = frame.locator(".translations__table tbody tr", {
        has: page.locator(`.translations__key:text-is("${key}")`),
      });
      await row.locator("textarea").fill(text);
      if (plural) await row.locator("input").fill(plural);
      await row.locator("button").click();
      // Counted when the database has it. The reload below would cut off a save still running.
      saved += 1;
      await expect(frame.locator(".translations__filters")).toContainText(
        new RegExp(`${saved} of \\d+ translated`)
      );
    };

    await frame.locator(".masthead__name").click();
    // One language, so nothing to choose between.
    await expect(frame.locator(".langpick")).toHaveCount(0);
    await frame.locator(".card__name", { hasText: "Translations" }).click();
    await frame.getByRole("button", { name: "Add a language" }).click();
    await frame.locator("#language-code").fill("fr");
    await frame.getByRole("button", { name: "Add", exact: true }).click();
    await translate("window.account", "Compte", "Comptes");
    await translate("field.account.account.name", "Raison sociale");
    await translate("enum.account_type.customer", "Client");
    await translate("common.search", "Rechercher");
    await translate("bus.fieldRequired", "{field} est obligatoire");

    // The rest as a sheet: downloaded, and one somebody made themselves uploaded.
    const download = page.waitForEvent("download");
    await frame.getByRole("button", { name: "Download Excel" }).click();
    // The list is still the one text that was searched for, and so is the sheet.
    expect((await download).suggestedFilename()).toMatch(/^translations-fr-.*\.xlsx$/);
    await frame.locator('.translations__sheet input[type="file"]').setInputFiles({
      name: "traductions.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("Anglais;Français\nIndustry;Secteur\nNo such text;x\n"),
    });
    await expect(frame.locator(".translations__found")).toContainText("Industry → Secteur");
    await expect(frame.locator(".translations__found")).toContainText("left out: 3");
    await frame.locator(".translations__sheet").getByRole("button", { name: "Save" }).click();
    await expect(frame.locator(".toasts")).toContainText(/translations? saved/);
    await shoot(page, "translations");

    // Choosing one loads the application again, out of the database in the tab.
    await frame.locator(".masthead__name").click();
    await frame.locator(".langpick").selectOption("fr");
    await expect(frame.locator(".actionbar .btn").first()).toContainText("Rechercher", {
      timeout: 120_000,
    });
    // The address is the one it always was; only what it is called changed.
    await frame.locator(".card__name", { hasText: "Compte" }).first().click();
    await expect(frame.locator("thead")).toContainText("Raison sociale");
    await frame.locator(".actionbar button").nth(1).click();
    await expect(frame.locator('select[name="account_type"] option[value="customer"]')).toHaveText(
      "Client"
    );
    await expect(frame.locator(".field__label", { hasText: "Secteur" }).first()).toBeVisible();
    await shoot(page, "in-french");

    const refusal = await frame.locator("body").evaluate(async () => {
      const response = await fetch("api/bus/account", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept-Language": "fr",
          Authorization: `Bearer ${sessionStorage.getItem("appwithai.session")}`,
        },
        body: "{}",
      });
      return JSON.stringify(await response.json());
    });
    expect(refusal).toContain("Raison sociale est obligatoire");
    // The browser reports the refusal this test asked for, and that one alone is taken out.
    const asked = () => problems.findIndex((text) => /status of 400 .*bus\/account$/.test(text));
    await expect.poll(asked).toBeGreaterThanOrEqual(0);
    problems.splice(asked(), 1);

    await frame.locator(".langpick").selectOption("en");
    await expect(frame.locator(".actionbar .btn").first()).toContainText("Search", {
      timeout: 120_000,
    });
  });

  /**
   * The model's own `%%report` questions, answered in the tab.
   *
   * The directive was read by the checker and dropped by the generator, so
   * the published models' reports produced an application with none. This is
   * the end of that path: the question is on screen, pressing it runs the
   * query against the WebAssembly PostgreSQL this test has been writing to,
   * and rows come back.
   *
   * It is also what holds the foreign-key column type. Every one of these
   * queries joins `parent.id = child.parent_id`, which fails outright while
   * one side is UUID and the other VARCHAR — 20 of the CRM model's 33
   * reports did exactly that before the schema was corrected.
   */
  test("the model's reports run against the database in the tab", async () => {
    await app(page).locator(".masthead__name").click();
    await app(page).locator(".card__name", { hasText: "Reports" }).first().click();

    // Grouped by the entity each report is about, so the headings are entity
    // names rather than a flat list of thirty-three.
    const questions = app(page).locator(".report-list .link");
    // `count()` does not auto-wait, and the list is fetched — asserting on it
    // without waiting for the first entry reads the spinner and sees zero.
    await expect(questions.first()).toBeVisible({ timeout: 30_000 });
    expect(await questions.count()).toBeGreaterThan(20);

    await questions.first().click();
    const panel = app(page).locator(".report-panel");

    // The title and the help text both come off the directive; the help is
    // what says who asks the question, and is the part a table cannot show.
    await expect(panel.locator("h2")).toBeVisible();
    // "N rows in Nms" — the query ran. A failure renders `.empty` instead,
    // which is why this asserts the timing line rather than the absence of
    // an error: a report that returns nothing is still a report that ran.
    await expect(panel).toContainText(/\d+ rows? in \d+ms/);

    await shoot(page, "reports");
  });

  /**
   * The second application: Enterprise Reporting, drawn in the platform's
   * own shell, with its own sign-in and a working Administration section.
   *
   * What this holds: the platform's sidebar is there; a report runs; the
   * administrator can narrow a role's tables and the narrowing is enforced on
   * the next request, not on the next boot; the log records it; and a
   * reporting role that is not an administrator never sees the section.
   */
  test("the reporting application signs in separately and is administered", async () => {
    await app(page).locator(".masthead__name").click();
    await app(page).locator(".card--reporting").first().click();

    const frame = app(page);
    // The frame on this page is narrower than 1024px, so the preview is in
    // the platform's small-screen layout: the sidebar is a slide-over behind
    // the menu button, exactly as the platform's own is at that width.
    const nav = async (label: string) => {
      const toggle = frame.getByRole("button", { name: "Toggle menu" });
      if (await toggle.isVisible()) {
        // The slide-over stays open after a selection, so toggling on every
        // visit closes it and leaves the item translated out of the viewport.
        const open = await frame
          .locator(".er-sidebar-mobile")
          .evaluate((el) => el.classList.contains("is-open"));
        if (!open) await toggle.click();
        // The preview frame sits below the fold of the host page, and the
        // drawer's scroller is nested under a fixed slide-over — Playwright's
        // auto-scroll reaches neither, so bring both into view first.
        await page.locator("#frame").evaluate((el) => el.scrollIntoView({ block: "center" }));
        const item = frame.locator(".er-sidebar-mobile .er-nav__item", { hasText: label });
        await item.evaluate((el) => el.scrollIntoView({ block: "center" }));
        await item.click();
      } else {
        await frame.locator(".er-sidebar-desktop .er-nav__item", { hasText: label }).click();
      }
    };
    const adminHeading = frame.locator(".er-sidebar-mobile .er-nav__heading", {
      hasText: "Administration",
    });

    await expect(frame.locator(".er-login__title")).toHaveText("Welcome back", {
      timeout: 30_000,
    });
    await frame.locator("button[type=submit]").click(); // the administrator is prefilled
    await expect(frame.locator(".er-pageheader__title")).toHaveText("Dashboard");
    await expect(frame.locator(".er-sidebar-mobile .er-sidebar__logo")).toContainText(
      "Enterprise Reports"
    );
    await expect(adminHeading).toHaveCount(1);

    // A report runs against the database in the tab.
    await nav("Reports");
    await frame.locator(".er-table tbody tr").first().click();
    await expect(frame.locator(".er-card__description").first()).toContainText(
      /\d+ rows? in \d+ms/
    );

    // Take one table away from the Support Agent, and it is refused at once.
    await nav("Permissions");
    await frame.locator(".er-select--inline").selectOption({ label: "Support Agent" });
    const account = frame.locator(".er-grant", { hasText: "bus_account ·" });
    await expect(account.locator("input")).toBeChecked();
    await account.locator("input").uncheck();
    await frame.getByRole("button", { name: "Save Permissions" }).click();
    await expect(
      frame.locator(".er-grant", { hasText: "bus_account ·" }).locator("input")
    ).not.toBeChecked();

    await nav("System Logs");
    await expect(frame.locator(".er-table")).toContainText("update permissions");
    await expect(frame.locator(".er-table")).toContainText("run report");
    await shoot(page, "reporting-admin");

    // As the Support Agent: no Administration, and the table it lost is gone.
    await frame.locator(".er-avatar").click();
    await frame.getByRole("button", { name: "Log out" }).click();
    await frame.locator(".er-accounts__row", { hasText: "Support Agent" }).click();
    await frame.locator("button[type=submit]").click();
    await expect(frame.locator(".er-kpi").first()).toBeVisible();
    await expect(adminHeading).toHaveCount(0);
    await expect(frame.locator(".er-card", { hasText: "Data access" })).not.toContainText(
      "bus_account"
    );

    // Leave the way a reader would, so the next test finds the application.
    await frame.locator(".er-avatar").click();
    await frame.getByRole("button", { name: /Back to/ }).click();
  });

  test("nothing in the console was the page's own fault", async () => {
    expect(problems).toEqual([]);
  });
});

test.describe.serial("@browser an uploaded model", () => {
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
  });

  test.afterAll(async () => {
    await page.close();
  });

  test("switching to Upload clears the model and offers a drop zone", async () => {
    await page.goto("/guide/run-in-browser.html");
    await page.locator("#choice-upload").click();
    await expect(page.locator("#dropzone")).toBeVisible();
    await expect(page.locator("#model-summary")).toBeHidden();
    await expect(page.locator("#build")).toBeHidden();
  });

  test("a chosen file is read in the tab and named from its filename", async () => {
    await page
      .locator("#file")
      .setInputFiles(
        new URL("../../../common/language/examples/drug-discovery.eml.mmd", import.meta.url)
          .pathname
      );
    await expect(page.locator("#model-summary")).toContainText("drug-discovery.eml.mmd");
    await expect(page.locator("#app-name")).toHaveValue("Drug Discovery");
  });

  test("its own entities are what the application shows", async () => {
    await page.locator("#generate").click();
    await expect(page.locator("#result.is-shown .tally")).toBeVisible({ timeout: 120_000 });
    await page.locator("#run").click();
    await signIn(page);

    const cards = await labelsOf(app(page), ".card__name");
    expect(cards).toContain("compound");
    expect(cards).toContain("experiment");
    // Not the CRM's — two applications generated in one browser share an origin,
    // and the second used to find the first's seed marker and skip its own.
    expect(cards).not.toContain("opportunity");
  });

  test("a business rule refuses a write the model says it should", async () => {
    await app(page).locator(".card__name", { hasText: "Experiment" }).first().click();
    await app(page).locator(".actionbar button:nth-of-type(2)").click();
    await expect(app(page).locator(".field__label").first()).toBeVisible();

    // `experimentSubmitGate` rejects an untitled draft. Saving with the title
    // empty is the shortest path to proving the rules engine is not decoration.
    await app(page).locator(".actionbar .btn--primary").first().click();
    await expect(app(page).locator(".violations:not([hidden])")).toBeVisible({ timeout: 30_000 });
  });
});

test.describe("@browser the checker refuses a broken model", () => {
  test("shows every finding, with its code and line, and generates nothing", async ({ page }) => {
    await page.goto("/guide/run-in-browser.html");
    await page.locator("#choice-upload").click();

    await page.locator("#file").setInputFiles({
      name: "bad-rbac.eml.mmd",
      mimeType: "text/plain",
      buffer: Buffer.from(
        [
          "%%meta name: Bad RBAC",
          "%%rbac role:admin on Ghost.delete",
          "erDiagram",
          "    Customer {",
          "        string id PK",
          "        string name",
          "    }",
          "",
        ].join("\n")
      ),
    });

    const diagnostics = page.locator("#diagnostics");
    await expect(diagnostics).toBeVisible();
    await expect(diagnostics).toHaveAttribute("data-state", "failed");
    await expect(diagnostics).toContainText("EML213");
    await expect(diagnostics).toContainText("Ghost");
    await expect(diagnostics.locator(".diag--error").first()).toContainText("line 2");

    // The bar stops where the failure is, rather than running on to a phase
    // that never happened.
    await expect(page.locator("#build")).toHaveAttribute("data-state", "failed");
    await expect(page.locator('#build-phases [data-phase="check"]')).toHaveAttribute(
      "data-state",
      "failed"
    );
    await shoot(page, "checker-refused");

    // And there is nothing to press: the generate step stays closed on a model
    // the checker refused, so the failure cannot be clicked past.
    await expect(page.locator("#step-generate")).toHaveAttribute("data-state", "idle");
    await expect(page.locator("#generate")).toBeHidden();
    await expect(page.locator("#download")).toBeDisabled();
  });

  test("reports a repair rather than making it silently", async ({ page }) => {
    await page.goto("/guide/run-in-browser.html");
    await page.locator("#choice-upload").click();
    await page.locator("#file").setInputFiles({
      name: "no-name.eml.mmd",
      mimeType: "text/plain",
      buffer: Buffer.from(
        [
          "erDiagram",
          "    Customer {",
          "        string id PK",
          "        string name",
          "    }",
          "",
        ].join("\n")
      ),
    });

    const diagnostics = page.locator("#diagnostics");
    await expect(diagnostics).toBeVisible();
    await expect(diagnostics).toHaveAttribute("data-state", "ok");
    // The missing name, and the icon the entity did not have.
    const repairs = diagnostics.locator(".diag--fixed");
    await expect(repairs.filter({ hasText: "EML001" })).toHaveCount(1);
    await expect(repairs.filter({ hasText: "EML169" })).toHaveCount(1);
    await shoot(page, "checker-repaired");
    // Repaired, so the build carries on.
    await expect(page.locator("#build")).not.toHaveAttribute("data-state", "failed");
  });

  test("re-checks a corrected model chosen under the same filename", async ({ page }) => {
    await page.goto("/guide/run-in-browser.html");
    await page.locator("#choice-upload").click();

    /* Help on the entity and the column, because the corrected half of this
       fixture has to be a model the checker finds *nothing* to say about:
       EML152 and EML153 report an entity and columns with none, EML170 an
       entity with no %%section, EML169 one with no icon, and the page
       shows its diagnostics panel for a warning as readily as for an error. */
    const model = (entity: string) =>
      [
        "%%meta name: Bad RBAC",
        "%%meta help: Keeps the register of the customers a trading business sells to, so that the people who raise orders and invoices address each one by its proper trading name.",
        "%%meta help: A customer is entered once, when a lead becomes a buyer, and is reused on every later order and invoice. Staff search the register before adding a name, because a customer entered twice splits its history and its balance across two records that nobody reconciles.",
        "%%meta help: Only an administrator may remove a customer, and only once nothing is owed, so that invoices already issued keep pointing at the party that received them.",
        "%%meta help: The register is the single place where the trading name of a buyer is kept. Sales staff read it while taking an order, accounts staff read it while preparing an invoice, and both rely on the spelling held here matching the spelling the customer uses on its own purchase orders and remittance advice.",
        "%%meta help: Set up a customer before the first order is raised for that business, and correct the name here as soon as the customer reports a change, so that later correspondence is addressed properly.",
        `%%rbac role:administrator on ${entity}.delete`,
        "erDiagram",
        "    Customer {",
        "        string id PK",
        "        string name",
        "    }",
        "",
        "%%entity Customer help: A person or organisation that buys from us. Created when a lead converts, and never deleted while an unpaid invoice stands against it.",
        "%%entity Customer help: Sales staff search this window before entering a new name, and accounts staff read it to confirm who an invoice is addressed to before it is sent out to the buyer.",
        "%%entity Customer help: Each record carries the trading name under which the business is addressed. The record stays in the register for as long as the company trades with that business, and a change of trading name is made on the existing record so that earlier orders remain attached to the same customer.",
        "%%tab Customer help: Enter the trading name exactly as the customer writes it on their own purchase orders, then save. Search the list first so that the same business is not entered a second time under a slightly different spelling.",
        "%%tab Customer help: Saving keeps the record at once. Open it again to correct the spelling, and check with the person who raised the latest order before changing a name that already appears on invoices.",
        "%%entity Customer icon: building-2",
        "%%field Customer.name help: The trading name to address on correspondence and to print on an invoice. Not necessarily the registered legal entity.",
        "%%field Customer.name help: Copy it from the customer's own purchase order or letterhead, including any suffix they use, and search the register for it before adding a second record.",
        "%%section entity: Customer; name: Details; help: The customer's trading name, as it appears on correspondence and invoices.; rows: name",
        "",
      ].join("\n");

    const pick = (source: string) =>
      page.locator("#file").setInputFiles({
        name: "bad-rbac.eml.mmd",
        mimeType: "text/plain",
        buffer: Buffer.from(source),
      });

    await pick(model("Ghost"));
    const diagnostics = page.locator("#diagnostics");
    await expect(diagnostics).toHaveAttribute("data-state", "failed");
    // The findings say what to do next, not only what is wrong.
    await expect(diagnostics).toContainText("choose it again");

    // The same filename, corrected — which is exactly how someone fixes the file
    // the page just refused. A file input fires no `change` when the same name is
    // picked twice, so without the page resetting its value this would leave the
    // reader staring at findings for a document they had already repaired.
    await pick(model("Customer"));
    await expect(diagnostics).toBeHidden();
    await expect(page.locator("#step-generate")).toHaveAttribute("data-state", "active");
    await expect(page.locator("#generate")).toBeVisible();
  });
});

test.describe("@browser assembling the real stack in a tab", () => {
  // The generation half of run-real-stack.html, which is the half that can be
  // checked: the same pipeline the CLI runs, over a filesystem that is a Map.
  // Booting the WebContainer needs StackBlitz's hosts and cross-origin
  // isolation, and is not exercised anywhere — the page says so too.
  test("produces the real application, four hundred files of it", async ({ page }) => {
    const problems = watchConsole(page);
    await page.goto("/guide/run-real-stack.html");

    await expect(page.locator("#model-summary")).toContainText("crm.eml.mmd");
    await page.locator("#generate").click();

    // Fetching 1.8MB of templates and running the whole NestJS + TanStack
    // pipeline, in the tab.
    await expect(page.locator("#result.is-shown .tally")).toBeVisible({ timeout: 180_000 });

    const tally: Record<string, string> = {};
    for (const cell of await page.locator(".tally__cell").all()) {
      tally[(await cell.locator(".tally__label").innerText()).trim()] = (
        await cell.locator(".tally__value").innerText()
      ).trim();
    }
    expect(tally.Entities).toBe("17");
    expect(tally.Rules).toBe("10");
    // The CLI writes 416 files for this model; the browser writes the same but
    // for the nine binary fonts, which do not survive a JSON transport.
    expect(Number(tally.Files)).toBeGreaterThan(400);

    // And the overlay stayed the size it is on disk.
    await expect(page.locator(".result__note")).toContainText("added");
    await expect(page.locator('#build-phases [data-phase="assemble"]')).toHaveAttribute(
      "data-state",
      "done"
    );
    await shoot(page, "real-stack-assembled");
    expect(problems).toEqual([]);
  });

  test("refuses a model the checker refuses, before assembling anything", async ({ page }) => {
    await page.goto("/guide/run-real-stack.html");
    await page.locator("#choice-upload").click();
    await page.locator("#file").setInputFiles({
      name: "bad-rbac.eml.mmd",
      mimeType: "text/plain",
      buffer: Buffer.from(
        [
          "%%meta name: Bad RBAC",
          "%%rbac role:admin on Ghost.delete",
          "erDiagram",
          "    Customer {",
          "        string id PK",
          "        string name",
          "    }",
          "",
        ].join("\n")
      ),
    });

    // No Assemble press: this page checks the moment a model is chosen, so the
    // refusal arrives while the reader is still looking at the model rather than
    // after they have asked for an application they were never going to get.
    const diagnostics = page.locator("#diagnostics");
    await expect(diagnostics).toBeVisible({ timeout: 180_000 });
    await expect(diagnostics).toHaveAttribute("data-state", "failed");
    await expect(diagnostics).toContainText("EML213");
    await expect(diagnostics).toContainText("Ghost");
    await expect(page.locator("#build")).toHaveAttribute("data-state", "failed");

    // And the step stays shut, so the refusal cannot be clicked past.
    await expect(page.locator("#step-generate")).toHaveAttribute("data-state", "idle");
    await expect(page.locator("#generate")).toBeHidden();
  });

  test("re-checks a corrected model chosen under the same filename", async ({ page }) => {
    await page.goto("/guide/run-real-stack.html");
    await page.locator("#choice-upload").click();

    /* Help on the entity and the column, because the corrected half of this
       fixture has to be a model the checker finds *nothing* to say about:
       EML152 and EML153 report an entity and columns with none, EML170 an
       entity with no %%section, and the page
       shows its diagnostics panel for a warning as readily as for an error. */
    const model = (entity: string) =>
      [
        "%%meta name: Bad RBAC",
        `%%rbac role:administrator on ${entity}.delete`,
        "erDiagram",
        "    Customer {",
        "        string id PK",
        "        string name",
        "    }",
        "",
        "%%entity Customer help: A person or organisation that buys from us. Created when a lead converts, and never deleted while an unpaid invoice stands against it.",
        "%%field Customer.name help: The trading name to address on correspondence and to print on an invoice. Not necessarily the registered legal entity.",
        "%%section entity: Customer; name: Details; help: The customer's trading name, as it appears on correspondence and invoices.; rows: name",
        "",
      ].join("\n");

    const pick = (source: string) =>
      page.locator("#file").setInputFiles({
        name: "bad-rbac.eml.mmd",
        mimeType: "text/plain",
        buffer: Buffer.from(source),
      });

    await pick(model("Ghost"));
    await expect(page.locator("#diagnostics")).toHaveAttribute("data-state", "failed");

    // The same filename, corrected. A file input fires no `change` when the same
    // name is picked twice, so without the reset in the page this would leave the
    // reader staring at findings for a document they had already fixed.
    await pick(model("Customer"));
    await expect(page.locator("#diagnostics")).toBeHidden();
    await expect(page.locator("#step-generate")).toHaveAttribute("data-state", "active");
  });
});
