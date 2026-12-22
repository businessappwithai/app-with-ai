import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AppError, isUuid } from "@lap/agent-domain";
import { CopilotKitProvider } from "./copilot/CopilotKitProvider.js";
import { DeviceChat } from "./copilot/DeviceChat.js";
import { bootstrapDevice, type DeviceIdentity } from "./platform/bootstrap.js";
import { installNativeBridge, nativeAuth, nativeDeviceKeys } from "./platform/nativeBridge.js";
import { appSessionClient, appWithAIEnv, ensureAppSession, localStorageSubject } from "./platform/appSession.js";
import { WebCryptoDeviceKeys } from "./platform/browserDeviceKeys.js";
import { wipeDeviceData } from "./platform/deviceEncryption.js";
import { ensureSignedIn, tenantFromToken } from "./platform/session.js";
import { appSignInForm, signInPrompt } from "./platform/signInScreen.js";
import { ChatScreen } from "./ui/ChatScreen.js";
import { toolCallRenderer } from "./ui/messages.js";

function markReady(): void {
  (window as unknown as { __LAP_READY__?: boolean }).__LAP_READY__ = true;
}

/** The start-up screen again, for after the sign-in screen has replaced it. Mirrors index.html. */
function bootScreen(): HTMLElement[] {
  const boot = document.createElement("div");
  boot.className = "boot";
  boot.id = "boot";
  const logo = Object.assign(document.createElement("div"), { className: "boot__logo", textContent: "◈" });
  logo.setAttribute("aria-hidden", "true");
  const title = Object.assign(document.createElement("h1"), {
    className: "boot__title", textContent: "Local AI Agent",
  });
  const line = Object.assign(document.createElement("p"), {
    className: "boot__status", id: "boot-status", textContent: "Starting…",
  });
  const bar = document.createElement("div");
  bar.className = "boot__bar";
  bar.append(document.createElement("span"));
  boot.append(logo, title, line, bar);
  return [boot];
}

async function main(): Promise<void> {
  const root = document.querySelector<HTMLElement>("#app");
  if (root === null) throw AppError.of("internal", "missing #app root");

  try {
    // Part II §89: with an issuer configured the shell signs the user in before anything opens,
    // because the tenant (and so which database to open) comes from the token. Without one this is
    // skipped and the device runs as before.
    installNativeBridge();
    const auth = nativeAuth();
    let identity: DeviceIdentity | undefined;
    let env = window.__LAP_ENV__ ?? {};
    if (env["AUTH_MODE"] === "appwithai") {
      // ADR-0015: the session cookie only reaches this origin, so the platform's data calls go here too.
      env = appWithAIEnv(env, location.origin);
      window.__LAP_ENV__ = env;
      identity = await appWithAISignIn(root, env);
      root.replaceChildren(...bootScreen());
    } else if (auth !== undefined) {
      // The organisation name is optional shell config; without it the screen stays generic.
      const organisation = window.__LAP_ENV__?.["AUTH_ORGANISATION_NAME"]?.trim();
      const token = await ensureSignedIn(
        auth, signInPrompt(root, organisation === undefined || organisation === "" ? undefined : organisation),
      );
      const claim = window.__LAP_ENV__?.["AUTH_TENANT_CLAIM"] ?? "tenant_id";
      identity = { tenantId: tenantFromToken(token, claim), accessToken: auth.accessToken };
      root.replaceChildren(...bootScreen());
    }
    const device = await bootstrapDevice((message) => {
      const line = document.querySelector("#boot-status");
      if (line !== null) line.textContent = message;
    }, identity);
    const chat = new DeviceChat(device);

    // The device database must be closed cleanly or PGlite can leave a lock behind.
    window.addEventListener("pagehide", () => { void device.platform.dispose(); });

    root.replaceChildren();
    createRoot(root).render(
      <StrictMode>
        <CopilotKitProvider agents={chat.agents} renderToolCalls={[toolCallRenderer]}>
          <ChatScreen device={device} chat={chat} onReady={markReady} />
        </CopilotKitProvider>
      </StrictMode>,
    );
  } catch (e) {
    const error = AppError.from(e);
    const boot = document.createElement("div");
    boot.className = "boot";
    const logo = Object.assign(document.createElement("div"), { className: "boot__logo", textContent: "⚠" });
    const title = Object.assign(document.createElement("h1"), {
      className: "boot__title", textContent: "Couldn't start",
    });
    const message = Object.assign(document.createElement("p"), {
      className: "boot__status", textContent: error.message,
    });
    message.setAttribute("data-test", "boot-error");
    boot.append(logo, title, message);
    root.replaceChildren(boot);
    throw error;
  }
}

/**
 * ADR-0015 — an AppWithAI deployment: the person signs in with the application's own e-mail and
 * password on this origin. The tenant is the deployment's (I-7); the session is the application's
 * HttpOnly cookie, so there is no access token for script to hold. Without a native key store the
 * data is sealed under a non-extractable browser key (D3).
 */
async function appWithAISignIn(root: HTMLElement, env: Record<string, string | undefined>): Promise<DeviceIdentity> {
  const tenantId = env["APPWITHAI_TENANT_ID"];
  if (!isUuid(tenantId)) {
    throw AppError.of("validation", "APPWITHAI_TENANT_ID is not configured for this app", { invariant: "I-7" });
  }
  const keys = nativeDeviceKeys() ?? new WebCryptoDeviceKeys();
  const client = appSessionClient({ apiBase: env["AGENT_API_URL"] ?? location.origin });
  const remembered = localStorageSubject();
  const appName = env["APP_NAME"]?.trim();
  await ensureAppSession(
    client,
    remembered,
    appSignInForm(root, appName === undefined || appName === "" ? undefined : appName),
    async () => { await wipeDeviceData(keys, typeof indexedDB === "undefined" ? undefined : indexedDB, "lap-agent"); },
  );
  return {
    tenantId,
    accessToken: async () => undefined,
    keys,
    signOut: async () => {
      remembered.clear();
      await client.signOut();
    },
  };
}

void main();
