# The phone app in every generated application — hospital management system

22 December 2026. Generated from `common/language/examples/hospital-management-system.eml.mmd` (88 entities and
30 roles in `%%rbac`) with **no mobile flag**, on PostgreSQL 16 with 25 records per entity, and driven in
Chromium at 390 × 844 through the phone app `./start.sh` serves on :4090.

**Result: it works, on the hospital and on a second model (CRM).** Nothing below was stubbed: every record came
from the running application, and every write was read back from PostgreSQL.

## What was driven on the phone

| As | What | Result |
|---|---|---|
| Administrator | Add an encounter, then an admission whose encounter is found by number in the reference picker | Both rows in PostgreSQL; the admission starts at Requested |
| Administrator | Add a second admission with the same number | Refused, in the application's words, in the form |
| Administrator | Edit a patient's contact number | Saved; confirmed in PostgreSQL |
| Doctor | Press **Authorized** after the record's version moved on (raised in PostgreSQL, as another person's save does) | Refused: "This record has changed since you opened it"; pressed after reopening, it moved |
| Bed manager | **Admitted**, then **Discharge pending** | Moved. Offered neither Cancelled nor Discharged |
| Doctor | **Discharged** | Moved. The final record offers no Edit and no button |
| Nurse | Open an admission | May edit it; offered no move |
| Accountant | Admissions, patients | "No record type called … that you can see"; never suggested |
| Accountant | Run an admissions report by its id | Refused; their own accounts report opens |
| Administrator, doctor | Find and open reports, charts and dashboards | Opened with live rows from the reporting platform |
| Doctor | Go offline with an edit form open | Saving is off and says why; the last list answers and is marked as old; a list never read says so |
| Doctor | Sign out | No session cookie, no database and no local storage left in the browser |
| CRM administrator | List, open, press **Needs analysis** on an opportunity | Moved; logged in `sys_record_transitions` |

The lifecycle log for the admission reads
`REQUESTED > AUTHORIZED > ADMITTED > DISCHARGE_PENDING > DISCHARGED`.

![How-to](screenshots/mobile-hospital-2026-12-22/02-how-to.png)
![New admission](screenshots/mobile-hospital-2026-12-22/06-new-admission.png)
![Refused duplicate](screenshots/mobile-hospital-2026-12-22/08-duplicate.png)
![Confirm a move](screenshots/mobile-hospital-2026-12-22/09-confirm.png)
![Stale record](screenshots/mobile-hospital-2026-12-22/10-stale.png)
![Offline](screenshots/mobile-hospital-2026-12-22/14-offline.png)
![A report](screenshots/mobile-hospital-2026-12-22/17-report.png)

## Suites

| Check | Result |
|---|---|
| Generated end-to-end suite, hospital, first run | 208 files. Two reporting suites failed on my harness's address (`127.0.0.1`, where the platform trusts `localhost`); run again with the right one, both passed |
| The same, second run on the same database | 208 files, 15,349 passed, 0 failed, 0 skipped |
| This repository's unit tests | 1,915 passed, 12 skipped |
| `type-check`, `type-check:language`, `lint`, `format:check`, six bundle comparisons | Pass |
| `mobile/`, `pnpm qa` | 12 of 13 gates in the sweep. *Android behavior* could not download two Robolectric framework jars (Maven Central answered 429); with them cached it passed, 39 of 39 |
| Browser (WASM) overlay footprint | Exactly the ten permitted files |
| `./start.sh`, `./stop.sh` (CRM) | API, web and phone up in 20 s on a prebuilt cache; all stopped, nothing else touched |
| The phone's two Docker images | Built from the generated project and read live admissions as a doctor |
| Regenerating over the project | `.env` and `backend/.env` unchanged |

## Found and fixed while testing

- Asking for charts or dashboards returned every kind mixed together, or nothing. The kind named is now the kind listed.
- A reference to a record type the person cannot see showed an internal path. It now says the role cannot see those records.
- A refusal could sit below the form's visible part. It is now pinned with the buttons.
- A required choice nobody had made showed its first option as if chosen.
- "How do I discharge an admission?" returned cut-off lines; it now gives the buttons and who may press them.
- Refusals named API paths and status codes. They are now in plain words, and said once.

## Worth knowing

- **A doctor can add an admission only if the model lets them see facilities and departments.** This model gives
  the `doctor` role no read on `FACILITY` or `DEPARTMENT`, both required on an encounter, so the form cannot be completed.
  The web application has the same limit. It is a modelling decision, not changed here.
- The reporting platform lists every report's **name** to every role, and refuses to *run* those the role may not read.

## Not covered

- **The web front end's development server** needs about 14 GB. For `./start.sh` the CRM copy served its production
  build instead; the script itself was unchanged.
- **The whole compose stack.** Docker Hub was rate-limiting this address, so only the phone's images were built, from a mirror of the same base images.
- **An Android APK, and a physical phone.** Neither is possible here.
