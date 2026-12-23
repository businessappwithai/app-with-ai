/**
 * `/i18n` — what the screens say, in each language.
 *
 * `GET /:locale/ui` is the one route here with no session: the sign-in page is
 * written with it. `GET /:locale/dictionary` is every label the caller's own
 * screens show. The rest is the Translations screen, for an administrator.
 */

import { Router } from "../lib/router.js";
import { json, noContent, readJson } from "../lib/http.js";
import { readableTables, requireAdmin, requireUser } from "../lib/guards.js";
import { inLanguage } from "../lib/say.js";
import {
  addLanguage,
  clearTranslations,
  labelsFor,
  removeLanguage,
  screenWords,
  speakerFor,
  translate,
  translateAll,
  translations,
} from "../lib/catalogue.js";

export function i18nRoutes(model) {
  const router = new Router();

  router.get("/:locale/ui", async (_request, { db, params }) => json(await screenWords(db, params.locale)));

  router.get("/:locale/dictionary", async (_request, { db, params, user }) => {
    requireUser(user);
    return json(await labelsFor(db, model, params.locale, readableTables(user, model), user.isAdmin));
  });

  router.get("/:locale/translations", async (_request, { db, params, user }) => {
    requireAdmin(user);
    return json(await translations(db, params.locale));
  });

  router.put("/:locale/translations", async (request, { db, params, user }) => {
    requireAdmin(user);
    return json(await translate(db, params.locale, await readJson(request)));
  });

  // Many at once, as a sheet holds them. What it refuses is inside a good answer, so it is said here.
  router.post("/:locale/translations", async (request, { db, params, user }) => {
    requireAdmin(user);
    const answer = await translateAll(db, params.locale, await readJson(request));
    const speaker = await speakerFor(db, request.headers.get("accept-language"));
    return json(speaker ? inLanguage(answer, speaker) : answer);
  });

  router.post("/", async (request, { db, user }) => {
    requireAdmin(user);
    return json(await addLanguage(db, (await readJson(request)).locale), { status: 201 });
  });

  router.delete("/:locale/translations", async (_request, { db, params, user }) => {
    requireAdmin(user);
    return json(await clearTranslations(db, params.locale));
  });

  router.delete("/:locale", async (_request, { db, params, user }) => {
    requireAdmin(user);
    await removeLanguage(db, params.locale);
    return noContent();
  });

  return router;
}
