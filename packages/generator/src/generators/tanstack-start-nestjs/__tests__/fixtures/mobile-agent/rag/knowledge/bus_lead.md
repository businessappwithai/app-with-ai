# Lead

An unqualified enquiry that has not been connected to an account yet. A lead is either converted into an account, a contact and an opportunity, or disqualified.

## Finding one
A Lead is known by **First Name** (`first_name`) and **Last Name** (`last_name`). Search with `search_records` (recordType `bus_lead`) using that value, then open the match with `get_record` (object `bus_lead` and the id the search returned).
If more than one record matches, list them by that value and ask which one is meant. Never guess an id.

## The form
Opened in the **Lead** window, on the **Lead** tab.

### Lead — The person who showed interest and how to get back to them.
- **First Name** (`first_name`), Text, required — Given name, as supplied on the enquiry.
- **Last Name** (`last_name`), Text, required — Family name, as supplied on the enquiry.
- **Email** (`email`), Email address, required — The address the enquiry came from, and the one you will reply to.
- **Phone** (`phone`), Telephone — A number to call them back on.
- **Job Title** (`job_title`), Text — Their stated role, which is most of what decides whether this lead is worth working.

### Company — The business behind the lead — what decides whether it is worth a sales rep's time.
- **Company Name** (`company_name`), Text, required — The company they said they were from. It becomes the account name on conversion.
- **Industry** (`industry`), Choice, one of `technology`, `financial_services`, `healthcare`, `manufacturing`, `retail`, `public_sector`, `energy`, `education`, `other` — The sector their company trades in.
- **Employee Count** (`employee_count`), Whole number — Roughly how big their company is. Feeds the score.
- **Annual Revenue** (`annual_revenue`), Amount — Their company's turnover, where you know it. Feeds the score.

### Qualification — Where the lead stands, who is working it, how warm it is, and which campaign produced it.
- **Owner** (`owner_id`), Lookup, required, points at User — The user working this lead.
- **Rating** (`rating`), Choice, one of `hot`, `warm`, `cold` — A quick judgement of quality. The scoring rule sets it; you may override it.
- **Score** (`score`), Whole number — A 0-100 fit score the scoring rule calculates from title, size and source. Do not type into it.
- **Lead Source** (`lead_source`), Choice, required, one of `web`, `inbound_call`, `referral`, `event`, `partner`, `outbound`, `advertisement` — How this lead reached you — a campaign, a referral, the website.
- **Campaign** (`campaign_id`), Lookup, points at Campaign — The campaign that produced this lead, so its cost can be measured against what it generated.

### Outcome — How the lead ended — converted into an account and opportunity, or ruled out and why.
- **Converted At** (`converted_at`), Date and time — When this lead became an account. Set by the conversion process, not by hand.
- **Disqualification Reason** (`disqualification_reason`), Text — Why this lead was dropped. Required when you disqualify one, and it is what makes the report worth reading.

### Progress — When this lead reached each status, stamped by the application as the record moves; the status itself is shown in the header.
- **Working At** (`working_at`), Date and time — When this lead moved to working. Stamped by the application when the move is made; nobody types it.
- **Nurturing At** (`nurturing_at`), Date and time — When this lead moved to nurturing. Stamped by the application when the move is made; nobody types it.
- **Qualified At** (`qualified_at`), Date and time — When this lead moved to qualified. Stamped by the application when the move is made; nobody types it.
- **Disqualified At** (`disqualified_at`), Date and time — When this lead moved to disqualified. Stamped by the application when the move is made; nobody types it.

### Other — Fields the model did not place in a section.
- **Status** (`status`), Choice, required, one of `new`, `working`, `nurturing`, `qualified`, `converted`, `disqualified` — Where this lead has got to, from new through to converted or disqualified.

### Other fields
- **Id** (`id`), Identifier, unique

## Related records
- Has many Campaign Member records.
- Has many Activity records.
- Belongs to one Campaign.
- Belongs to one User.

## Lifecycle — LeadLifecycle
A record starts at `new` and is final at `converted` or `disqualified`. It moves only by its buttons: read the ones open to this person with `get_record_actions`, then propose one with `propose_move` — the person confirms it.

| From | Button | To | Who may press |
|---|---|---|---|
| `new` | Working (`engage`) | `working` | Account Executive, Sales Manager, Sales Rep |
| `working` | Nurturing (`nurture`) | `nurturing` | Account Executive, Sales Manager, Sales Rep |
| `nurturing` | Working (`re_engage`) | `working` | Account Executive, Sales Manager, Sales Rep |
| `working` | Qualified (`qualify`) | `qualified` | Account Executive, Sales Manager, Sales Rep |
| `qualified` | Working (`return_to_working`) | `working` | Account Executive, Sales Manager, Sales Rep |
| `qualified` | Converted (`convert`) | `converted` | Account Executive, Sales Manager |
| `working` | Disqualified (`disqualify`) | `disqualified` | Sales Manager, Sales Rep |
| `nurturing` | Disqualified (`disqualify`) | `disqualified` | Sales Manager, Sales Rep |
| `new` | Disqualified (`reject`) | `disqualified` | Sales Manager, Sales Rep |
| `converted` | Draft (`reopen`) | `draft` | Sales Manager |
| `disqualified` | Draft (`reopen`) | `draft` | Sales Manager |

## What can refuse a change
- Rule `leadScoring`, on beforeCreate (CREATE).
- Rule `leadRouting`, on afterCreate (CREATE).
- Rule `leadQualification`, on beforeUpdate (UPDATE).
When a change is refused, report the application's own words; do not retry another way.

## Who may read it
Account Executive, Marketing Manager, Sales Manager, Sales Ops, Sales Rep, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Find one by name with `search_reports`, then open it with `open_report`.
- Report: New leads nobody has worked
- Report: Lead quality by source
- Report: Records with no owner
- Report: Leads by status
- Report: Leads by industry
- Report: Lead lifecycle
- Report: Campaign Members per lead
- Report: Leads — register
- Report: Lead lifecycle — LeadLifecycle
- Report: Leads — measures
- Report: Activities per lead
- Report: Leads per campaign
- …and 8 more; search by name.
