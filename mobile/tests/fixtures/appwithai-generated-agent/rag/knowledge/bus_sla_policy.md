# Sla Policy

How quickly cases must be answered and resolved for a given tier of customer.

## Finding one
A Sla Policy is known by **Name** (`name`). Search with `search_records` (recordType `bus_sla_policy`) using that value, then open the match with `get_record` (object `bus_sla_policy` and the id the search returned).
If more than one record matches, list them by that value and ask which one is meant. Never guess an id.

## The form
Opened in the **Sla Policy** window, on the **Sla Policy** tab.

### Policy — The support promise, the account tier it is sold to, and whether it is still offered.
- **Name** (`name`), Text, required — What this policy is called when an account or a case is assigned to it.
- **Tier** (`tier`), Choice, required, one of `standard`, `premium`, `enterprise`, `platinum` — The customer tier this policy is written for.
- **Is Active** (`is_active`), Yes / No, required — Clear this to retire a policy without disturbing the cases already measured against it.

### Targets — How fast a case must be answered and resolved, and whether the clock stops outside office hours.
- **First Response Minutes** (`first_response_minutes`), Whole number, required — How long a customer may wait to hear from a person, in minutes.
- **Resolution Hours** (`resolution_hours`), Whole number, required — How long they may wait for the problem to be fixed, in hours.
- **Business Hours Only** (`business_hours_only`), Yes / No, required — Set when the clock stops overnight and at weekends.

### Other fields
- **Id** (`id`), Identifier, unique

## Related records
- Has many Account records.
- Has many Support Case records.

## Who may read it
Support Agent, Support Manager, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Find one by name with `search_reports`, then open it with `open_report`.
- Report: Sla Policies by tier
- Report: Total first response minutes by tier
- Report: Average first response minutes per month
- Report: Sla Policies — register
- Report: Sla Policies — measures
- Report: Accounts per sla policy
- Report: Support Cases per sla policy
- Chart (pie): Sla Policies by tier
- Chart (bar): Total first response minutes by tier
- Chart (line): Average first response minutes per month
- Chart (line): Sla Policies created per month
- Chart (bar): Accounts per sla policy
- …and 1 more; search by name.
