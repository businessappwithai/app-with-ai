/**
 * The phone app's session on this platform.
 *
 * The generated application's phone app signs a person in here the way the chat assistant does
 * (`POST /api/chat/delegate`), with one more claim in the signed statement: `channel: "mobile"`.
 * The session it gets is then narrower than the person's own, for everybody, administrators
 * included:
 *
 *  - only the reports, charts and dashboards switched on for the phone (`is_mobile`), which the
 *    services in `src/lib/services/` ask of `call.actor.channel`;
 *  - only the routes below. Everything else answers as if nobody were signed in, so a route or a
 *    server function added later is closed to the phone until it is listed here.
 *
 * The mark is stored with the session when it is created, in `auth_sessions.user_agent`, so it
 * cannot be dropped by leaving out a header. The chat assistant's sessions do not carry it.
 */

/** Stored as the session's `userAgent`. */
export const MOBILE_SESSION_AGENT = "appwithai-mobile";

/** The claim that asks for one. */
export const MOBILE_CHANNEL = "mobile";

const ROUTES = [
  /\/api\/(?:reports|charts|dashboards|search)$/,
  /\/api\/(?:reports|charts)\/[^/]+(?:\/data)?$/,
  /\/api\/dashboards\/[^/]+(?:\/widgets)?$/,
];

/** Whether the phone app has any business with this request. It only ever reads. */
export function mobileMayReach(request: Pick<Request, "method" | "url">): boolean {
  if (request.method !== "GET") return false;
  const path = new URL(request.url).pathname.replace(/\/$/, "");
  return ROUTES.some((route) => route.test(path));
}
