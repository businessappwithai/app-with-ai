# Quote

A priced, versioned offer to an account for one opportunity. A quote is what gets approved and sent.

## Finding one
A Quote is known by **Name** (`name`). Search with `search_records` (recordType `bus_quote`) using that value, then open the match with `get_record` (object `bus_quote` and the id the search returned).
If more than one record matches, list them by that value and ask which one is meant. Never guess an id.

## The form
Opened in the **Quote** window, on the **Quote** tab.

### Quote — Which quote this is, the deal and account it prices, where it stands, and how long it is valid.
- **Quote Number** (`quote_number`), Text, unique — The reference the customer will quote back at you. Unique.
- **Version Number** (`version_number`), Whole number, required — Which revision this is. A new version is raised rather than an old one edited.
- **Name** (`name`), Text, required — A short title for this quote, so several versions can be told apart.
- **Opportunity** (`opportunity_id`), Lookup, required, points at Opportunity — The deal this quote prices.
- **Account** (`account_id`), Lookup, required, points at Account — The company the quote is addressed to.
- **Owner** (`owner_id`), Lookup, required, points at another record (see Related records) — The user who raised this quote.
- **Valid Until** (`valid_until`), Date — The day this offer expires.

### Totals — What the customer is asked to pay — the lines' subtotal, the discount, tax, and the grand total.
- **Subtotal** (`subtotal`), Amount, required — The line items added up, before discount and tax.
- **Discount Percent** (`discount_percent`), Amount — A discount across the whole quote. Past the approval threshold it needs a manager.
- **Discount Amount** (`discount_amount`), Amount — The discount in money, where it was agreed as an amount rather than a percentage.
- **Tax Amount** (`tax_amount`), Amount — Tax on the discounted subtotal.
- **Grand Total** (`grand_total`), Amount, required — What the customer will actually pay. Calculated — do not type into it.

### Approval — Who signed off a discount beyond a rep's authority, when, and on what grounds.
- **Approved By Id** (`approved_by_id`), Lookup, points at User — The manager who approved this quote's discount. Empty until one does.
- **Approved At** (`approved_at`), Date and time — When approval was given.
- **Approval Notes** (`approval_notes`), Long text — What the approver said — the conditions, or why they refused.

### Progress — When this quote reached each status, stamped by the application as the record moves; the status itself is shown in the header.
- **Rejected At** (`rejected_at`), Date and time — When this quote moved to rejected. Stamped by the application when the move is made; nobody types it.
- **Draft At** (`draft_at`), Date and time — When this quote moved to draft. Stamped by the application when the move is made; nobody types it.
- **Presented At** (`presented_at`), Date and time — When this quote moved to presented. Stamped by the application when the move is made; nobody types it.
- **Expired At** (`expired_at`), Date and time — When this quote moved to expired. Stamped by the application when the move is made; nobody types it.
- **Accepted At** (`accepted_at`), Date and time — When this quote moved to accepted. Stamped by the application when the move is made; nobody types it.

### Other — Fields the model did not place in a section.
- **Status** (`status`), Choice, required, one of `draft`, `in_review`, `approved`, `rejected`, `presented`, `accepted`, `expired` — Where this quote is — draft, waiting for approval, sent, accepted, rejected.

### Other fields
- **Id** (`id`), Identifier, unique

## Related records
- Belongs to one Account.
- Belongs to one Opportunity.
- Has many Quote Line Item records.
- Has many Contract records.
- Belongs to one User.

## Lifecycle — QuoteApproval
A record starts at `draft` and is final at `accepted` or `expired`. It moves only by its buttons: read the ones open to this person with `get_record_actions`, then propose one with `propose_move` — the person confirms it.

| From | Button | To | Who may press |
|---|---|---|---|
| `draft` | In review (`submit_for_approval`) | `in_review` | Account Executive, Sales Rep |
| `in_review` | Approved (`approve`) | `approved` | Sales Manager |
| `in_review` | Rejected (`reject`) | `rejected` | Sales Manager |
| `rejected` | Draft (`revise`) | `draft` | Account Executive, Sales Rep |
| `approved` | Presented (`present`) | `presented` | Account Executive, Sales Rep |
| `approved` | Expired (`lapse`) | `expired` | Sales Ops |
| `presented` | Accepted (`accept`) | `accepted` | Account Executive, Sales Rep |
| `presented` | Draft (`renegotiate`) | `draft` | Account Executive, Sales Rep |
| `presented` | Expired (`lapse`) | `expired` | Sales Ops |
| `accepted` | Draft (`reopen`) | `draft` | Sales Manager |
| `expired` | Draft (`reopen`) | `draft` | Sales Manager |

## What can refuse a change
- Rule `quoteDiscountApproval`, on beforeUpdate (UPDATE).
When a change is refused, report the application's own words; do not retry another way.

## Who may read it
Account Executive, Sales Manager, Sales Ops, Sales Rep, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Find one by name with `search_reports`, then open it with `open_report`.
- Report: Quotes presented and not answered
- Report: Quotes waiting on an approver
- Report: Discount exposure by tier
- Report: Quotes by status
- Report: Quote lifecycle
- Report: Total subtotal by status
- Report: Quotes — register
- Report: Quote lifecycle — QuoteApproval
- Report: Quotes — measures
- Report: Quotes per account
- Report: Quotes per opportunity
- Report: Quote Line Items per quote
- …and 10 more; search by name.
