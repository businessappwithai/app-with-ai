import { AppError } from "@lap/agent-domain";

/**
 * I-9: no unbounded awaits. Every I/O call in the platform goes through this helper.
 * The rejection is an AppError of kind "timeout" so callers can branch on the taxonomy.
 */
export async function withTimeout<T>(
  op: () => Promise<T>,
  ms: number,
  label: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(AppError.of("timeout", `${label} exceeded ${ms}ms`, { invariant: "I-9" })),
      ms,
    );
  });
  try {
    return await Promise.race([op(), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** I-9: timeout + typed error + defined fallback, in one call. */
export async function withFallback<T>(
  op: () => Promise<T>,
  ms: number,
  label: string,
  fallback: (e: AppError) => T | Promise<T>,
): Promise<T> {
  try {
    return await withTimeout(op, ms, label);
  } catch (e) {
    return await fallback(AppError.from(e, "unavailable"));
  }
}
