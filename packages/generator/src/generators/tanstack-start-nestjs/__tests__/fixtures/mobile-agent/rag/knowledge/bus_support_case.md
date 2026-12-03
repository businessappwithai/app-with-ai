# Support Case

A customer problem, from the moment it arrives to the moment it is resolved, measured against an SLA.

## Finding one
A Support Case is known by **Subject** (`subject`). Search with `search_records` (recordType `bus_support_case`) using that value, then open the match with `get_record` (object `bus_support_case` and the id the search returned).
If more than one record matches, list them by that value and ask which one is meant. Never guess an id.

## The form
Opened in the **Support Case** window, on the **Support Case** tab.

### Case — The number the customer quotes, where the case stands, and what is wrong in their words.
- **Case Number** (`case_number`), Text, unique — The reference the customer quotes when they chase. Unique.
- **Subject** (`subject`), Text, required — The problem in one line, as it reads in the queue.
- **Description** (`description`), Long text — What happened, what they expected, and what they have already tried.

### Customer — Who raised the case and which account it is charged against.
- **Account** (`account_id`), Lookup, required, points at Account — The company reporting the problem. It decides which SLA applies.
- **Contact** (`contact_id`), Lookup, points at Contact — The person who reported it, and who you will reply to.

### Triage — What kind of problem it is, how urgent, how it arrived, and who is working it.
- **Case Type** (`case_type`), Choice, required, one of `question`, `incident`, `defect`, `feature_request`, `billing` — What kind of case this is — a question, an incident, a defect, a request.
- **Priority** (`priority`), Choice, required, one of `low`, `medium`, `high`, `critical` — How urgent it is. The triage rule sets it from type and account tier.
- **Origin** (`origin`), Choice, required, one of `email`, `phone`, `web`, `chat`, `partner_portal` — How the case reached you — email, phone, the web, the partner portal.
- **Owner** (`owner_id`), Lookup, required, points at another record (see Related records) — The agent handling it.
- **Escalated By Id** (`escalated_by_id`), Lookup, points at User — The user who escalated this case, when one did.

### Service level — The response and resolution deadlines the account's SLA sets, and whether either was missed.
- **Sla Policy** (`sla_policy_id`), Lookup, points at Sla Policy — The response and resolution times this case is measured against.
- **Is Sla Breached** (`is_sla_breached`), Yes / No, required — Set when a due time passed unmet. It is what breach reporting counts.
- **First Response Due At** (`first_response_due_at`), Date and time — When the customer must have heard from a person. Calculated from the SLA on arrival.
- **First Response At** (`first_response_at`), Date and time — When they actually did. Empty until someone replies.
- **Resolution Due At** (`resolution_due_at`), Date and time — When the case must be resolved by, under the SLA.
- **Resolved At** (`resolved_at`), Date and time — When it actually was resolved.

### Resolution — What fixed it and how the customer rated the outcome.
- **Resolution Notes** (`resolution_notes`), Long text — What fixed it, in enough detail that the next person with this problem is helped.
- **Satisfaction Score** (`satisfaction_score`), Whole number — What the customer scored the handling, 1 to 5, after it closed.

### Progress — When this support case reached each status, stamped by the application as the record moves; the status itself is shown in the header.
- **Assigned At** (`assigned_at`), Date and time — When this support case moved to assigned. Stamped by the application when the move is made; nobody types it.
- **In Progress At** (`in_progress_at`), Date and time — When this support case moved to in progress. Stamped by the application when the move is made; nobody types it.
- **Waiting On Customer At** (`waiting_on_customer_at`), Date and time — When this support case moved to waiting on customer. Stamped by the application when the move is made; nobody types it.
- **Closed At** (`closed_at`), Date and time — When this support case moved to closed. Stamped by the application when the move is made; nobody types it.

### Other — Fields the model did not place in a section.
- **Status** (`status`), Choice, required, one of `new`, `assigned`, `in_progress`, `waiting_on_customer`, `escalated`, `resolved`, `closed` — Where the case is, from new through to closed.

### Other fields
- **Id** (`id`), Identifier, unique

## Related records
- Belongs to one Sla Policy.
- Belongs to one Account.
- Belongs to one Contact.
- Has many Activity records.
- Belongs to one User.

## Lifecycle — SupportCaseLifecycle
A record starts at `new` and is final at `closed`. It moves only by its buttons: read the ones open to this person with `get_record_actions`, then propose one with `propose_move` — the person confirms it.

| From | Button | To | Who may press |
|---|---|---|---|
| `new` | Assigned (`assign`) | `assigned` | Support Manager |
| `assigned` | In progress (`start_work`) | `in_progress` | Support Agent, Support Manager |
| `in_progress` | Waiting on customer (`request_information`) | `waiting_on_customer` | Support Agent, Support Manager |
| `waiting_on_customer` | In progress (`customer_responded`) | `in_progress` | Support Agent, Support Manager |
| `in_progress` | Escalated (`escalate`) | `escalated` | Support Manager |
| `escalated` | In progress (`de_escalate`) | `in_progress` | Support Manager |
| `in_progress` | Resolved (`resolve`) | `resolved` | Support Agent, Support Manager |
| `resolved` | In progress (`reopen`) | `in_progress` | Support Agent, Support Manager |
| `resolved` | Closed (`close`) | `closed` | Support Agent, Support Manager |
| `closed` | Draft (`reopen`) | `draft` | Support Manager |

## What can refuse a change
- Rule `caseTriage`, on beforeCreate (CREATE).
When a change is refused, report the application's own words; do not retry another way.

## Who may read it
Support Agent, Support Manager, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Find one by name with `search_reports`, then open it with `open_report`.
- Report: Cases past their first-response target
- Report: Open cases by priority
- Report: Cases waiting on a customer for over a week
- Report: Cases approaching their resolution deadline
- Report: SLA breaches by priority
- Report: Median resolution hours by agent
- Report: Satisfaction by case type
- Report: Escalated cases still open
- Report: Open work owned by deactivated users
- Report: Records with no owner
- Report: Support Cases by status
- Report: Support Cases by priority
- …and 24 more; search by name.
