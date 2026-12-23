# QA of every published model's downloaded zip — 2026-12-23

**Result: 14 of 14 models pass.** Final runs: 389 browser checks and 162,485 API tests, 0 failures.

## What was run, for each model

1. The project zip, made by the generator bundle the website serves (`appwithai-fullstack.js`).
   The page's own Generate and Download buttons are driven by the website's browser tests (370 passed).
2. `bun compile.ts --zip`: one executable holding the application, reporting, chat and phone servers.
3. That release unpacked elsewhere and started with `./start.sh`, with neither Bun nor Node on the path.
4. gstack `/qa` in Chromium over all four applications: lists, records, admin screens, reports, charts,
   dashboards, chat and phone, console errors included; create, read, edit and delete on four entities.
5. The project's own API suites, against the same running release.
6. `./stop.sh`, and a check that nothing still answers.

Everything ran on Bun 1.5.0, on Linux x64, with PostgreSQL 18. The two result columns are kept apart on purpose.

| Model | Release zip | Start | Browser checks | API tests | Final run includes 015, 016 |
|---|---|---|---|---|---|
| airport-management-system | 166 MB | 26 s | 28 / 28 | 3,825 | yes |
| car-wash-management-system | 167 MB | 24 s | 27 / 27 | 6,340 | yes |
| construction-enterprise-management | 170 MB | 56 s | 28 / 28 | 43,670 | yes |
| crm | 166 MB | 24 s | 28 / 28 | 2,508 | yes |
| dance-studio | 166 MB | 20 s | 28 / 28 | 1,363 | yes |
| drug-discovery | 166 MB | 23 s | 28 / 28 | 2,718 | yes |
| education-management-system | 167 MB | 24 s | 28 / 28 | 4,010 | no |
| enterprise-sales-crm | 168 MB | 31 s | 28 / 28 | 16,418 | yes |
| enterprise-service-management-system | 167 MB | 35 s | 28 / 28 | 10,489 | no |
| hospital-management-system | 168 MB | 41 s | 27 / 27 | 14,194 | yes |
| investment-planning-wealth-management-system | 168 MB | 33 s | 28 / 28 | 13,137 | no |
| manufacturing-cloud-management | 167 MB | 32 s | 28 / 28 | 10,066 | no |
| shipping-management-system | 167 MB | 31 s | 28 / 28 | 7,949 | no |
| unified-education-management-system | 169 MB | 34 s | 27 / 27 | 25,798 | yes |

27 checks, not 28: hospital and unified education declare what is on the phone, so no switch is pressed;
the car wash record opened on the phone was Final, so it has no Edit button.

The five marked "no" passed before issues 015 and 016 were fixed and were not run again after them. Neither
problem showed in their runs.

## Found and fixed, each at its source

| Issue | What a person saw | Fixed in |
|---|---|---|
| 001 | A relabelled entity's link opened an empty page | front-end template |
| 002, 004, 007 | SQL editor never loaded under `/report`; 405 and web-font errors on every page | reporting platform |
| 003 | Servers sent usage reports out | images and launchers |
| 008 | A list flashed ids before the names arrived | front-end template |
| 009 | Filtering or sorting by an unknown column answered 500 | backend template (400 now) |
| 010 | The plural of a name in capitals changed case | generator |
| 011 | Spaces in a package name and release zip name | generator |
| 012 | 25 icon names drew an emoji | front-end template |
| 013 | A section's help icon sat on a line of its own | front-end template |
| 014 | The phone offered no lists when the record types switched on were not in the first twelve | generator, phone app |
| 015 | A record named only by references showed its uuid | backend and front-end templates |
| 016 | A text key or `national_id` was sample-filled with a uuid | seed template |

## Seen and left alone

- **005:** the reporting console can log a 503 from `/v1/shape` while the server warms up.
- **006:** the chat page logs a 401 for organizations before anyone signs in.
- The reporting log says "Knowledge graph init failed (non-fatal)" where the PostgreSQL `age` extension is absent.
- Cosmetic: "Sla Policy" casing; a `<state>_at` date can be typed by hand on the form.

## Not covered

- The Docker route was not run for these models; the releases ran directly.
- The language model behind the chat was a stand-in for the local one. Manufacturing's first chat run failed
  because that stand-in stopped; the repeat passed.
- Executables were built and run on Linux x64 only. An executable runs on the kind of machine that built it.

## Screenshots

![Application dashboard](screenshots/published-zips-2026-12-23/app-dashboard.png)
![A record, with each section's help beside its heading](screenshots/published-zips-2026-12-23/app-record.png)
![Reporting dashboard](screenshots/published-zips-2026-12-23/reporting-dashboard.png)
![A record opened in the chat](screenshots/published-zips-2026-12-23/chat-record.png)
![Phone home after issue 014](screenshots/published-zips-2026-12-23/phone-after-issue-014.png)
![Phone list as cards](screenshots/published-zips-2026-12-23/phone-list.png)
