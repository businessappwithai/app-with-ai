# Generated applications load their labels from i18n resource files

Status: **all five phases are implemented; only English is shipped.** "What is there now" describes the application before the change.

## What was built, where it differs from the plan

- **Names only.** The files hold what things are called: windows, tabs, fields, section headings, list values,
  categories, statuses and the Reopen button, plus `plural`. Help and description text stays in the dictionary.
- **Addresses do not change.** A URL is made from the table's name, never from a label.
- **The save and the file are not one transaction.** Before a change to the dictionary, the application checks that
  the file can be written, and answers 503 `I18N_FILE_UNWRITABLE` with nothing changed if it cannot. The file is
  written after the change and before the answer. If that write still fails, it is logged and tried again on the next read.
- **A rename is remembered in the database** (`sys_i18n_label`), not worked out from the baseline file, so it
  survives a restart in a container that has lost its files.
- **One direction only.** The dictionary is the source of the default language's file. A name typed into that file by
  hand shows until the application next writes it, at a start or a change of the dictionary, and is then replaced.
- **A status has one key**, `state.<table>.<state>`, for its badge and for the button that leads to it.
  `action.<table>.reopen` is the only `action` key.
- **The language** is the `app_language` cookie, which the picker in the header and on the sign-in page sets, else
  the browser's. The picker shows once there is more than one language. Dates and numbers are formatted as before.
- **Fixed text is two files** (phase 4): `ui.json` for the screens and `api.json` for the API's messages and MCP
  titles. `ui.json` is served without a session, because the sign-in page needs it.
- **Admin → Translations** writes `i18n/<language>/`, and `source.json` there remembers the English each text was
  translated from, so one whose default has changed since is marked. A language that has translations cannot be removed.
- **Only English ships.** Regenerating leaves every other language's files as they are.

- **The browser application** (phase 5) keeps its default labels and every translation in two tables, `sys_language` and
  `sys_i18n`; `model.json` carries the model's labels and the key of each dictionary row. The English words of its
  screens and API are modules (`ui/words.en.js`, `server/words.en.js`), because no one edits them there. The language is
  chosen per browser and sent with each request. Its reporting preview and its loading screen stay in English.

Still English in another language: help and description text, a rule's message written in the model, document
report designs, the rule and workflow editors, MCP tool descriptions (they are for the model), and what background work writes. The
reason stored on a record (`doc_status_message`) is in the language of whoever pressed the button. A page shows its
English for a moment before another language's words arrive.

Known limits: a rename does not reach a new, empty database, because EML has no `%%field … label:`; a document
report design keeps the words it was designed with; the seed still removes a row an administrator created at run time;
the default file's status words are the one thing the dictionary has no place for, so only the file holds them.

## The change

| | Today | After |
|---|---|---|
| Where a label on screen comes from | `sys_window` / `sys_tab` / `sys_field` `.name`, through the metadata API | `i18n/<locale>/dictionary.json`, by key |
| What the dictionary's name is | The label | The **source** the default-language file is written from |
| Creating or renaming a window, tab or field | Updates the row | Updates the row **and** the default-language file, in one step |
| Another language | Not possible | Another folder of the same files |

## What is there now

1. **The i18n already in the templates does not work.** `messages/en.json` and `de.json` are copied into
   every application and imported by nothing. `lib/translations.tsx` holds its own inline list of about 30
   English strings. The JSON files carry field labels of an old hospital model (`patient_identification_uhid`)
   whatever the model is.
2. **Its keys are built from the label.** `getFieldLabel(table, tab_name, field.name)` makes the key out of the
   display name, so renaming a field changes its key and loses its translation. It never finds a key and always
   falls back to the dictionary name.
3. **A renamed label does not survive a restart.** `start.sh` runs the seeds every time, and
   `sys-dictionary.ts.hbs` truncates `sys_window`, `sys_tab`, `sys_field`, `sys_column` and `sys_table` and inserts
   the model's names again. Only the phone switch is read first and put back. The ids are new each time too, so
   an id cannot be a key.
4. **EML cannot state a field's label.** `%%entity … label:` and `%%enum E: value=Label` exist; there is no
   `%%field … label:`, so the model sync cannot keep a renamed field either.
5. **English is built into the code.** `pluralLabel()` adds "s"; five places remove the last letter to get a
   singular; labels are lower-cased inside sentences. By a rough search there are about 430 literal strings in
   the screens and about 90 toasts.
6. **The Docker images copy `model/` but not `definition/`**, and no volume holds either. A file written in a
   container is lost when the container is replaced.

## Design

### Files

```
i18n/
  en/dictionary.json   default language: written by the generator, then kept by the application
  en/ui.json           fixed screen text (Save, Cancel, "{entity} created"), from the templates
  de/dictionary.json   a translation: only people write it
  de/ui.json
model/i18n/en/dictionary.json   as generated, never edited (the baseline, as model/model.eml.mmd is)
```

### Keys: from the table and column, never from the label or an id

| Key | Entries |
|---|---|
| `window.<window>` | `name`, `plural` |
| `tab.<window>.<tab>` | `name`, `plural` |
| `field.<window>.<tab>.<column>` | `name` |
| `group.<window>.<tab>.<group>` | `name` (the `%%section` headings) |
| `category.<category>`, `enum.<enum>.<value>` | `name` |
| `state.<table>.<state>`, `action.<table>.reopen` | `name` (status badges and buttons) |

```json
{ "field.order.order_line.quantity": { "name": "Quantity" } }
```

An entity's window and tab use its table name without `bus_`. Windows, tabs, groups and categories have no
natural key, so migration `030_i18n_keys` adds an `i18n_key` column, set at creation and never changed by a rename.

### Finding a label

Chosen language, then default language, then the **key itself** and one logged warning. It never falls back to
the dictionary name: that would hide a missing entry, which is how finding 2 went unnoticed.

### Writing the default file

- One backend service, `I18nCatalogService`, derives the whole file from the dictionary. It runs at start and
  inside every create, update and delete of a table, column, window, tab, field, group, category, enum value or
  status flow.
- The database change commits only if the file was written. The existing model sync is best-effort because
  nothing on screen reads its file; here the screen does, so a failed write must fail the save.
- One write at a time, to a temporary file and then renamed, as `ModelSyncService` does.
- Only the default language is written. Other languages are never edited or deleted by the application.

### Restarting and regenerating

- **Restart:** the seed compares the live default file with the baseline. Where they differ, an administrator
  renamed something, and the seed inserts that name. This fixes finding 3 for labels.
- **Regenerate:** the same three-way rule. The administrator's word stays; otherwise the model's new word is
  taken. Translations are kept, and entries whose field has gone are left in place.

### Serving

- `GET /api/i18n/:locale/dictionary` needs a session and returns only the windows the caller's roles admit, as
  the dictionary routes do; the key names describe the schema.
- `ui.json` is bundled in the front end, because the sign-in page needs it before there is a session.
- Language: the person's choice in a cookie, else the browser's, else the default. It sets `<html lang>` and is
  what dates and numbers are formatted with.

## Template changes, in order

Each phase ends with a generated application, checked in a browser.

### Phase 1: the generator writes the files
- New `packages/generator/src/i18n/`: key rules and `buildDictionaryCatalogue(DictionaryContext)`, using the
  derivation the seed and the manual already share, so there is no second reading of the model.
- `generate-application.ts` writes `i18n/` and `model/i18n/`, with the three-way merge.
- New migration template `030_i18n_keys.ts.hbs`, added to the migration list in `nestjs-backend.generator.ts`.
- `sys-dictionary.ts.hbs` sets `i18n_key` and keeps renamed labels.
- `i18n/` is added to both Dockerfiles, a compose volume, and the `kept` list in `compile.ts` for the zips.

### Phase 2: the backend keeps and serves them
- New `backend/src/modules/i18n/` (service, controller, module).
- `sys.service.ts.hbs`, `sys-category.service.ts.hbs` and `workflow-definitions.service.ts` call it on each write.
- Log events are declared in `log-spec.json`.

### Phase 3: dictionary labels load from the files
- Rewrite `lib/translations.tsx` (variables, plurals through `Intl.PluralRules`; no new dependency) and
  `lib/i18n-fields.ts`. Delete `messages/en.json` and `de.json`.
- Change every reader of a dictionary name: `dynamic-form`, `dynamic-table`, `master-detail-tabs`, `sidebar`,
  `dashboard`, the `ad-*` and `entity-window-shell` screens, `record-actions`, `lifecycle-badge`,
  `window-help-button`, `use-dictionary-windows`, `use-bus-entity-level`, and the CSV and print output.
- `plural` replaces `pluralLabel()` and the five last-letter cuts.
- The admin **Window, Tab and Field** screens still edit the dictionary's own name, since that is the source.

**After phase 3 the request is met for the main application, in the default language.**

### Phase 4: fixed screen text, and a second language
- Move the literal strings and toasts to `ui.json`, screen by screen.
- Language picker in the header, and **Admin → Translations**: each entry beside its default text, with missing
  ones, and ones whose default text changed since, marked.
- The API's validation messages and MCP titles answer in the caller's language.

### Phase 5: the browser (WASM) application
- The same catalogue goes into `model.json`; `ui/views/*.js` read it; the live copy is a table, because a tab has
  no files.

### Added after phase 5: translating in a spreadsheet

Admin → Translations, in both stacks, downloads the listed texts as Excel (.xlsx) or CSV with an empty column beside
each default text, and takes the filled-in sheet back. A sheet with only two columns, the default text and its
translation, works too. What it would change is shown before anything is saved, and rows that cannot be used are named.

## Tests

| Test | Holds |
|---|---|
| `src/i18n/__tests__/catalogue` | Every window, tab, field, group and enum value of every example model has an entry; keys are unique; a rename keeps the key |
| `src/i18n/__tests__/merge` | An administrator's word, the model's new word and a translation each survive a regeneration |
| `templates/__tests__/labels-from-catalogue` | No screen component renders a dictionary `.name` (an allow-list for the admin editors) |
| Generated suite `33-i18n` | Rename through the API → the file and the served catalogue change; create and delete a field → its entry appears and goes; a failed write leaves the database unchanged; run twice on one database |
| Browser spec | Change a value **only in the file** → the screen changes. This proves the label is not read from the dictionary |
| By hand | Rename a field, `./stop.sh`, `./start.sh`: the name is still there. Repeat under docker compose |

Also: `build:wasm-runtime`, `build:wasm-browser`, `build:fullstack-browser` and `build:stack-templates` are rebuilt
and checked, the overlay footprint in CI is confirmed, and `CLAUDE.md` and the generated README are updated.

## Risks

- **Several backend copies.** The file has to be on storage they share; each re-reads it when it changes.
- **Rows added at run time.** The seed also removes a window, tab or field an administrator *created*, on the next
  start. That happens today and this plan does not fix it: such a row and its default entry both go. Its
  translations stay.
- **Existing applications** get their files the first time they are regenerated. Names renamed before then are
  taken from the database only if the new backend starts before the seed runs, so the first run reads the
  dictionary before truncating it.

## Not included

The reporting platform, the chat assistant, the phone app and the rule and workflow editors (shared with the
modelling tool) keep their own text.

## Decisions (all three recommendations accepted)

1. **Scope of text.** Recommended: dictionary labels first (phases 1–3), then fixed text (phase 4).
2. **Languages.** Recommended: ship English only, with German removed until someone translates it; today's
   `de.json` is unused.
3. **Browser (WASM) application.** Recommended: include it, last. "All generated applications" covers it, but this
   repository leaves WASM out unless it is named.
