/**
 * Send a record to a person or to a role, with a note; and, on the other side,
 * who sent it and what they wrote.
 *
 * The server's list (`GET …/:id/recipients`) holds only roles that can open this
 * kind of record and people who hold one. Sending gives nobody access: it puts the
 * record on that person's Pending list, or on that of everybody who holds the role.
 */

import { el, mount, toast } from "../dom.js";
import { api, queryString } from "../api.js";
import { formatLocale, t } from "../translate.js";

/** Who sent it, when, and the note as it was typed. */
export function receivedNote(item) {
  const name = item.from ?? "–";
  return el(
    "div.sent",
    el(
      "p.sent__who",
      el("span", item.role ? t("send.sentToRoleBy", { role: item.role, name }) : t("send.sentToYouBy", { name })),
      " ",
      el(
        "time",
        { datetime: item.at },
        new Date(item.at).toLocaleString(formatLocale(), { dateStyle: "medium", timeStyle: "short" })
      )
    ),
    item.note ? el("p.sent__note", { dir: "auto" }, item.note) : null
  );
}

/** What this person was sent about the record, until they are done with it. */
export async function receivedBanner(slot, path, onDone) {
  const items = await api.get(`${path}/received`).catch(() => []);
  if (!items.length) return;
  const done = el("button.btn.btn--small", { type: "button", "data-testid": "record-received-done" }, t("send.markAsDone"));
  done.onclick = async () => {
    done.disabled = true;
    try {
      await api.post(`${path}/received/done`, {});
      mount(slot);
      toast(t("send.markedAsDone"), "success");
      await onDone();
    } catch (error) {
      done.disabled = false;
      toast(error.message, "error");
    }
  };
  mount(slot, el("section.received", { "data-testid": "record-received" }, el("div.received__items", items.map(receivedNote)), done));
}

/**
 * The Send button and the panel it opens under the record's heading. `unsaved`
 * says whether the form holds changes nobody else would see.
 */
export function sendControl(path, unsaved) {
  const panel = el("div");
  const button = el("button.btn.btn--small", { type: "button", "aria-expanded": "false", "data-testid": "record-send" }, t("send.send"));
  const close = () => {
    mount(panel);
    button.setAttribute("aria-expanded", "false");
  };

  const open = () => {
    let chosen = null;
    let asked = 0;
    const people = el("div.sendto__list", { role: "radiogroup", "aria-label": t("send.sendRecordTo") });
    const more = el("p.sendto__hint", { hidden: true });
    const problem = el("p.sendto__problem", { role: "alert", hidden: true });
    const note = el("textarea.field__input", {
      rows: 3, maxlength: 2000, placeholder: t("send.notePlaceholder"), "aria-label": t("send.note"),
    });
    const confirm = el(
      "button.btn.btn--primary",
      { type: "button", disabled: true, "data-testid": "record-send-confirm" },
      t("send.chooseRecipient")
    );

    const row = (testid, key, name, detail, to) => {
      const radio = el("input", { type: "radio", name: "send-to", checked: chosen?.key === key });
      radio.onchange = () => {
        chosen = { key, name, to };
        confirm.disabled = false;
        mount(confirm, t("send.sendToName", { name }));
      };
      return el("label.sendto__row", { "data-testid": testid }, radio, el("span", el("span.sendto__name", name), el("span.sendto__detail", detail)));
    };
    const group = (title, rows) => (rows.length ? [el("p.sendto__group", title), ...rows] : []);

    const find = async () => {
      const mine = ++asked;
      const search = searchInput.value.trim();
      try {
        const found = await api.get(`${path}/recipients${queryString({ search })}`);
        if (mine !== asked) return; // a later letter has been asked about
        const rows = [
          ...group(t("send.roles"), found.roles.map((role) =>
            row("record-send-role", `role:${role.key}`, role.name, t("send.usersHold", { count: role.people }), { toRole: role.key }))),
          ...group(t("send.people"), found.data.map((person) =>
            row("record-send-person", person.id, person.name, [person.roles.join(", "), person.email].filter(Boolean).join(" · "), { to: person.id }))),
        ];
        mount(people, rows.length ? rows : el("p.sendto__hint", t(search ? "send.noOneMatches" : "send.nobodyElseCanOpen")));
        more.hidden = !found.more;
        mount(more, found.more ? t("send.moreTypeToFind", { count: found.data.length }) : null);
      } catch (error) {
        if (mine === asked) mount(people, el("p.sendto__problem", { role: "alert" }, error.message));
      }
    };
    let timer;
    const searchInput = el("input.field__input", {
      type: "search", autocomplete: "off", placeholder: t("send.findRecipient"), "aria-label": t("send.findRecipient"),
      oninput: () => { clearTimeout(timer); timer = setTimeout(find, 250); },
    });

    confirm.onclick = async () => {
      confirm.disabled = true;
      problem.hidden = true;
      try {
        await api.post(`${path}/send`, { ...chosen.to, note: note.value.trim() || undefined });
        toast(t("send.sentTo", { name: chosen.name }), "success");
        close();
        button.focus();
      } catch (error) {
        confirm.disabled = false;
        problem.hidden = false;
        mount(problem, error.message);
      }
    };

    mount(
      panel,
      el(
        "section.sendto",
        { "aria-label": t("send.sendRecordTo"), "data-testid": "record-send-panel", onkeydown: (event) => {
          if (event.key !== "Escape") return;
          close();
          button.focus();
        } },
        el("h3.sendto__title", t("send.sendRecordTo")),
        searchInput,
        people,
        more,
        note,
        problem,
        el("div.sendto__actions", el("button.btn", { type: "button", onclick: close }, t("common.cancel")), confirm)
      )
    );
    button.setAttribute("aria-expanded", "true");
    searchInput.focus();
    void find();
  };

  button.onclick = () => {
    if (panel.firstChild) return close();
    if (unsaved()) return toast(t("send.saveFirst"), "info");
    open();
  };
  return { button, panel, withdraw: () => { close(); button.remove(); } };
}
