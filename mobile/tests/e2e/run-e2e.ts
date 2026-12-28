/**
 * End-to-end test of the device app in a real browser: PGlite over IndexedDB, pgvector, the agent
 * runtime, and the Agent API behind it — the same code path the Android WebView runs.
 *
 * Playwright drives a mobile-sized Chromium so the checks cover what a person on a phone actually
 * sees: the answer, the freshness chip, the evidence sheet, the offline banner.
 */
import { existsSync, readdirSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type ConsoleMessage, type Page } from "playwright";
import { AgentApi, InMemoryServerStore } from "@lap/agent-api";
import { DevHeaderAuthenticator } from "@lap/auth";
import { ConsoleLogger } from "@lap/shared-kernel";
import { build } from "../../apps/web/build.js";
import { startStaticServer } from "./static-server.js";

const ARTIFACTS = fileURLToPath(new URL("./artifacts/", import.meta.url));

/**
 * Playwright's bundled browser revision may not match the one provisioned in the environment
 * (PLAYWRIGHT_BROWSERS_PATH). Prefer whatever Chromium is actually installed there rather than
 * downloading one — CI images pin the browser deliberately.
 */
function chromiumLaunchPath(): { executablePath?: string } {
  const root = process.env["PLAYWRIGHT_BROWSERS_PATH"];
  if (root === undefined || !existsSync(root)) return {};
  const candidates = readdirSync(root)
    .filter((d) => d.startsWith("chromium"))
    .sort()
    .reverse()
    .flatMap((d) => [
      join(root, d, "chrome-linux", "chrome"),
      join(root, d, "chrome-linux", "headless_shell"),
      // Newer Chromium builds ship under linux64-suffixed directories.
      join(root, d, "chrome-linux64", "chrome"),
    ]);
  const found = candidates.find((p) => existsSync(p));
  return found === undefined ? {} : { executablePath: found };
}
const WEB_DIST = fileURLToPath(new URL("../../apps/web/dist/", import.meta.url));

interface Check {
  name: string;
  run(page: Page): Promise<void>;
}

class Expectation extends Error {}

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Expectation(message);
}

/**
 * A phone delivers one gesture per tap. Playwright's `click()` on a touch-enabled context
 * dispatches a touch sequence *and* a mouse sequence, which reaches the app as two taps and, for
 * anything that opens an overlay, immediately dismisses it again. `tap()` is the faithful
 * simulation, so every interaction in this suite goes through it.
 */
async function tap(page: Page, selector: string): Promise<void> {
  await page.locator(selector).last().tap();
}

async function textOf(page: Page, selector: string): Promise<string> {
  return (await page.locator(selector).first().innerText()).trim();
}

/**
 * Text of the newest message of a kind. `:last-of-type` cannot express this: user and agent
 * bubbles are both `div`, so it resolves to the last div overall regardless of which kind it is.
 */
async function lastMessage(page: Page, speaker: "user" | "agent"): Promise<string> {
  return (await page.locator(`[data-test="msg-${speaker}"] .msg__bubble`).last().innerText()).trim();
}

/** Sheets are modal; leaving one open would make every later click a false failure. */
async function closeSheet(page: Page): Promise<void> {
  if (await page.locator('[data-test="sheet"]:not([hidden])').count() === 0) return;
  // The app closes sheets itself once an action completes (switching agent or conversation is
  // asynchronous), so the tap may become unnecessary while it is being attempted. What matters
  // is the end state, not who closed it.
  await tap(page, '[data-test="sheet-close"]').catch(() => undefined);
  await page.waitForSelector('[data-test="sheet"]', { state: "hidden", timeout: 10_000 });
}

/** Opens a brand-new conversation so no carried entity is in scope. */
async function startNewConversation(page: Page): Promise<void> {
  await closeSheet(page);
  await tap(page, '[data-test="history"]');
  await page.waitForSelector('[data-test="sheet"]:not([hidden])', { timeout: 5000 });
  await tap(page, '[data-test="new-conversation"]');
  await page.waitForSelector('[data-test="sheet"]', { state: "hidden", timeout: 5000 });
}

async function ask(page: Page, question: string): Promise<string> {
  await closeSheet(page);
  const before = await page.locator('[data-test="msg-agent"]').count();
  await page.fill('[data-test="input"]', question);
  await tap(page, '[data-test="send"]');
  await waitForAnswer(page, before);
  return lastMessage(page, "agent");
}

/**
 * Waits for a new answer to finish. Answers stream word by word (CopilotKit text deltas), so a
 * new agent bubble appearing is not enough — the run must also have settled, which the message
 * list reports through `aria-busy`.
 */
async function waitForAnswer(page: Page, before: number): Promise<void> {
  await page.waitForFunction(
    (n) => document.querySelectorAll('[data-test="msg-agent"]').length > n
      && document.querySelector('[data-test="messages"]')?.getAttribute("aria-busy") === "false",
    before,
    { timeout: 30_000 },
  );
}

/**
 * A scripted speech engine: interim hypotheses followed by a final transcript, plus a recorder
 * for what the app asks the device to speak. Mirrors the shape of the Web Speech API that
 * `platform/voice.ts` consumes.
 */
const SPEECH_STUB = `
  (function () {
    function FakeRecognition() {
      this.lang = ""; this.continuous = false; this.interimResults = false;
      this.onresult = null; this.onerror = null; this.onend = null;
    }
    FakeRecognition.prototype.start = function () {
      var self = this;
      function emit(transcript, isFinal) {
        if (!self.onresult) return;
        self.onresult({
          resultIndex: 0,
          results: { length: 1, 0: { 0: { transcript: transcript }, isFinal: isFinal, length: 1 } },
        });
      }
      setTimeout(function () { emit("where is", false); }, 30);
      setTimeout(function () { emit("where is MSCU1234567", true); }, 600);
      setTimeout(function () { if (self.onend) self.onend(); }, 700);
    };
    FakeRecognition.prototype.stop = function () { if (this.onend) this.onend(); };
    FakeRecognition.prototype.abort = function () { if (this.onend) this.onend(); };
    window.SpeechRecognition = FakeRecognition;

    var spoken = [];
    window.__spoken = spoken;
    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      value: {
        cancel: function () {},
        speak: function (utterance) { spoken.push(utterance.text); },
      },
    });
    window.SpeechSynthesisUtterance = function (text) { this.text = text; this.lang = ""; this.rate = 1; };
  })();
`;

/** A recognizer that denies the microphone, as a device does when permission is refused. */
const FAILING_SPEECH_STUB = `
  (function () {
    function FailingRecognition() {
      this.lang = ""; this.continuous = false; this.interimResults = false;
      this.onresult = null; this.onerror = null; this.onend = null;
    }
    FailingRecognition.prototype.start = function () {
      var self = this;
      setTimeout(function () {
        if (self.onerror) self.onerror({ error: "not-allowed" });
        if (self.onend) self.onend();
      }, 20);
    };
    FailingRecognition.prototype.stop = function () { if (this.onend) this.onend(); };
    FailingRecognition.prototype.abort = function () { if (this.onend) this.onend(); };
    window.SpeechRecognition = FailingRecognition;
  })();
`;

/**
 * The Android shell's recognizer, as `installNativeBridge` exposes it — and, crucially, *no* Web
 * Speech API at all. That is the WebView the APK hosts: `webkitSpeechRecognition` is a Chrome
 * feature and does not exist there, so a fallback chain that ends at the browser API ends at
 * nothing. Recognition arrives as events, not as one resolved call, because partial hypotheses
 * are shown while the user is still speaking (Part II §56).
 */
const NATIVE_SPEECH_STUB = `
  (function () {
    delete window.SpeechRecognition;
    delete window.webkitSpeechRecognition;

    var handlers = null;
    window.__lapCancelled = 0;
    window.LapNative = {
      speechRecognitionAvailable: function () { return true; },
      ttsAvailable: function () { return false; },
      startRecognition: function (lang, h) {
        handlers = h;
        window.__lapLanguage = lang;
        setTimeout(function () { handlers.onPartial("where is"); }, 30);
        setTimeout(function () { handlers.onFinal("where is MSCU1234567"); }, 600);
        setTimeout(function () { handlers.onEnd(); }, 650);
      },
      stopRecognition: function () {},
      cancelRecognition: function () { window.__lapCancelled += 1; handlers.onEnd(); },
    };
  })();
`;

/**
 * Requests a check aborts on purpose. Each one logs a `net::ERR_FAILED` console error that the
 * clean-console assertion at the end must forgive, and no more than that: a count, not a pattern
 * widened until it hides real failures.
 */
let abortedOnPurpose = 0;

const CHECKS: Check[] = [
  {
    name: "boots the device database and greets",
    async run(page) {
      await page.waitForFunction(() => (window as { __LAP_READY__?: boolean }).__LAP_READY__ === true, {
        timeout: 90_000,
      });
      const greeting = await textOf(page, '[data-test="msg-agent"] .msg__bubble');
      assert(/shipping information/i.test(greeting), `unexpected greeting: ${greeting}`);
      const agent = await textOf(page, ".header__agent");
      assert(agent === "Shipping Information", `unexpected agent: ${agent}`);
    },
  },
  {
    name: "answers a live container question with a live-data chip",
    async run(page) {
      const answer = await ask(page, "Where is MSCU1234567?");
      assert(/MSCU1234567/.test(answer), `answer lost the reference: ${answer}`);
      assert(/DISCHARGED/i.test(answer), `answer lacks the live status: ${answer}`);
      assert(/Chennai Container Terminal/i.test(answer), `answer lacks the terminal: ${answer}`);

      const liveChips = await page.locator('[data-test="chip-live"]').count();
      assert(liveChips > 0, "no live-data chip was rendered");

      const toolChip = await page.locator('[data-test="chip-tool"]').last().innerText();
      // The card names the tool in words ("Container lookup"), not by its dotted identifier.
      assert(/container lookup/i.test(toolChip), `unexpected tool chip: ${toolChip}`);
    },
  },
  {
    name: "shows the evidence behind the answer",
    async run(page) {
      await tap(page, '[data-test="evidence-btn"]');
      await page.waitForSelector('[data-test="sheet"]:not([hidden])', { timeout: 5000 });

      const live = await page.locator('[data-test="evidence-live"]').count();
      assert(live > 0, "no live evidence card in the sheet");

      const sheet = await textOf(page, ".sheet__panel");
      assert(/Context budget/.test(sheet), "evidence sheet lacks the context budget");
      assert(/live service/.test(sheet), `evidence sheet lacks the authority tier: ${sheet}`);

      await closeSheet(page);
    },
  },
  {
    name: "a sheet takes keyboard focus, keeps Tab inside it, and gives focus back on close",
    async run(page) {
      await closeSheet(page);
      await tap(page, '[data-test="memory"]');
      await page.waitForSelector('[data-test="sheet"]:not([hidden])', { timeout: 5000 });

      const inside = (): Promise<boolean> => page.evaluate(() => {
        const dialog = document.querySelector('[data-test="sheet"]:not([hidden]) [role="dialog"]');
        return dialog?.contains(document.activeElement) ?? false;
      });
      assert(await inside(), "focus did not move into the open sheet");

      const behind = await page.evaluate(
        () => ["header", "main", "footer"].every((t) => document.querySelector(t)?.hasAttribute("inert")),
      );
      assert(behind, "the page behind an open sheet is not inert");

      for (let i = 1; i <= 4; i += 1) {
        await page.keyboard.press("Tab");
        assert(await inside(), `Tab ${i} moved focus out of the sheet`);
      }

      await page.keyboard.press("Escape");
      await page.waitForSelector('[data-test="sheet"][hidden]', { state: "attached", timeout: 5000 });
      const returned = await page.evaluate(() => document.activeElement?.getAttribute("data-test"));
      assert(returned === "memory", `focus did not return to the control that opened the sheet: ${returned}`);
    },
  },
  {
    name: "a lookup that cannot reach the server is explained once, in words, and can be retried",
    async run(page) {
      await closeSheet(page);
      // Cut the connection to the Agent API for the business-data call only. TGHU7654321 has not
      // been asked about, so there is no cached copy to fall back on and the lookup really fails.
      await page.route("**/api/v1/data/fetch", (route) => {
        abortedOnPurpose += 1;
        return route.abort();
      });
      await ask(page, "Where is TGHU7654321?");

      const transcript = await page.locator('[data-test="messages"]').innerText();
      assert(!/Failed to fetch/i.test(transcript), `a raw transport error reached the screen: ${transcript}`);
      assert(/Container lookup/.test(transcript), "the failed lookup has no plain-language card");
      assert(/couldn.t reach the server/i.test(transcript), "the failure is not explained in words");

      // The transcript must end fully above the composer, even though the notes render late.
      const hidden = await page.evaluate(() => {
        const list = document.querySelector('[data-test="messages"]');
        const last = list?.lastElementChild;
        return last === null || last === undefined || list === null
          ? 0 : Math.max(0, last.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom);
      });
      assert(hidden < 2, `the newest content is ${hidden}px under the composer`);

      assert(await page.locator('[data-test="retry"]').count() === 1, "no Try again button after a transient failure");

      await page.unroute("**/api/v1/data/fetch");
      const before = await page.locator('[data-test="msg-agent"]').count();
      await tap(page, '[data-test="retry"]');
      await waitForAnswer(page, before);
      const answer = await lastMessage(page, "agent");
      assert(/TGHU7654321/.test(answer), `the retried question did not reach the runtime: ${answer}`);
      assert(await page.locator('[data-test="retry"]').count() === 0, "Try again is still offered after the lookup succeeded");
    },
  },
  {
    name: "answers a procedure question from local knowledge",
    async run(page) {
      const answer = await ask(page, "What is the documentation cutoff for MSC exports?");
      assert(/48 hours|cutoff/i.test(answer), `answer lacks the procedure: ${answer}`);
      const knowledgeChips = await page.locator('[data-test="chip-knowledge"]').count();
      assert(knowledgeChips > 0, "no knowledge chip was rendered");
    },
  },
  {
    name: "asks for a reference instead of guessing",
    async run(page) {
      // A fresh conversation: with a container already in play, "my container" correctly refers
      // to it (Part II §131). With nothing in play the agent must ask rather than guess (I-6).
      await startNewConversation(page);
      const answer = await ask(page, "Where is my container?");
      assert(/which container/i.test(answer), `expected a clarification, got: ${answer}`);
    },
  },
  {
    name: "remembers a stated fact and shows it in the memory inspector",
    async run(page) {
      await ask(page, "I am from ABC Logistics. Where is TGHU7654321?");
      await tap(page, '[data-test="memory"]');
      await page.waitForSelector('[data-test="sheet"]:not([hidden])', { timeout: 5000 });

      const rows = await page.locator('[data-test="memory-row"]').allInnerTexts();
      assert(
        rows.some((r) => /ABC Logistics/.test(r)),
        `memory inspector has no organization fact: ${rows.join(" | ")}`,
      );
      await closeSheet(page);
    },
  },
  {
    name: "switches agent and scopes memory to it",
    async run(page) {
      await tap(page, '[data-test="agents"]');
      await page.waitForSelector('[data-test="sheet"]:not([hidden])', { timeout: 5000 });
      await tap(page, '[data-test="agent-personal-secretary"]');
      await page.waitForSelector('[data-test="sheet"]', { state: "hidden", timeout: 10_000 });
      await page.waitForFunction(
        () => document.querySelector(".header__agent")?.textContent === "Personal Secretary",
        undefined,
        { timeout: 10_000 },
      );

      // I-8: the secretary must not answer a shipping question with shipping data.
      const answer = await ask(page, "Tell me about my day");
      assert(!/DISCHARGED/i.test(answer), `secretary leaked shipping data: ${answer}`);

      await tap(page, '[data-test="agents"]');
      await page.waitForSelector('[data-test="sheet"]:not([hidden])', { timeout: 5000 });
      await tap(page, '[data-test="agent-shipping-information"]');
      await page.waitForSelector('[data-test="sheet"]', { state: "hidden", timeout: 10_000 });
      await page.waitForFunction(
        () => document.querySelector(".header__agent")?.textContent === "Shipping Information",
        undefined,
        { timeout: 10_000 },
      );
    },
  },
  {
    name: "microphone drives speech-to-text through the same runtime (Part II §52)",
    async run(page) {
      await startNewConversation(page);

      // Headless Chromium has no speech engine, so the platform API a device provides is stubbed
      // and the app is driven through it exactly as a phone would drive it. What is under test is
      // the app's use of speech recognition, not the recognizer.
      //
      // The stub is injected as plain source: this file is transpiled by esbuild, whose
      // `keepNames` helper does not exist inside the page.
      await page.evaluate(SPEECH_STUB);

      const before = await page.locator('[data-test="msg-agent"]').count();
      await tap(page, '[data-test="mic"]');

      // The microphone must show that it is listening, and show the interim transcript.
      await page.waitForSelector('[data-test="mic"][data-listening="true"]', { timeout: 5000 });
      const hintHandle = await page.waitForFunction(
        () => document.querySelector('[data-test="listening-hint"]')?.textContent ?? null,
        undefined,
        { timeout: 5000 },
      );
      const hint = String(await hintHandle.jsonValue());
      assert(/where is/i.test(hint), `interim transcript not shown: ${hint}`);

      // The partial is offered for correction in the composer, never sent on its own (§56).
      const draft = await page.inputValue('[data-test="input"]');
      assert(/where is/i.test(draft), `interim transcript not offered for editing: ${draft}`);

      // The final transcript becomes a turn on the voice channel and is answered by the same
      // runtime that serves chat.
      await waitForAnswer(page, before);
      const answer = await lastMessage(page, "agent");
      assert(/MSCU1234567/.test(answer), `voice answer lost the reference: ${answer}`);
      assert(/DISCHARGED/i.test(answer), `voice answer lacks the live status: ${answer}`);

      const userTurn = await lastMessage(page, "user");
      assert(
        userTurn === "where is MSCU1234567",
        `the committed turn should be the final transcript, not an interim one: ${userTurn}`,
      );

      // Listening stops once the utterance is final, and the answer is spoken back.
      await page.waitForSelector('[data-test="mic"][data-listening="false"]', { timeout: 5000 });
      const spoken = await page.evaluate(
        () => (window as unknown as { __spoken: string[] }).__spoken,
      );
      assert(spoken.length > 0, "the agent did not speak its answer");
      assert(/MSCU1234567/.test(spoken.join(" ")), `spoken answer was wrong: ${spoken.join(" ")}`);
    },
  },
  {
    name: "reports a speech-recognition failure instead of failing silently",
    async run(page) {
      await page.evaluate(FAILING_SPEECH_STUB);

      await tap(page, '[data-test="mic"]');
      await page.waitForSelector('[data-test="voice-error"]', { timeout: 5000 });
      const message = await textOf(page, '[data-test="voice-error"]');
      assert(/microphone permission/i.test(message), `unhelpful voice error: ${message}`);

      // The microphone must not be left looking active after a failure.
      await page.waitForSelector('[data-test="mic"][data-listening="false"]', { timeout: 5000 });
      await closeSheet(page);
    },
  },
  {
    name: "listens through the Android shell when the WebView has no Web Speech API",
    async run(page) {
      await startNewConversation(page);
      await page.evaluate(NATIVE_SPEECH_STUB);

      const before = await page.locator('[data-test="msg-agent"]').count();
      await tap(page, '[data-test="mic"]');

      // Reaching this at all proves the native path was taken: the stub deleted the browser API.
      await page.waitForSelector('[data-test="mic"][data-listening="true"]', { timeout: 5000 });
      const languageHandle = await page.waitForFunction(
        () => (window as unknown as { __lapLanguage?: string }).__lapLanguage ?? null,
        undefined,
        { timeout: 5000 },
      );
      assert(
        String(await languageHandle.jsonValue()).length > 0,
        "the shell was not told which language to listen in",
      );

      await waitForAnswer(page, before);
      const userTurn = await lastMessage(page, "user");
      assert(userTurn === "where is MSCU1234567", `wrong committed transcript: ${userTurn}`);

      const answer = await lastMessage(page, "agent");
      assert(/MSCU1234567/.test(answer), `native voice answer lost the reference: ${answer}`);
      await page.waitForSelector('[data-test="mic"][data-listening="false"]', { timeout: 5000 });
    },
  },
  {
    name: "tapping the microphone off drops the utterance instead of sending it",
    async run(page) {
      await page.evaluate(`
        (function () {
          window.__lapCancelled = 0;
          var handlers = null;
          window.LapNative.startRecognition = function (lang, h) {
            handlers = h;
            setTimeout(function () { handlers.onPartial("never mind"); }, 20);
          };
          window.LapNative.cancelRecognition = function () {
            window.__lapCancelled += 1;
            handlers.onError("aborted");
            handlers.onEnd();
          };
        })();
      `);

      const before = await page.locator('[data-test="msg-user"]').count();
      await tap(page, '[data-test="mic"]');
      await page.waitForSelector('[data-test="mic"][data-listening="true"]', { timeout: 5000 });
      await tap(page, '[data-test="mic"]');

      await page.waitForSelector('[data-test="mic"][data-listening="false"]', { timeout: 5000 });
      const cancelled = await page.evaluate(
        () => (window as unknown as { __lapCancelled: number }).__lapCancelled,
      );
      assert(cancelled === 1, `the shell was not asked to cancel (${cancelled})`);

      // Nothing was said, so nothing was sent — and turning the microphone off is not a failure
      // worth interrupting the user about.
      const after = await page.locator('[data-test="msg-user"]').count();
      assert(after === before, "an abandoned utterance became a turn");
      assert(
        await page.locator('[data-test="voice-error"]').count() === 0,
        "stopping the microphone was reported to the user as an error",
      );
    },
  },
  {
    name: "degrades to cached data with a disclosure when offline (I-13)",
    async run(page) {
      await ask(page, "Where is MSCU1234567?");           // warm the cache while online
      await page.context().setOffline(true);
      await page.evaluate(() => window.dispatchEvent(new Event("offline")));
      await page.waitForSelector('[data-test="offline-banner"]:not([hidden])', { timeout: 10_000 });

      const answer = await ask(page, "Where is MSCU1234567?");
      assert(
        /DISCHARGED/i.test(answer) || /offline/i.test(answer),
        `offline answer was neither cached nor honest: ${answer}`,
      );

      const disclosures = await page.locator('[data-test="disclosure"]').allInnerTexts();
      assert(
        disclosures.some((d) => /synchroni[sz]ed|offline|cached/i.test(d)),
        `offline answer lacks a freshness disclosure: ${disclosures.join(" | ")}`,
      );

      await page.context().setOffline(false);
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
    },
  },
  {
    name: "survives a reload with its conversation intact (persistence)",
    async run(page) {
      await page.reload();
      await page.waitForFunction(() => (window as { __LAP_READY__?: boolean }).__LAP_READY__ === true, {
        timeout: 90_000,
      });
      await tap(page, '[data-test="history"]');
      await page.waitForSelector('[data-test="sheet"]:not([hidden])', { timeout: 5000 });

      const items = await page.locator(".list-item__name").allInnerTexts();
      // "New conversation" plus at least one persisted conversation from before the reload.
      assert(items.length > 1, `no conversation survived the reload: ${items.join(" | ")}`);
      await closeSheet(page);
    },
  },
];

async function main(): Promise<number> {
  await rm(ARTIFACTS, { recursive: true, force: true });
  await mkdir(ARTIFACTS, { recursive: true });

  const logger = new ConsoleLogger("error");
  const api = new AgentApi({
    logger, store: new InMemoryServerStore(), authenticator: new DevHeaderAuthenticator(),
    // The app and the API run on different origins here, as on a phone: allow it explicitly.
    cors: { allowedOrigins: ["*"] },
  });
  const apiPort = await api.listen(0);

  await build({ minify: false });
  const web = await startStaticServer(WEB_DIST, 0);

  let browser: Browser | undefined;
  let failures = 0;

  try {
    browser = await chromium.launch({ args: ["--no-sandbox"], ...chromiumLaunchPath() });
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },      // iPhone-class portrait
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      permissions: [],
    });
    const page = await context.newPage();

    const consoleErrors: string[] = [];
    page.on("console", (msg: ConsoleMessage) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (e) => consoleErrors.push(String(e)));

    await page.addInitScript((port: number) => {
      window.__LAP_ENV__ = {
        AGENT_API_URL: `http://127.0.0.1:${port}`,
        ELECTRIC_URL: "http://localhost:5133",
        DATABASE_URL: "postgres://localhost:5432/agent",
        LLM_RUNTIME: "heuristic",
        EMBEDDING_MODEL: "hashing-384-v1",
        EMBEDDING_DIM: "384",
        LOG_LEVEL: "warn",
      };
    }, apiPort);

    await page.goto(`http://127.0.0.1:${web.port}/index.html`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => (window as { __LAP_READY__?: boolean }).__LAP_READY__ === true, {
      timeout: 90_000,
    });

    // Records every open/close of the modal sheet so a failure can say which it was.
    await page.evaluate(() => {
      const sheet = document.querySelector('[data-test="sheet"]') as HTMLElement;
      const log: { at: number; hidden: boolean; stack: string }[] = [];
      (window as unknown as { __sheetLog: typeof log }).__sheetLog = log;
      new MutationObserver(() => log.push({
        at: Math.round(performance.now()), hidden: sheet.hidden, stack: new Error().stack ?? "",
      })).observe(sheet, { attributes: true, attributeFilter: ["hidden"] });
    });

    for (const check of CHECKS) {
      const started = Date.now();
      try {
        await check.run(page);
        console.log(`  ok   ${check.name} (${Date.now() - started}ms)`);
      } catch (e) {
        failures += 1;
        console.error(`  FAIL ${check.name}: ${(e as Error).message}`);
        // A screenshot alone cannot distinguish "never opened" from "opened and closed".
        const state = await page.evaluate(() => {
          const sheet = document.querySelector('[data-test="sheet"]') as HTMLElement | null;
          return {
            sheet: sheet === null ? "missing" : `hidden=${sheet.hidden}`,
            panel: sheet?.querySelector(".sheet__title")?.textContent ?? "(empty)",
            agent: document.querySelector(".header__agent")?.textContent ?? "?",
            messages: document.querySelectorAll('[data-test="msg-agent"]').length,
          };
        }).catch(() => undefined);
        console.error(`       state: ${JSON.stringify(state)}`);
        if (consoleErrors.length > 0) {
          console.error(`       console: ${consoleErrors.slice(-3).join(" | ")}`);
        }
        const sheetLog = await page.evaluate(
          () => (window as unknown as {
            __sheetLog?: { at: number; hidden: boolean; stack: string }[];
          }).__sheetLog?.slice(-2).map(
            (e) => `${e.at}:${e.hidden ? "closed" : "open"} <- ${e.stack.split("\n").slice(1, 5).join(" | ")}`,
          ),
        ).catch(() => undefined);
        console.error(`       sheet transitions: ${JSON.stringify(sheetLog, null, 1)}`);
        const domCount = await page.evaluate(
          () => document.querySelectorAll('[data-test="sheet"]:not([hidden])').length,
        ).catch(() => -1);
        const pwCount = await page.locator('[data-test="sheet"]:not([hidden])').count()
          .catch(() => -1);
        const pwVisible = await page.locator('[data-test="sheet"]').isVisible().catch(() => false);
        console.error(`       dom=${domCount} pw=${pwCount} visible=${pwVisible}`);
        await page.screenshot({
          path: `${ARTIFACTS}fail-${check.name.replace(/\W+/g, "-")}.png`,
          fullPage: true,
        });
      }
    }

    // Capture the app in the state a reviewer wants to see: a grounded answer, and the evidence
    // behind it. The checks above leave the app on a fresh conversation, so ask again first.
    await closeSheet(page);
    await ask(page, "Where is MSCU1234567?");
    await page.screenshot({ path: `${ARTIFACTS}device-chat.png`, fullPage: false });
    await tap(page, '[data-test="evidence-btn"]').catch(() => undefined);
    await page.waitForSelector('[data-test="sheet"]:not([hidden])', { timeout: 5000 })
      .catch(() => undefined);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${ARTIFACTS}device-evidence.png` });

    // The same two screens in dark mode, and the chat on a wide screen, so a reviewer can look at
    // the provenance chip in every theme and layout it ships in (DESIGN.md).
    await page.emulateMedia({ colorScheme: "dark" });
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${ARTIFACTS}device-evidence-dark.png` });
    await closeSheet(page);
    await page.screenshot({ path: `${ARTIFACTS}device-chat-dark.png` });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${ARTIFACTS}device-chat-wide-dark.png` });
    await page.emulateMedia({ colorScheme: "light" });
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${ARTIFACTS}device-chat-wide.png` });
    await page.setViewportSize({ width: 390, height: 844 });

    // Part II §89: a shell with an issuer configured shows a sign-in screen before the app opens.
    // A scripted bridge stands in for the Android shell; the browser step of the flow is the part
    // that cannot be exercised here.
    {
      const signInPage = await context.newPage();
      const signInErrors: string[] = [];
      signInPage.on("pageerror", (e) => signInErrors.push(String(e)));
      await signInPage.addInitScript((port: number) => {
        // A compiler that keeps names (keepNames) wraps named functions in a `__name` helper the page lacks.
        (window as unknown as Record<string, unknown>)["__name"] = (f: unknown) => f;
        window.__LAP_ENV__ = {
          AGENT_API_URL: `http://127.0.0.1:${port}`, ELECTRIC_URL: "http://localhost:5133",
          DATABASE_URL: "postgres://localhost:5432/agent", LLM_RUNTIME: "heuristic",
          EMBEDDING_MODEL: "hashing-384-v1", EMBEDDING_DIM: "384", LOG_LEVEL: "warn",
        };
        const tenant = "11111111-1111-7111-8111-111111111111";
        const enc = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
        const token = `${enc({ alg: "ES256" })}.${enc({ tenant_id: tenant })}.sig`;
        let signedIn = false;
        let attempts = 0;
        const w = window as unknown as Record<string, unknown> & {
          __lapResolve?: (p: { id: string; value: string }) => void;
          __lapAuthEvent?: (e: { kind: string; text: string }) => void;
        };
        w["__signInStarts"] = 0;
        w["LapNativeBridge"] = {
          modelAvailable: () => false, modelGenerate: () => undefined, speechAvailable: () => false,
          asrAvailable: () => false, asrStreamingAvailable: () => false, ttsAvailable: () => false,
          asrTranscribe: () => undefined, asrStart: () => undefined, asrStop: () => undefined,
          asrCancel: () => undefined, ttsSpeak: () => undefined, ttsCancel: () => undefined,
          pendingCaller: () => "",
          signInAvailable: () => true,
          signedIn: () => signedIn,
          startSignIn: () => {
            attempts += 1;
            w["__signInStarts"] = attempts;
            // The first attempt is refused by the issuer; the second succeeds.
            setTimeout(() => {
              if (attempts === 1) w.__lapAuthEvent?.({ kind: "error", text: "access_denied" });
              else { signedIn = true; w.__lapAuthEvent?.({ kind: "signed_in", text: "" }); }
            }, 50);
            return true;
          },
          accessToken: (id: string) => setTimeout(() => w.__lapResolve?.({
            id, value: JSON.stringify({ status: "token", token }),
          }), 0),
          signOut: (id: string) => setTimeout(() => w.__lapResolve?.({ id, value: "ok" }), 0),
        };
      }, apiPort);
      await signInPage.goto(`http://127.0.0.1:${web.port}/index.html`, { waitUntil: "domcontentloaded" });

      signInPage.on("console", (m) => { if (m.type() === "error") signInErrors.push(m.text()); });
      await signInPage.waitForSelector('[data-test="signin-button"]', { timeout: 30_000 }).catch((e: unknown) => {
        throw new Error(`no sign-in screen (${signInErrors.join(" | ") || "no errors"}): ${String(e).slice(0, 80)}`);
      });
      const first = await signInPage.textContent('[data-test="signin-button"]');
      if (first !== "Sign in") throw new Error(`first button says ${String(first)}`);
      const focused = await signInPage.evaluate(
        () => document.activeElement?.getAttribute("data-test") === "signin-button");
      if (!focused) throw new Error("the sign-in button is not focused");
      await signInPage.screenshot({ path: `${ARTIFACTS}signin.png` });

      await signInPage.click('[data-test="signin-button"]');
      await signInPage.waitForFunction(
        () => document.querySelector('[data-test="signin-status"]')?.textContent?.includes("access_denied") === true,
        undefined, { timeout: 10_000 });
      const retry = await signInPage.textContent('[data-test="signin-button"]');
      if (retry !== "Try again") throw new Error(`retry button says ${String(retry)}`);
      const role = await signInPage.getAttribute('[data-test="signin-status"]', "role");
      if (role !== "alert") throw new Error("a failed sign-in is not announced as an alert");

      await signInPage.click('[data-test="signin-button"]');
      await signInPage.waitForFunction(
        () => (window as { __LAP_READY__?: boolean }).__LAP_READY__ === true, undefined, { timeout: 90_000 });
      const starts = await signInPage.evaluate(
        () => (window as unknown as { __signInStarts: number }).__signInStarts);
      if (starts !== 2) throw new Error(`expected 2 sign-in attempts, saw ${starts}`);
      if (signInErrors.length > 0) throw new Error(`page errors: ${signInErrors.join(" | ")}`);
      // The erase action exists in a shell, asks twice, and can be backed out of without effect.
      await signInPage.click('[data-test="agents"]');
      await signInPage.waitForSelector('[data-test="signout"]', { timeout: 5000 });
      await signInPage.click('[data-test="signout"]');
      await signInPage.waitForSelector('[data-test="signout-confirm"]', { timeout: 5000 });
      const warned = await signInPage.textContent('[data-test="signout-confirm"]');
      if (!warned?.includes("permanently deletes")) throw new Error("the erase warning does not say what is lost");
      await signInPage.click('[data-test="signout-confirm"] >> text=Cancel');
      await signInPage.waitForSelector('[data-test="signout"]', { timeout: 5000 });
      console.log("  ok   sign-in screen: shown, refusal retried, app opens, erase asks twice");
      await signInPage.close();
    }

    // ADR-0015: an AppWithAI deployment. The person signs in with the application's own password on
    // this origin; the session endpoints are stubbed here as deploy/nginx would route them.
    {
      const appPage = await context.newPage();
      const appErrors: string[] = [];
      appPage.on("pageerror", (e) => appErrors.push(String(e)));
      let signedIn = false;
      const posted: string[] = [];
      await appPage.route("**/api/v1/session", (route) => route.fulfill(signedIn
        ? { status: 200, contentType: "application/json", body: JSON.stringify({ tenantId: "0b0a1d7e-5c1a-4f7e-9a51-2a9f3c6c2d10", subjectId: "u-ada", email: "ada@example.com" }) }
        : { status: 401, contentType: "application/json", body: JSON.stringify({ error: { kind: "unauthorized" } }) }));
      await appPage.route("**/api/auth/sign-in/email", async (route) => {
        const body = JSON.parse(route.request().postData() ?? "{}") as { email?: string; password?: string };
        posted.push(String(body.email));
        signedIn = body.password === "pw";
        await route.fulfill(signedIn
          ? { status: 200, contentType: "application/json", body: "{}", headers: { "set-cookie": "crm_app.session_token=t; Path=/; HttpOnly" } }
          : { status: 401, contentType: "application/json", body: JSON.stringify({ message: "Invalid email or password" }) });
      });
      await appPage.addInitScript((origin: string) => {
        (window as unknown as Record<string, unknown>)["__name"] = (f: unknown) => f;
        window.__LAP_ENV__ = {
          AGENT_API_URL: origin, AUTH_MODE: "appwithai", APP_NAME: "CRM",
          APPWITHAI_TENANT_ID: "0b0a1d7e-5c1a-4f7e-9a51-2a9f3c6c2d10",
          ENABLED_AGENTS: "business-application",
          ELECTRIC_URL: "http://localhost:5133", DATABASE_URL: "postgres://localhost:5432/agent",
          LLM_RUNTIME: "heuristic", EMBEDDING_MODEL: "hashing-384-v1", EMBEDDING_DIM: "384", LOG_LEVEL: "warn",
        };
      }, `http://127.0.0.1:${web.port}`);
      await appPage.goto(`http://127.0.0.1:${web.port}/index.html`, { waitUntil: "domcontentloaded" });
      await appPage.waitForSelector('[data-test="app-signin"]', { timeout: 30_000 }).catch((e: unknown) => {
        throw new Error(`no application sign-in form (${appErrors.join(" | ") || "no errors"}): ${String(e).slice(0, 80)}`);
      });
      const heading = await appPage.textContent(".boot__title");
      if (heading !== "Sign in to CRM") throw new Error(`the form is headed ${String(heading)}`);
      await appPage.screenshot({ path: `${ARTIFACTS}signin-appwithai.png` });

      await appPage.fill('[data-test="signin-email"]', "ada@example.com");
      await appPage.fill('[data-test="signin-password"]', "wrong");
      await appPage.click('[data-test="signin-button"]');
      await appPage.waitForFunction(
        () => document.querySelector('[data-test="signin-status"]')?.getAttribute("role") === "alert",
        undefined, { timeout: 10_000 });
      const refused = await appPage.textContent('[data-test="signin-status"]');
      if (!refused?.includes("not accepted")) throw new Error(`a wrong password says ${String(refused)}`);
      // Only the password is typed again: the redrawn form keeps the e-mail and focuses the password.
      const kept = await appPage.inputValue('[data-test="signin-email"]');
      if (kept !== "ada@example.com") throw new Error(`the e-mail was not kept after a refusal: ${kept}`);
      const focused = await appPage.evaluate(() => document.activeElement?.getAttribute("data-test"));
      if (focused !== "signin-password") throw new Error(`focus after a refusal is on ${String(focused)}`);

      await appPage.fill('[data-test="signin-password"]', "pw");
      await appPage.click('[data-test="signin-button"]');
      await appPage.waitForFunction(
        () => (window as { __LAP_READY__?: boolean }).__LAP_READY__ === true, undefined, { timeout: 90_000 });
      // D3: a browser with no native key store still seals, under its own non-extractable key.
      const keyDb = await appPage.evaluate(async () =>
        (await indexedDB.databases()).some((d) => d.name === "lap-device-key"));
      if (!keyDb) throw new Error("no browser device key was created: data would be unsealed");
      if (posted.length !== 2) throw new Error(`expected 2 sign-in posts, saw ${posted.length}`);
      if (appErrors.length > 0) throw new Error(`page errors: ${appErrors.join(" | ")}`);
      console.log("  ok   AppWithAI sign-in: application password, refusal shown, app opens sealed");

      // ADR-0016: an application answer is drawn as an A2UI surface by CopilotKit's A2UI renderer,
      // and a pressed button asks the next question. The agent server is stubbed with what the
      // connectors return, in the Application Dictionary's labels.
      const operations: string[] = [];
      let finished = false;
      await appPage.route("**/api/v1/data/fetch", async (route) => {
        const req = JSON.parse(route.request().postData() ?? "{}") as { operation?: string; arguments?: Record<string, unknown> };
        operations.push(String(req.operation));
        const live = (data: Record<string, unknown>) => ({
          status: 200, contentType: "application/json",
          body: JSON.stringify({ source: "appwithai-service", authority: "AppWithAI application", retrievedAt: new Date().toISOString(), data }),
        });
        switch (req.operation) {
          case "list_entities":
            return route.fulfill(live({ entities: [{ name: "Fee Invoice", description: "An invoice for fees" }] }));
          case "search_records":
            return route.fulfill(live({ entity: "Fee Invoice", total: 1, canCreate: true, ...(req.arguments?.["awaiting"] === true ? { awaiting: true } : {}), records: [
              { id: "7c9e6679-7425-40de-944b-e07fc1f90ae7", title: "INV-001", status: "Draft",
                ...(req.arguments?.["awaiting"] === true ? { received: [{ from: "Ada", role: "Nurse", note: "Please check this", at: "2026-12-28T09:20:00.000Z" }] } : {}), fields: { "Invoice Number": "INV-001", Account: "Acme Ltd", Amount: 120 } },
            ] }));
          case "send_recipients":
            return route.fulfill(live({ roles: [{ key: "nurse", name: "Nurse", people: 2 }],
              people: req.arguments?.["search"] === "bob" ? [{ id: "u-2", name: "Bob", roles: ["Nurse"] }]
                : [{ id: "u-2", name: "Bob", roles: ["Nurse"] }, { id: "u-3", name: "Eve", roles: ["Nurse"] }] }));
          case "get_record":
            return route.fulfill(live({ entity: "Fee Invoice", id: "7c9e6679-7425-40de-944b-e07fc1f90ae7", title: "INV-001", status: "Draft", version: 3, canEdit: true, canSend: true,
              ...(finished ? {} : { received: [{ from: "Ada", role: "Nurse", note: "Please check this", at: "2026-12-28T09:20:00.000Z" }] }),
              fields: { "Invoice Number": "INV-001", Account: "Acme Ltd", Amount: 120 },
              sections: [{ title: "Billing", fields: ["Invoice Number", "Account", "Amount"] }] }));
          case "list_actions":
            return route.fulfill(live({ entity: "Fee Invoice", id: "7c9e6679-7425-40de-944b-e07fc1f90ae7", actions: [{ event: "issue", label: "Issued", to: "issued" }] }));
          case "edit_form":
            return route.fulfill(live({ entity: "Fee Invoice", id: "7c9e6679-7425-40de-944b-e07fc1f90ae7", title: "INV-001", version: 3,
              fields: [
                { label: "Amount", kind: "number", value: "120", required: true },
                { label: "Notes", kind: "long-text", value: "", help: "Anything the payer said" },
                { label: "Priority", kind: "choice", value: "LOW", options: [{ value: "LOW", label: "Low" }, { value: "HIGH", label: "High" }] },
              ],
              fixed: [{ label: "Account", value: "Acme Ltd" }, { label: "Status", value: "Draft" }] }));
          case "new_form":
            return route.fulfill(live({ entity: "Fee Invoice", fields: [
              { label: "Invoice Number", kind: "text", value: null, required: true },
              { label: "Account", kind: "reference", value: null, required: true },
              { label: "Paid", kind: "yesno", value: false },
            ] }));
          case "reference_search":
            return route.fulfill(live({ choices: req.arguments?.["search"] === "acme"
              ? [{ value: "acc-9", label: "Acme Ltd" }]
              : [{ value: "acc-1", label: "Northwind" }, { value: "acc-9", label: "Acme Ltd" }], total: 2 }));
          default:
            return route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
        }
      });
      const answered = async (before: number) => {
        await appPage.waitForFunction(
          (n) => document.querySelectorAll('[data-test="surface"]').length > n, before, { timeout: 45_000 });
      };
      await appPage.fill("textarea", "Show me Fee Invoices");
      await appPage.keyboard.press("Enter");
      await answered(0);
      const card = appPage.locator('[data-test="surface"]').last();
      const cardText = await card.innerText();
      for (const want of ["INV-001", "Draft", "Account", "Acme Ltd"]) {
        if (!cardText.includes(want)) throw new Error(`the record card lacks ${want}: ${cardText}`);
      }
      await appPage.screenshot({ path: `${ARTIFACTS}a2ui-records.png` });
      await card.getByRole("button", { name: "Open" }).click();
      await answered(1);
      const asked = await appPage.locator('[data-test="msg-user"]').last().innerText();
      if (!asked.includes("Open Fee Invoice INV-001") || asked.includes("7c9e6679")) throw new Error(`Open asked ${asked}`);
      const detail = await appPage.locator('[data-test="surface"]').last().innerText();
      for (const want of ["Billing", "What you can do next", "Issued"]) {
        if (!detail.includes(want)) throw new Error(`the record surface lacks ${want}: ${detail}`);
      }
      // Edit opens a form (ADR-0017) and the lifecycle's next step a confirmation (ADR-0018):
      // neither writes anything by itself.
      const buttons = await appPage.locator('[data-test="surface"]').last().getByRole("button").allInnerTexts();
      if (buttons.map((b) => b.trim()).join("|") !== "Mark as done|Edit|Send|Issued") throw new Error(`the record surface offers ${buttons.join(",")}`);
      if (!operations.includes("get_record")) throw new Error(`Open fetched ${operations.join(",")}`);
      if (appErrors.length > 0) throw new Error(`page errors: ${appErrors.join(" | ")}`);
      await appPage.screenshot({ path: `${ARTIFACTS}a2ui-record.png` });
      console.log("  ok   A2UI: records drawn as cards, Open asks the next question, Edit and the actions offered");

      // ADR-0017: Edit opens the record's form; Save sends only what changed, on the save path.
      const saves: Record<string, unknown>[] = [];
      await appPage.route("**/api/v1/data/update", async (route) => {
        saves.push(JSON.parse(route.request().postData() ?? "{}") as Record<string, unknown>);
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
          source: "appwithai-service", authority: "AppWithAI application", retrievedAt: new Date().toISOString(),
          data: { entity: "Fee Invoice", id: "7c9e6679-7425-40de-944b-e07fc1f90ae7", title: "INV-001", version: 4, saved: ["Amount"] },
        }) });
      });
      const lastSave = () => saves.at(-1) as { operation?: string; arguments?: Record<string, unknown> } | undefined;
      await appPage.locator('[data-test="surface"]').last().getByRole("button", { name: "Edit" }).click();
      await appPage.waitForSelector('[data-test="edit-form"]', { timeout: 20_000 });
      const labels = await appPage.locator('[data-test="edit-field"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-label")));
      if (labels.join("|") !== "Amount|Notes|Priority") throw new Error(`the edit form offers ${labels.join(",")}`);
      if (await appPage.locator('[data-test="edit-mic"]').count() !== 3) throw new Error("each text, number and choice field should take speech");
      if (!(await appPage.locator('[data-test="edit-save"]').isDisabled())) throw new Error("Save is on before anything changed");
      if (operations.some((o) => o === "update_record")) throw new Error("the save went down the read path");
      await appPage.fill("#edit-Amount", "150");
      await appPage.screenshot({ path: `${ARTIFACTS}edit-record.png` });
      await appPage.click('[data-test="edit-save"]');
      await answered(2);
      const saved = saves[0] as { operation?: string; arguments?: Record<string, unknown> } | undefined;
      if (saved?.operation !== "update_record" || JSON.stringify(saved.arguments) !== JSON.stringify({
        entity: "Fee Invoice", id: "7c9e6679-7425-40de-944b-e07fc1f90ae7", version: 3, changes: { Amount: "150" },
      })) throw new Error(`saved ${JSON.stringify(saves)}`);
      const reopened = await appPage.locator('[data-test="msg-user"]').last().innerText();
      if (!reopened.includes("Open Fee Invoice INV-001")) throw new Error(`after Save asked ${reopened}`);
      if (appErrors.length > 0) throw new Error(`page errors: ${appErrors.join(" | ")}`);
      console.log("  ok   Edit: the record's form, speech on its fields, only the change saved, on the save path");

      // ADR-0018: an action button asks first; only the confirmation presses it, on the save path.
      const before = saves.length;
      await appPage.locator('[data-test="surface"]').last().getByRole("button", { name: "Issued" }).click();
      await appPage.waitForSelector('[data-test="press-confirm"]', { timeout: 20_000 });
      if (saves.length !== before) throw new Error("the button wrote before it was confirmed");
      await appPage.screenshot({ path: `${ARTIFACTS}press-action.png` });
      await appPage.click('[data-test="press-confirm"]');
      await answered(3);
      if (lastSave()?.operation !== "press_action" || JSON.stringify(lastSave()?.arguments) !== JSON.stringify({
        entity: "Fee Invoice", id: "7c9e6679-7425-40de-944b-e07fc1f90ae7", version: 3, event: "issue",
      })) throw new Error(`pressed ${JSON.stringify(lastSave())}`);
      console.log("  ok   Actions: a button asks, the confirmation presses it, the record is opened again");

      // ADR-0018: a new record, its reference chosen from a list searched as the person types.
      await appPage.locator('[data-test="surface"]').first().getByRole("button", { name: "New Fee Invoice" }).click();
      await appPage.waitForSelector('[data-test="edit-form"]', { timeout: 20_000 });
      await appPage.fill("#edit-Invoice-Number", "INV-002");
      await appPage.click('[data-test="edit-save"]');
      const needed = await appPage.locator('[data-test="edit-problem"]').innerText();
      if (needed !== "Still needed: Account.") throw new Error(`with no account the form says ${needed}`);
      await appPage.click('[data-test="pick-open"]');
      await appPage.fill('[data-test="pick-search"]', "acme");
      await appPage.waitForFunction(() => document.querySelectorAll('[data-test="pick-choice"]').length === 1, undefined, { timeout: 20_000 });
      await appPage.screenshot({ path: `${ARTIFACTS}new-record.png` });
      await appPage.click('[data-test="pick-choice"]');
      await appPage.click('[data-test="edit-save"]');
      await answered(4);
      if (lastSave()?.operation !== "create_record" || JSON.stringify(lastSave()?.arguments) !== JSON.stringify({
        entity: "Fee Invoice", values: { "Invoice Number": "INV-002", Account: "acc-9" },
      })) throw new Error(`added ${JSON.stringify(lastSave())}`);
      if (appErrors.length > 0) throw new Error(`page errors: ${appErrors.join(" | ")}`);
      console.log("  ok   New: what is missing is named, a reference is chosen by name, one record added");

      // ADR-0021: Pending says why a record is there; Send and Mark as done take the save path.
      await appPage.locator('[data-test="surface"]').first().getByRole("button", { name: "Pending" }).click();
      await answered(5);
      const pending = appPage.locator('[data-test="surface"]').last();
      const pendingText = await pending.innerText();
      for (const want of ["Pending Fee Invoice", "Sent to Nurse by Ada", "Please check this"]) {
        if (!pendingText.includes(want)) throw new Error(`the Pending list lacks ${want}: ${pendingText}`);
      }
      await appPage.screenshot({ path: `${ARTIFACTS}pending.png` });
      await pending.getByRole("button", { name: "Open" }).click();
      await answered(6);
      await appPage.locator('[data-test="surface"]').last().getByRole("button", { name: "Send", exact: true }).click();
      await appPage.waitForSelector('[data-test="send-choice"]', { timeout: 20_000 });
      if (!(await appPage.locator('[data-test="send-confirm"]').isDisabled())) throw new Error("Send is on before anyone is chosen");
      await appPage.fill('[data-test="send-search"]', "bob");
      await appPage.waitForFunction(() => document.querySelectorAll('[data-test="send-choice"]').length === 2, undefined, { timeout: 20_000 });
      await appPage.locator('[data-test="send-choice"]', { hasText: "Bob" }).click();
      await appPage.fill("#send-note", "Over to you");
      await appPage.screenshot({ path: `${ARTIFACTS}send-record.png` });
      const sendsBefore = saves.length;
      await appPage.click('[data-test="send-confirm"]');
      await appPage.waitForSelector('[data-test="send-sent"]', { timeout: 20_000 });
      if (saves.length !== sendsBefore + 1 || lastSave()?.operation !== "send_record" || JSON.stringify(lastSave()?.arguments) !== JSON.stringify({
        entity: "Fee Invoice", id: "7c9e6679-7425-40de-944b-e07fc1f90ae7", to: "u-2", note: "Over to you",
      })) throw new Error(`sent ${JSON.stringify(lastSave())}`);
      await appPage.getByRole("button", { name: "Close", exact: true }).last().click();
      await appPage.locator('[data-test="surface"]').last().getByRole("button", { name: "Mark as done" }).click();
      await appPage.waitForSelector('[data-test="done-confirm"]', { timeout: 20_000 });
      finished = true;
      await appPage.click('[data-test="done-confirm"]');
      await answered(7);
      if (lastSave()?.operation !== "finish_received") throw new Error(`finished ${JSON.stringify(lastSave())}`);
      const after = await appPage.locator('[data-test="surface"]').last().innerText();
      if (after.includes("Mark as done")) throw new Error("the record still says it was sent here");
      if (appErrors.length > 0) throw new Error(`page errors: ${appErrors.join(" | ")}`);
      console.log("  ok   Send and Pending: why a record is there, one person chosen, the note sent, marked as done");
      await appPage.close();
    }

    // A clean console is part of the deliverable: an exception on a phone is a crash.
    const ignorable =
      /favicon|manifest|ERR_INTERNET_DISCONNECTED|Failed to load resource.*(5133|8787)/i;
    let forgiven = abortedOnPurpose;
    const real = consoleErrors.filter((e) => {
      if (ignorable.test(e)) return false;
      if (forgiven > 0 && /net::ERR_FAILED/.test(e)) {
        forgiven -= 1;
        return false;
      }
      return true;
    });
    if (real.length > 0) {
      failures += 1;
      console.error(`  FAIL browser console errors:\n    ${real.slice(0, 5).join("\n    ")}`);
    }
  } finally {
    await browser?.close();
    await web.close();
    await api.close();
  }

  console.log(failures === 0 ? "\ne2e: all checks passed" : `\ne2e: ${failures} check(s) failed`);
  return failures === 0 ? 0 : 1;
}

main()
  .then((code) => process.exit(code))
  .catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
