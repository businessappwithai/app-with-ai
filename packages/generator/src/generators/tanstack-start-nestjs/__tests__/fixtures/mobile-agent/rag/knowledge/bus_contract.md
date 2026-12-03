# Contract

The signed commitment that follows an accepted quote — a term, an annual value and a renewal date.

## Finding one
A Contract is known by **Contract Number** (`contract_number`). Search with `search_records` (recordType `bus_contract`) using that value, then open the match with `get_record` (object `bus_contract` and the id the search returned).
If more than one record matches, list them by that value and ask which one is meant. Never guess an id.

## The form
Opened in the **Contract** window, on the **Contract** tab.

### Contract — The agreement, the account it binds, the quote it came from, and who manages it.
- **Contract Number** (`contract_number`), Text, unique — The reference this agreement is known by. Unique.
- **Account** (`account_id`), Lookup, required, points at Account — The company that signed.
- **Quote** (`quote_id`), Lookup, points at Quote — The accepted quote this contract was written from.
- **Owner** (`owner_id`), Lookup, required, points at another record (see Related records) — The user accountable for this agreement and its renewal.

### Term — When the contract runs and what it is worth a year — what revenue recognition reads.
- **Start Date** (`start_date`), Date — The day the term begins.
- **End Date** (`end_date`), Date — The day the term ends, and so the day the renewal conversation is already late.
- **Term Months** (`term_months`), Whole number, required — How long the term runs, in months.
- **Annual Value** (`annual_value`), Amount, required — What this agreement is worth per year. The renewal book is the sum of these.

### Renewal — Whether the contract renews itself and how much notice either side must give to stop it.
- **Auto Renew** (`auto_renew`), Yes / No, required — Set when the term rolls over unless someone cancels it.
- **Renewal Notice Days** (`renewal_notice_days`), Whole number — How many days' notice either side must give. It decides when the renewal work has to start.

### Signature — Who signed for the customer and when; the contract is not in force until both are set.
- **Signed By Id** (`signed_by_id`), Lookup, points at User — The user who countersigned on your side.
- **Signed At** (`signed_at`), Date and time — When it was signed.

### Progress — When this contract reached each status, stamped by the application as the record moves; the status itself is shown in the header.
- **In Approval At** (`in_approval_at`), Date and time — When this contract moved to in approval. Stamped by the application when the move is made; nobody types it.
- **Draft At** (`draft_at`), Date and time — When this contract moved to draft. Stamped by the application when the move is made; nobody types it.
- **Active At** (`active_at`), Date and time — When this contract moved to active. Stamped by the application when the move is made; nobody types it.
- **Terminated At** (`terminated_at`), Date and time — When this contract moved to terminated. Stamped by the application when the move is made; nobody types it.
- **Renewed At** (`renewed_at`), Date and time — When this contract moved to renewed. Stamped by the application when the move is made; nobody types it.
- **Expired At** (`expired_at`), Date and time — When this contract moved to expired. Stamped by the application when the move is made; nobody types it.

### Other — Fields the model did not place in a section.
- **Status** (`status`), Choice, required, one of `draft`, `in_approval`, `active`, `expiring`, `renewed`, `expired`, `terminated` — Where the agreement is — drafted, out for signature, active, expired.

### Other fields
- **Id** (`id`), Identifier, unique

## Related records
- Belongs to one Account.
- Belongs to one Quote.
- Has many Activity records.
- Belongs to one User.

## Lifecycle — ContractLifecycle
A record starts at `draft` and is final at `expired` or `terminated`. It moves only by its buttons: read the ones open to this person with `get_record_actions`, then propose one with `propose_move` — the person confirms it.

| From | Button | To | Who may press |
|---|---|---|---|
| `draft` | In approval (`submit_for_signature`) | `in_approval` | Sales Manager, Sales Ops |
| `in_approval` | Draft (`return_for_edit`) | `draft` | Sales Manager, Sales Ops |
| `in_approval` | Active (`counter_signed`) | `active` | Sales Manager, Sales Ops |
| `active` | Expiring (`enter_renewal_window`) | `expiring` | Sales Ops |
| `active` | Terminated (`terminate`) | `terminated` | Sales Manager |
| `expiring` | Renewed (`renew`) | `renewed` | Sales Ops |
| `expiring` | Expired (`lapse`) | `expired` | Sales Ops |
| `expiring` | Terminated (`terminate`) | `terminated` | Sales Manager |
| `renewed` | Active (`activate_renewal`) | `active` | Sales Ops |
| `expired` | Draft (`reopen`) | `draft` | Sales Manager |
| `terminated` | Draft (`reopen`) | `draft` | Sales Manager |

## What can refuse a change
- Rule `renewalRisk`, on beforeUpdate (UPDATE).
When a change is refused, report the application's own words; do not retry another way.

## Who may read it
Account Executive, Sales Manager, Sales Ops, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Find one by name with `search_reports`, then open it with `open_report`.
- Report: Renewals due next quarter
- Report: Contracts expiring in 90 days
- Report: Contracts by status
- Report: Contract lifecycle
- Report: Total term months by status
- Report: Contracts — register
- Report: Contract lifecycle — ContractLifecycle
- Report: Contracts — measures
- Report: Contracts per account
- Report: Contracts per quote
- Report: Activities per contract
- Chart (bar): Contracts by status
- …and 6 more; search by name.
