/**
 * The sign-in screen.
 *
 * It shows the seeded credentials. That looks wrong for a second and then does
 * not: the database is a file in the reader's own browser, created by the page
 * they are looking at, so there is no one to keep the password from. Hiding it
 * would only produce an application that cannot be opened by the person it was
 * generated for.
 *
 * It lists **every** seeded account rather than only the administrator, and
 * says how many entities each role can see. The administrator bypasses every
 * restriction the model wrote, so an application you can only sign into as the
 * administrator is one whose access control you cannot look at — the row
 * reading `support.agent@… · 5 of 17` is the invitation to try it. Clicking a
 * row fills the form, because retyping an address to compare two roles is the
 * kind of friction that stops people comparing them.
 */

import { el, mount, toast } from "../dom.js";
import { api, setToken } from "../api.js";
import { themeControl } from "../theme.js";
import { languageControl } from "../main.js";
import { rich, t } from "../translate.js";

export async function loginView(root, { project, onSignedIn }) {
  let config = null;
  try {
    config = await api.get("/auth/config");
  } catch {
    // The sign-in screen still works without the hint.
  }
  const seeded = config?.seededAdmin ?? null;
  const accounts = config?.seededAccounts ?? [];

  const email = el("input.field__input", {
    type: "text",
    id: "email",
    name: "email",
    autocomplete: "username",
    value: seeded?.email ?? "",
    required: true,
  });
  const password = el("input.field__input", {
    type: "password",
    id: "password",
    name: "password",
    autocomplete: "current-password",
    value: seeded?.password ?? "",
    required: true,
  });
  const submit = el("button.btn.btn--primary", { type: "submit" }, t("login.signIn"));

  const form = el(
    "form.login__form",
    {
      onsubmit: async (event) => {
        event.preventDefault();
        submit.disabled = true;
        submit.textContent = t("login.signingIn");
        try {
          const result = await api.post("/auth/login", {
            email: email.value.trim(),
            password: password.value,
          });
          // Before anything else calls the API: the very next request is the
          // one that loads the model, and without the token it is a 401 that
          // reads as "your session ended" a quarter-second after signing in.
          setToken(result.token);
          onSignedIn(result.user);
        } catch (error) {
          toast(error.message, "error");
          submit.disabled = false;
          submit.textContent = t("login.signIn");
          password.focus();
        }
      },
    },
    el(
      "div.field",
      el("div.field__head", el("label.field__label", { for: "email" }, t("login.email")), el("span.chip.chip--text", t("type.text"))),
      email
    ),
    el(
      "div.field",
      el("div.field__head", el("label.field__label", { for: "password" }, t("type.password")), el("span.chip.chip--text", t("type.password"))),
      password
    ),
    submit
  );

  mount(
    root,
    el(
      "div.login",
      // The theme is switchable before anyone has signed in. The choice is
      // stored per browser rather than on the account, so there is nothing to
      // wait for a session for — and this is the first screen of the
      // application, a poor one to have no say over.
      el("div.login__theme", languageControl(), themeControl()),
      el(
        "div.login__panel",
        el("div.login__mark", initials(project.name)),
        el("h1.login__title", project.name),
        el("p.login__subtitle", project.description || t("login.generated")),
        form,
        accounts.length > 1
          ? el(
              "div.accounts",
              el(
                "p.accounts__head",
                rich("login.accounts", {
                  count: accounts.length,
                  password: el("code", seeded?.password ?? "admin"),
                }),
                " ",
                config?.scoped ? t("login.pickRole") : t("login.pickOne")
              ),
              el(
                "ul.accounts__list",
                ...accounts.map((account) =>
                  el(
                    "li",
                    el(
                      "button.accounts__row",
                      {
                        type: "button",
                        onclick: () => {
                          email.value = account.email;
                          password.value = account.password;
                          password.focus();
                        },
                      },
                      el("span.accounts__role", account.role),
                      el("span.accounts__email", account.email),
                      el(
                        "span.accounts__scope",
                        account.isAdmin
                          ? t("login.allEntities", { total: config?.totalEntities ?? account.entities })
                          : /* Zero is a real answer, not a broken seed: this is
                               the account holding no functional role, and an
                               empty application is the point of it. Said plainly
                               here, because a card reading "0 of 28" and nothing
                               else looks like the generator failed. */
                            account.entities === 0
                            ? t("login.noEntities")
                            : t("login.someEntities", {
                                some: account.entities,
                                total: config?.totalEntities ?? account.entities,
                              })
                      )
                    )
                  )
                )
              )
            )
          : seeded
            ? el(
                "p.login__hint",
                t("login.administrator", { email: seeded.email, password: seeded.password }),
                " ",
                el("span.login__hint-note", t("login.onlyHere"))
              )
            : null
      ),
      el(
        "div.login__aside",
        el("h2", t("login.inThisTab")),
        el(
          "ul.login__facts",
          el("li", rich("login.database", { name: el("strong", "PostgreSQL 18") })),
          el("li", rich("login.server", { name: el("strong", t("login.serverName")) })),
          el("li", rich("login.worker", { name: el("strong", t("login.workerName")) })),
          el("li", rich("login.network", { name: el("strong", t("login.networkName")) }))
        ),
        /*
         * The other application, named on the first screen rather than behind
         * this one's sign-in.
         *
         * One model generates two applications, and the reporting one keeps its
         * own accounts — `render()` in main.js matches `#/report` *before* the
         * sign-in gate for exactly that reason, so it has never needed a session
         * in this application. Until now the only way to it was the dashboard
         * card, which is on the far side of a sign-in the reporting platform does
         * not share: a reader who stopped at this screen was never told the
         * second application existed. A plain anchor, because `hashchange` is
         * already wired to the router.
         */
        el(
          "div.login__other",
          el("h2", t("login.reporting")),
          el(
            "p.login__aside-note",
            t("login.reportingAbout")
          ),
          el("a.btn.btn--report", { href: "#/report" }, `${t("login.openReporting")} →`)
        )
      ),
      el(
        "p.login__footer",
        rich("login.builtWith", {
          name: el("a", { href: "https://appwithai.org", target: "_blank", rel: "noopener noreferrer" }, "APPWITHAI"),
        })
      )
    )
  );

  email.focus();
}

const initials = (name) =>
  String(name)
    .split(/[\s-_]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0].toUpperCase())
    .join("") || "AP";
