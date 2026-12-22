import type { SignInPrompt } from "./session.js";
import type { AppSignInPrompt } from "./appSession.js";

/**
 * The sign-in screen shown before the app opens when the shell has an issuer configured. Built from
 * the same `.boot` pieces as the start-up and error screens, so there is one visual language before
 * the chat appears. Plain DOM: nothing here needs React, and it must work before the bundle's UI
 * has been initialised.
 */
export function signInPrompt(root: HTMLElement, organisation?: string): SignInPrompt {
  return ({ error, busy, start, cancel }) => {
    const boot = document.createElement("div");
    boot.className = "boot";
    const logo = Object.assign(document.createElement("div"), { className: "boot__logo", textContent: "◈" });
    logo.setAttribute("aria-hidden", "true");
    const title = Object.assign(document.createElement("h1"), {
      className: "boot__title", textContent: organisation === undefined ? "Sign in to continue" : `Sign in to ${organisation}`,
    });
    const status = document.createElement("p");
    status.className = "boot__status";
    status.setAttribute("role", error === undefined ? "status" : "alert");
    status.setAttribute("data-test", "signin-status");
    status.textContent = busy
      ? "Finish signing in in your browser, then come back here."
      : error ?? "Your organisation signs you in through your browser.";

    const button = Object.assign(document.createElement("button"), {
      type: "button", className: "boot__action", textContent: error === undefined ? "Sign in" : "Try again",
    });
    button.setAttribute("data-test", "signin-button");
    button.disabled = busy;
    button.addEventListener("click", () => start(), { once: true });

    boot.append(logo, title, status, button);
    if (busy && cancel !== undefined) {
      const startOver = Object.assign(document.createElement("button"), {
        type: "button", className: "boot__action boot__action--quiet", textContent: "Start over",
      });
      startOver.setAttribute("data-test", "signin-cancel");
      startOver.addEventListener("click", () => cancel(), { once: true });
      boot.append(startOver);
    }
    root.replaceChildren(boot);
    if (!busy) button.focus();
  };
}

/**
 * ADR-0015 — the e-mail and password form for an AppWithAI deployment (`AUTH_MODE=appwithai`).
 * The password goes to the application's own sign-in on this origin and is never kept: the
 * application answers with its HttpOnly session cookie, which script cannot read.
 */
export function appSignInForm(
  root: HTMLElement,
  appName?: string,
): AppSignInPrompt {
  // The form is redrawn after a refusal: keep the e-mail so only the password is typed again.
  let lastEmail = "";
  return ({ error, busy, submit }) => {
    const existing = root.querySelector<HTMLFormElement>("form[data-test='app-signin']");
    if (busy && existing !== null) {
      for (const el of Array.from(existing.elements)) (el as HTMLInputElement).disabled = true;
      return;
    }
    const boot = document.createElement("div");
    boot.className = "boot";
    const logo = Object.assign(document.createElement("div"), { className: "boot__logo", textContent: "◈" });
    logo.setAttribute("aria-hidden", "true");
    const title = Object.assign(document.createElement("h1"), {
      className: "boot__title", textContent: appName === undefined ? "Sign in" : `Sign in to ${appName}`,
    });
    const status = document.createElement("p");
    status.className = "boot__status";
    status.setAttribute("role", error === undefined ? "status" : "alert");
    status.setAttribute("data-test", "signin-status");
    status.textContent = error ?? "Use the e-mail and password you use for the application.";

    const form = document.createElement("form");
    form.className = "boot__form";
    form.setAttribute("data-test", "app-signin");
    const field = (name: string, label: string, type: string, autocomplete: string): HTMLInputElement => {
      const wrap = Object.assign(document.createElement("label"), { className: "boot__field" });
      const text = Object.assign(document.createElement("span"), { textContent: label });
      const input = Object.assign(document.createElement("input"), { name, type, autocomplete, required: true });
      input.setAttribute("data-test", `signin-${name}`);
      wrap.append(text, input);
      form.append(wrap);
      return input;
    };
    const email = field("email", "E-mail", "email", "username");
    email.value = lastEmail;
    const password = field("password", "Password", "password", "current-password");
    const button = Object.assign(document.createElement("button"), {
      type: "submit", className: "boot__action", textContent: "Sign in",
    });
    button.setAttribute("data-test", "signin-button");
    form.append(button);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      lastEmail = email.value;
      submit(email.value, password.value);
    });

    boot.append(logo, title, status, form);
    root.replaceChildren(boot);
    (lastEmail === "" ? email : password).focus();
  };
}
