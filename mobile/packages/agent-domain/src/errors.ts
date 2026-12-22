export type ErrorKind =
  | "validation"      // bad input
  | "not_found"
  | "unauthorized"    // tenancy / policy (I-7, I-8)
  | "policy_denied"   // PolicyEngine rejection (I-4)
  | "timeout"         // withTimeout tripped (I-9)
  | "unavailable"     // upstream/service/model down
  | "conflict"        // sync/memory conflict (I-2)
  | "internal";

export class AppError extends Error {
  constructor(
    public readonly kind: ErrorKind,
    message: string,
    // `override`: Error already declares `cause`; §III.3's snippet predates
    // noImplicitOverride being enabled in tsconfig.base. See ADR-0004.
    public override readonly cause?: unknown,
    /** Reference the invariant this defends, e.g. "I-5". */
    public readonly invariant?: string,
  ) {
    super(message);
    this.name = "AppError";
  }

  static of(
    kind: ErrorKind,
    message: string,
    opts?: { cause?: unknown; invariant?: string },
  ): AppError {
    return new AppError(kind, message, opts?.cause, opts?.invariant);
  }

  /** Normalize anything thrown into the taxonomy. Never lets a raw value escape. */
  static from(e: unknown, kind: ErrorKind = "internal"): AppError {
    if (e instanceof AppError) return e;
    if (e instanceof Error) return new AppError(kind, e.message, e);
    return new AppError(kind, String(e), e);
  }

  toJSON(): { kind: ErrorKind; message: string; invariant?: string } {
    return this.invariant !== undefined
      ? { kind: this.kind, message: this.message, invariant: this.invariant }
      : { kind: this.kind, message: this.message };
  }
}

/** True when the failure is transient and a retry/circuit policy may apply (I-9). */
export const isTransient = (e: AppError): boolean =>
  e.kind === "timeout" || e.kind === "unavailable";
