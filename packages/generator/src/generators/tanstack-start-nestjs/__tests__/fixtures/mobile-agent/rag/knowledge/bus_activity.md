# Activity

A call, a meeting, an email or a task, attached to whatever it was about. The history of a relationship is its activities.

## Finding one
A Activity is known by **Subject** (`subject`). Search with `search_records` (recordType `bus_activity`) using that value, then open the match with `get_record` (object `bus_activity` and the id the search returned).
If more than one record matches, list them by that value and ask which one is meant. Never guess an id.

## The form
Opened in the **Activity** window, on the **Activity** tab.

### Activity — What was done or has to be done, how urgent it is, and whose it is.
- **Activity Type** (`activity_type`), Choice, required, one of `call`, `email`, `meeting`, `task`, `note`, `demo` — What happened — a call, a meeting, an email, a task.
- **Subject** (`subject`), Text, required — The activity in one line, as it reads on a timeline.
- **Status** (`status`), Choice, required, one of `planned`, `in_progress`, `completed`, `cancelled` — Whether this is still to do, in hand, or done.
- **Priority** (`priority`), Choice, required, one of `low`, `medium`, `high`, `urgent` — How urgent it is, for the person whose list it is on.
- **Owner** (`owner_id`), Lookup, required, points at User — The user who did it, or has to.
- **Description** (`description`), Long text — What was said, agreed or found out.

### Timing — When it is due, when it was done, and how long it took.
- **Due At** (`due_at`), Date and time — When it has to happen by.
- **Completed At** (`completed_at`), Date and time — When it actually did.
- **Duration Minutes** (`duration_minutes`), Whole number — How long it took, for calls and meetings.

### Related to — The records this activity is about; it appears on the timeline of each one set here.
- **Account** (`account_id`), Lookup, points at Account — The company this activity was about.
- **Contact** (`contact_id`), Lookup, points at Contact — The person it involved.
- **Lead** (`lead_id`), Lookup, points at Lead — The lead it was about, before there is an account.
- **Opportunity** (`opportunity_id`), Lookup, points at Opportunity — The deal it moved forward.
- **Support Case** (`support_case_id`), Lookup, points at Support Case — The case it was part of handling.
- **Contract** (`contract_id`), Lookup, points at Contract — The agreement it concerned.

### Other fields
- **Id** (`id`), Identifier, unique

## Related records
- Belongs to one Account.
- Belongs to one Contact.
- Belongs to one Lead.
- Belongs to one Opportunity.
- Belongs to one Contract.
- Belongs to one Support Case.
- Belongs to one User.

## Who may read it
Account Executive, Marketing Manager, Sales Manager, Sales Ops, Sales Rep, Support Agent, Support Manager, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Find one by name with `search_reports`, then open it with `open_report`.
- Report: Overdue calls, tasks and meetings
- Report: Activities by status
- Report: Activities by priority
- Report: Activities by activity type
- Report: Activities created per month
- Report: How recently activities were changed
- Report: Activities by due at
- Report: Activities by completed at
- Report: Total duration minutes by status
- Report: Average duration minutes per month
- Report: The ten largest activities by duration minutes
- Report: Activities per account
- …and 29 more; search by name.
