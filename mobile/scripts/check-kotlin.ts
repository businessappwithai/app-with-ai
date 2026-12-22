/**
 * Type-checks the Android shell against the real Android framework.
 *
 * This gate has two tiers, and which one runs depends on what the environment can reach:
 *
 * - **Full type-check** (`android-all` present): every Kotlin source is compiled against the
 *   Android 15 framework, so `android.*` calls are resolved for real — wrong argument types,
 *   missing overrides, renamed constants and bad signatures all fail here. AndroidX is declared
 *   by the documented stubs in `apps/android/typecheck/` (see the README there for exactly how
 *   much that is worth), because AndroidX is published only on Google's Maven.
 * - **Syntax only** (no framework jar): the sources are parsed, and unresolved references are
 *   expected rather than reported. This is the fallback for a checkout with nothing downloaded.
 *
 * A full Android build — resources, manifest merging, lint, dex — still needs the SDK, and
 * `apps/android/README.md` says so.
 *
 * The gate verifies *itself* on every run, twice over. The first version of this script reported
 * "no syntax errors" while the compiler was crashing on a missing dependency, and a gate that
 * cannot fail is worse than no gate, because it is trusted:
 *
 * 1. `SYNTAX_SELF_TEST` — deliberately malformed Kotlin must be flagged.
 * 2. `TYPE_SELF_TEST` — a well-formed call with the wrong argument type must be flagged. This is
 *    the one that proves the framework is actually on the classpath: without it the file parses
 *    cleanly and the gate would pass everything while checking nothing.
 */
import { existsSync, mkdtempSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isMainModule } from "./is-main.js";

const KOTLIN_HOME = process.env["KOTLIN_COMPILER_HOME"] ?? "/opt/kotlinc-check";

/** Everything the embeddable compiler needs to start; missing any of them is a crash, not a diagnostic. */
const COMPILER_JARS = [
  "kotlin-compiler-embeddable-2.0.21.jar",
  "kotlin-stdlib-2.0.21.jar",
  "kotlinx-coroutines-core-jvm-1.8.1.jar",
  "trove4j-1.0.20200330.jar",
  // The framework classes carry JetBrains nullability annotations; without these the *backend*
  // fails with NoClassDefFoundError long after type-checking has succeeded.
  "annotations-24.1.0.jar",
].map((jar) => join(KOTLIN_HOME, jar));

const STDLIB = join(KOTLIN_HOME, "kotlin-stdlib-2.0.21.jar");
const ANNOTATIONS = join(KOTLIN_HOME, "annotations-24.1.0.jar");

/**
 * Robolectric's `android-all` is the Android framework as a plain jar, published to Maven Central
 * — which matters here, because Google's own Maven is unreachable from this environment. It is
 * the same API surface `android.jar` exposes, plus implementations nothing here calls.
 */
const FRAMEWORK_JAR = join(KOTLIN_HOME, "android-all-15-robolectric-13954326.jar");

const SOURCE_ROOT = "apps/android/app/src/main/java";
const STUB_ROOT = "apps/android/typecheck";

const SYNTAX_SELF_TEST = "class GateSelfTest { fun broken( }\n";

/**
 * Parses cleanly; fails only if `android.speech.SpeechRecognizer` is genuinely resolved.
 * `isRecognitionAvailable` takes a `Context`, and a `String` is not one.
 */
const TYPE_SELF_TEST = `
import android.speech.SpeechRecognizer
class TypeGateSelfTest {
    fun broken(): Boolean = SpeechRecognizer.isRecognitionAvailable("not a context")
}
`;

const SYNTAX_ERROR_RE = /syntax error|expecting|unexpected token|unbalanced|unclosed/i;

/** Diagnostics that only mean the Android SDK is absent — meaningful in syntax-only mode alone. */
const RESOLUTION_MARKERS = [
  "unresolved reference", "cannot access", "none of the following", "not found in module",
  "supertypes", "cannot infer", "type mismatch", "no value passed", "overload resolution",
  "must be abstract", "is not defined", "expected type", "annotation", "cannot find",
  "overrides nothing",
];

function sourcesIn(dir: string, extension: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return sourcesIn(path, extension);
    return path.endsWith(extension) ? [path] : [];
  });
}

async function compile(files: readonly string[], classpath: readonly string[]): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn("java", [
      "-cp", COMPILER_JARS.join(":"),
      "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
      ...files,
      "-no-stdlib",
      "-classpath", [STDLIB, ...classpath].join(":"),
      "-jvm-target", "17",
      "-d", mkdtempSync(join(tmpdir(), "kotlin-check-")),
    ], { stdio: ["ignore", "pipe", "pipe"] });

    let text = "";
    child.stdout.on("data", (d: Buffer) => { text += d.toString(); });
    child.stderr.on("data", (d: Buffer) => { text += d.toString(); });
    child.on("close", () => resolve(text));
    child.on("error", (e) => resolve(`compiler failed to start: ${e.message}`));
  });
}

function errorLines(output: string): string[] {
  return output.split("\n").filter((line) => line.includes("error:")).map((l) => l.trim());
}

/** In syntax-only mode, everything the missing SDK explains is filtered out. */
function syntaxErrorsIn(output: string): string[] {
  return errorLines(output).filter((line) => {
    const lower = line.toLowerCase();
    if (RESOLUTION_MARKERS.some((m) => lower.includes(m))) return false;
    return SYNTAX_ERROR_RE.test(lower);
  });
}

export interface KotlinCheckResult {
  files: number;
  mode: "typecheck" | "syntax" | "skipped";
  errors: string[];
  warnings: string[];
  /** False when the compiler could not run, or could not detect a known-bad file. */
  trustworthy: boolean;
  reason?: string;
}

export async function checkKotlin(): Promise<KotlinCheckResult> {
  const sources = sourcesIn(SOURCE_ROOT, ".kt");
  if (sources.length === 0) {
    return { files: 0, mode: "skipped", errors: [], warnings: [], trustworthy: true };
  }
  if (!COMPILER_JARS.every((jar) => existsSync(jar))) {
    return {
      files: sources.length, mode: "skipped", errors: [], warnings: [], trustworthy: true,
      reason: "Kotlin compiler jars are not installed",
    };
  }

  const probeDir = mkdtempSync(join(tmpdir(), "kotlin-selftest-"));
  const syntaxProbe = join(probeDir, "GateSelfTest.kt");
  writeFileSync(syntaxProbe, SYNTAX_SELF_TEST, "utf8");

  const framework = existsSync(FRAMEWORK_JAR);
  const classpath = framework ? [FRAMEWORK_JAR, ANNOTATIONS] : [];

  // Self-test 1: the gate must reject malformed input.
  const syntaxProbeOutput = await compile([syntaxProbe], classpath);
  if (syntaxErrorsIn(syntaxProbeOutput).length === 0) {
    return {
      files: sources.length, mode: framework ? "typecheck" : "syntax", errors: [], warnings: [],
      trustworthy: false,
      reason: `the checker did not flag deliberately broken Kotlin: ${
        syntaxProbeOutput.split("\n").find((l) => l.trim() !== "") ?? "no output"}`,
    };
  }

  if (!framework) {
    return {
      files: sources.length,
      mode: "syntax",
      errors: syntaxErrorsIn(await compile(sources, [])),
      warnings: [],
      trustworthy: true,
      reason: `${FRAMEWORK_JAR} is not installed`,
    };
  }

  // Self-test 2: the gate must reject a type error, which it can only see if the framework really
  // resolved. This is what separates "compiled against Android" from "parsed".
  const typeProbe = join(probeDir, "TypeGateSelfTest.kt");
  writeFileSync(typeProbe, TYPE_SELF_TEST, "utf8");
  const typeProbeOutput = await compile([typeProbe], classpath);
  if (errorLines(typeProbeOutput).length === 0) {
    return {
      files: sources.length, mode: "typecheck", errors: [], warnings: [], trustworthy: false,
      reason: "the checker did not flag a deliberate type error — the Android framework is on " +
        "the classpath but is not being resolved, so nothing is actually being checked",
    };
  }

  const output = await compile([...sources, ...sourcesIn(STUB_ROOT, ".java")], classpath);
  return {
    files: sources.length,
    mode: "typecheck",
    errors: errorLines(output),
    warnings: output.split("\n").filter((l) => l.includes("warning:")).map((l) => l.trim()),
    trustworthy: true,
  };
}

async function main(): Promise<void> {
  const result = await checkKotlin();

  if (result.mode === "skipped") {
    console.log(`kotlin check skipped — ${result.reason ?? "no sources"}`);
    return;
  }
  if (!result.trustworthy) {
    console.error(`kotlin check is not trustworthy: ${result.reason ?? "unknown"}`);
    process.exit(1);
  }

  const label = result.mode === "typecheck"
    ? `type-checked ${result.files} files against the Android 15 framework`
    : `parsed ${result.files} files (syntax only — ${result.reason ?? "no framework jar"})`;
  console.log(`kotlin: ${label} (self-tests passed)`);

  for (const warning of result.warnings) console.log(`  ${warning}`);
  for (const error of result.errors) console.error(`  ${error}`);
  if (result.errors.length > 0) {
    console.error(`${result.errors.length} error(s)`);
    process.exit(1);
  }
  if (result.mode === "typecheck") {
    console.log("  no errors — resources, manifest merging and lint still need the Android SDK");
  }
}

if (isMainModule(import.meta.url)) {
  main().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
}
