/**
 * The assistant's own endpoints that OpenBot's API has no word for: the session's switches, tickets
 * for framed pages, and the person's press on a proposal. Each is under the base path already, so the
 * shim in `boot.ts` leaves it alone.
 *
 * Nothing here reads a record: data reaches the conversation through the runtime's tools, which reach
 * the products through MCP only (`src/server/mcp/client.ts`).
 */
import { basePrefix } from "./base";

export const BASE = basePrefix(import.meta.env.BASE_URL);

export interface Intent {
  product: "app" | "report";
  kind: string;
  object: string;
  id?: string;
  title: string;
}

export interface Session {
  user: { email: string; name: string; admin: boolean };
  enabled: boolean;
  chatOnly: boolean;
  appName: string;
}

/** Null when nobody is signed in or the application is not answering; OpenBot's own gate says which. */
export async function loadSession(): Promise<Session | null> {
  try {
    const response = await fetch(`${BASE}/api/session`, { credentials: "same-origin" });
    return response.ok ? ((await response.json()) as Session) : null;
  } catch {
    return null;
  }
}

/** Exchange an intent for a single-use ticket. Null when it is not available to this person. */
export async function ticketFor(intent: Intent): Promise<string | null> {
  const response = await fetch(`${BASE}/api/tickets`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(intent),
  });
  if (!response.ok) return null;
  return ((await response.json()) as { ticket: string }).ticket;
}

export const intentKey = (intent: Intent): string =>
  `${intent.product}:${intent.kind}:${intent.object}:${intent.id ?? ""}`;

export interface Decision {
  ok: boolean;
  message: string;
}

/** The person's own press on a proposal card. Nothing the model says can stand in for it. */
export async function decide(id: string, verb: "confirm" | "decline"): Promise<Decision> {
  try {
    const response = await fetch(`${BASE}/api/actions/${encodeURIComponent(id)}/${verb}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    const body = (await response.json().catch(() => ({}))) as { message?: string; error?: string };
    return {
      ok: response.ok,
      message: body.message ?? body.error ?? (response.ok ? "Done." : "Refused."),
    };
  } catch {
    return { ok: false, message: "The assistant could not be reached." };
  }
}

/** The application's own sign-in, through the assistant's proxy. Null on success, else what to say. */
export async function signIn(email: string, password: string): Promise<string | null> {
  try {
    const response = await fetch(`${BASE}/api/auth/sign-in/email`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    if (response.ok) return null;
    if (response.status === 429) return "Too many attempts. Wait a minute and try again.";
    return "That e-mail address and password do not match an account.";
  } catch {
    return "The application is not answering. Try again in a moment.";
  }
}
