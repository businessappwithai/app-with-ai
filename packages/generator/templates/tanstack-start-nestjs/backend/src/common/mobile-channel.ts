/**
 * The phone app as a channel of its own.
 *
 * The phone's server signs a person in by delegation (`app-delegate.ts`) and
 * then calls this API as that person. Two things narrow such a session, for
 * everybody, administrators included:
 *
 *  - **Which records.** Only the windows switched on for the phone
 *    (`sys_window.is_mobile`), decided in CapabilityService with every other
 *    access question. A role still has to allow the record: the switch only
 *    ever takes away.
 *  - **Which routes.** The ones the phone app uses, and no others. A route
 *    added later is closed to it until it is listed here.
 *
 * The session carries the mark itself, in its stored `userAgent`, written when
 * the session is created. So it cannot be dropped by leaving out a header, and
 * a person's own browser session is never affected.
 */

/** Stored as the `userAgent` of a session opened by delegation. */
export const MOBILE_SESSION_AGENT = 'appwithai-mobile';

/** `details.code` of the 403 a phone receives for what is not switched on for it. */
export const NOT_ON_MOBILE_CODE = 'NOT_ON_MOBILE';

export function isMobileSession(session: unknown): boolean {
  const stored = (session as { session?: { userAgent?: unknown } } | null)?.session;
  return stored?.userAgent === MOBILE_SESSION_AGENT;
}

const NAME = '[A-Za-z0-9_-]+';

const ROUTES: Array<{ methods: string[]; path: RegExp }> = [
  { methods: ['GET'], path: /^\/(me|me\/permissions|sys\/tables)$/ },
  { methods: ['GET'], path: new RegExp(`^/bus/(?!manual$)${NAME}(/(meta|fields/form|fields/grid))?$`) },
  { methods: ['GET'], path: new RegExp(`^/bus/${NAME}/(?!schema$)${NAME}(/(actions|recipients|received))?$`) },
  { methods: ['POST'], path: new RegExp(`^/bus/${NAME}(/${NAME}/(transition|send|received/done))?$`) },
  { methods: ['PATCH'], path: new RegExp(`^/bus/${NAME}/${NAME}$`) },
];

/** Whether the phone app has any business with this route. `url` is the raw request URL, `/api` included. */
export function mobileMayReach(method: string, url: string): boolean {
  const path = (url.split('?')[0] ?? '').replace(/^\/api(?=\/)/, '').replace(/\/$/, '');
  return ROUTES.some((route) => route.methods.includes(method.toUpperCase()) && route.path.test(path));
}
