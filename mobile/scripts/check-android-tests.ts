/**
 * Runs the Android shell's Kotlin under Robolectric — the gate that executes it rather than
 * reading it.
 *
 * `scripts/check-kotlin.ts` proves the shell compiles against the real framework. This proves it
 * *behaves*: that the capability probes answer correctly, that a transcript survives the trip to
 * the WebView as well-formed JSON, that platform error codes are translated, and that a screened
 * caller is handed over exactly once. None of that is reachable from the browser suite, which is
 * precisely why the bugs lived there.
 *
 * It is not a device and does not pretend to be one. See `apps/android/jvm-test/build.gradle.kts`
 * for what Robolectric can and cannot tell us, and `ADR/0001-spike-results.md` for the rest.
 *
 * Skips cleanly where Gradle is unavailable, in the same spirit as the server suites skipping
 * without `DATABASE_URL`: a contributor with a bare checkout still gets a green run, and CI still
 * gets the gate.
 */
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isMainModule } from "./is-main.js";

const PROJECT_DIR = "apps/android/jvm-test";

function hasGradle(): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = spawn("gradle", ["--version"], { stdio: "ignore" });
    probe.on("close", (code) => resolve(code === 0));
    probe.on("error", () => resolve(false));
  });
}

export interface AndroidTestResult {
  ran: boolean;
  passed: boolean;
  output: string;
  reason?: string;
}

export interface TestCounts { tests: number; failures: number }

/**
 * Counts from the JUnit reports rather than from Gradle's console.
 *
 * Gradle skips the `test` task when nothing has changed, and then prints no per-test lines at all
 * — so counting stdout reports "0 passed" for a suite that is green and current. A gate that says
 * zero when it means thirteen is the kind of thing that gets believed.
 */
export function countResults(): TestCounts {
  const dir = join(PROJECT_DIR, "build/test-results/test");
  if (!existsSync(dir)) return { tests: 0, failures: 0 };

  let tests = 0;
  let failures = 0;
  for (const entry of readdirSync(dir)) {
    if (!entry.endsWith(".xml")) continue;
    const xml = readFileSync(join(dir, entry), "utf8");
    tests += Number(/tests="(\d+)"/.exec(xml)?.[1] ?? 0);
    failures += Number(/failures="(\d+)"/.exec(xml)?.[1] ?? 0)
      + Number(/errors="(\d+)"/.exec(xml)?.[1] ?? 0);
  }
  return { tests, failures };
}

export async function runAndroidTests(): Promise<AndroidTestResult> {
  if (!existsSync(`${PROJECT_DIR}/build.gradle.kts`)) {
    return { ran: false, passed: true, output: "", reason: "no JVM test project" };
  }
  if (!(await hasGradle())) {
    return { ran: false, passed: true, output: "", reason: "gradle is not installed" };
  }

  return new Promise((resolve) => {
    // `--no-daemon` keeps a long-lived JVM out of CI containers; the suite is small enough that
    // the daemon would not pay for itself.
    const child = spawn("gradle", ["test", "--console=plain", "--no-daemon"], {
      cwd: PROJECT_DIR,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let output = "";
    child.stdout.on("data", (d: Buffer) => { output += d.toString(); });
    child.stderr.on("data", (d: Buffer) => { output += d.toString(); });
    child.on("close", (code) => resolve({ ran: true, passed: code === 0, output }));
    child.on("error", (e) => resolve({
      ran: false, passed: true, output: "", reason: `gradle failed to start: ${e.message}`,
    }));
  });
}

async function main(): Promise<void> {
  const result = await runAndroidTests();

  if (!result.ran) {
    console.log(`android behavior tests skipped — ${result.reason ?? "unavailable"}`);
    return;
  }

  const { tests, failures } = countResults();
  if (result.passed && failures === 0 && tests > 0) {
    console.log(`android behavior tests: ${tests} passed under Robolectric`);
    console.log("  the shell's Kotlin runs; a device is still the only place it is proven");
    return;
  }
  if (result.passed && tests === 0) {
    console.error("gradle reported success but produced no test results — nothing was verified");
    process.exit(1);
  }

  console.error(result.output.split("\n").slice(-40).join("\n"));
  process.exit(1);
}

if (isMainModule(import.meta.url)) {
  main().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
}
