import type { AppError } from "./errors.js";

export type Ok<T> = { readonly ok: true; readonly value: T };
export type Err<E> = { readonly ok: false; readonly error: E };
export type Result<T, E = AppError> = Ok<T> | Err<E>;

export const ok = <T>(value: T): Ok<T> => ({ ok: true, value });
export const err = <E>(error: E): Err<E> => ({ ok: false, error });

export const isOk = <T, E>(r: Result<T, E>): r is Ok<T> => r.ok;
export const isErr = <T, E>(r: Result<T, E>): r is Err<E> => !r.ok;

/** Unwrap or throw — use only at the outermost boundary. */
export const unwrap = <T>(r: Result<T>): T => {
  if (r.ok) return r.value;
  throw r.error;
};

/** Unwrap with a fallback — the shape most call sites want (I-9: defined fallback). */
export const unwrapOr = <T>(r: Result<T>, fallback: T): T => (r.ok ? r.value : fallback);

export const mapResult = <T, U>(r: Result<T>, f: (value: T) => U): Result<U> =>
  r.ok ? ok(f(r.value)) : r;
