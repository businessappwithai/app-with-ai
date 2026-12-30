/**
 * Response helpers.
 *
 * The whole backend speaks Web `Request`/`Response` rather than `req`/`res`,
 * because that is the one HTTP vocabulary both hosts share: the Node host wraps
 * `node:http` into it, and the browser host gets it from the Service Worker for
 * free. Choosing Express's shape instead would have meant reimplementing it in
 * the browser, and choosing the browser's would have meant reimplementing it in
 * Node — this way each host writes an adapter once.
 */

import { inLanguage, say } from "./say.js";

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8" };

/**
 * An error a handler can throw to produce a specific status. `message` is text or
 * a phrase (lib/say.js): `error.message` is its English, `said` what was given.
 */
export class HttpError extends Error {
  constructor(status, message, detail) {
    super(String(message));
    this.status = status;
    this.said = message;
    this.detail = detail;
  }
}

export const badRequest = (message, detail) => new HttpError(400, message, detail);
export const unauthorized = (message = say("http.unauthorized")) => new HttpError(401, message);
export const forbidden = (message = say("http.forbidden")) => new HttpError(403, message);
export const notFound = (message = say("http.notFound")) => new HttpError(404, message);
export const conflict = (message) => new HttpError(409, message);

export function json(body, init = {}) {
  const response = new Response(JSON.stringify(body ?? null), {
    status: init.status ?? 200,
    headers: { ...JSON_HEADERS, ...(init.headers ?? {}) },
  });
  // A refusal keeps the phrases it was written with, so that it can be said in
  // the caller's language on the way out (`inWordsOf`).
  if (response.status >= 400) SAID.set(response, body);
  return response;
}

const SAID = new WeakMap();

/** What a refusal was made of: its body, phrases and all. */
export const saidIn = (response) => SAID.get(response);

/** The same refusal in a speaker's language. Anything else is returned as it is. */
export function inWordsOf(speaker, response) {
  if (!speaker || !SAID.has(response)) return response;
  return new Response(JSON.stringify(inLanguage(SAID.get(response), speaker)), {
    status: response.status,
    headers: response.headers,
  });
}

export function noContent(headers = {}) {
  return new Response(null, { status: 204, headers });
}

export function text(body, init = {}) {
  return new Response(body, {
    status: init.status ?? 200,
    headers: { "Content-Type": "text/plain; charset=utf-8", ...(init.headers ?? {}) },
  });
}

/**
 * Turn a thrown value into a response.
 *
 * Anything that is not an HttpError becomes a 500 with its message: this runs
 * in the user's own browser against the user's own data, so hiding the message
 * would only make the app harder to debug without protecting anyone.
 */
/** `Key (account_number)=(ACC-1) already exists.` → `account number` */
function columnsFromDetail(detail) {
  const named = /^Key \(([^)]+)\)=/.exec(detail ?? "");
  return named ? named[1].split(/\s*,\s*/).map((column) => column.replace(/_/g, " ")).join(" and ") : null;
}

/**
 * A database constraint violation, as the status it deserves.
 *
 * PGlite raises these as plain errors carrying Postgres's SQLSTATE, so without
 * this every one was a 500 quoting the raw message: a duplicate account number
 * told the caller the server had broken, and a malformed id leaked
 * `invalid input syntax for type uuid`. The NestJS stack maps the same codes in
 * its exception filter (http-exception.filter.ts.hbs), and this follows it so
 * the two stacks answer a conflicting write the same way. Values are never
 * echoed back — only column names — since the conflicting value can be someone
 * else's data.
 */
function databaseError(error, method) {
  const code = typeof error?.code === "string" ? error.code : "";
  if (!/^(23|22)/.test(code)) return null;
  const columns = columnsFromDetail(error.detail);
  const saying = (status, key) =>
    new HttpError(status, columns ? say(`${key}In`, { columns }) : say(key));
  switch (code) {
    case "23505":
      return saying(409, "database.duplicate");
    case "23001": // a parent held by ON DELETE RESTRICT, from PostgreSQL 18
    case "23503":
      return method === "DELETE"
        ? new HttpError(409, say("database.stillReferenced"))
        : saying(400, "database.noSuchReference");
    case "23502":
      return error.column
        ? new HttpError(
            400,
            say("database.requiredIn", { columns: String(error.column).replace(/_/g, " ") })
          )
        : saying(400, "database.required");
    case "23514":
      return saying(400, "database.constraint");
    case "23P01":
      return saying(409, "database.overlap");
    case "22001":
      return new HttpError(400, say("database.tooLong"));
    case "22P02":
    case "22007":
    case "22008":
      return new HttpError(400, say("database.wrongType"));
    default:
      return null;
  }
}

export function errorResponse(error, method) {
  if (!(error instanceof HttpError)) {
    const mapped = databaseError(error, method);
    if (mapped) error = mapped;
  }
  const status = error instanceof HttpError ? error.status : 500;
  const body = {
    statusCode: status,
    message: error?.said ?? error?.message ?? say("http.internal"),
    error: status === 500 ? "Internal Server Error" : undefined,
  };
  if (error?.detail !== undefined) body.detail = error.detail;
  if (status === 500) console.error("[server]", error);
  return json(body, { status });
}

/** Parse a JSON body, tolerating an empty one. */
export async function readJson(request) {
  const raw = await request.text();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw badRequest(say("http.notJson"));
  }
}
