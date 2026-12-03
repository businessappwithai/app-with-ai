# User

Someone who signs in and does the work — a rep, a manager, an agent. Every business record names one as its owner.

## Finding one
A User is known by **First Name** (`first_name`) and **Last Name** (`last_name`). Search with `search_records` (recordType `bus_user`) using that value, then open the match with `get_record` (object `bus_user` and the id the search returned).
If more than one record matches, list them by that value and ask which one is meant. Never guess an id.

## The form
Opened in the **User** window, on the **User** tab.

### Person — Who this user is and how colleagues reach them — the name on every record they own.
- **First Name** (`first_name`), Text, required — Given name, as it should appear on screen and in email.
- **Last Name** (`last_name`), Text, required — Family name, as it should appear on screen and in email.
- **Email** (`email`), Email address, required, unique — The address this user signs in with. It must be unique across the application.
- **Phone** (`phone`), Telephone — A direct number for this user, for colleagues rather than customers.
- **Job Title** (`job_title`), Text — The title shown on this user's profile. Presentation only — it grants nothing.
- **Role** (`role`), Choice, required, one of `sales_rep`, `account_executive`, `sales_manager`, `sales_ops`, `marketing_manager`, `support_agent`, `support_manager`, `administrator` — What this user is allowed to do. The role decides which records they can see at all.

### Team and target — Where the user sits in the sales organisation and what they are measured against
- **Team** (`team_id`), Lookup, points at Team — The team this user belongs to, and whose quota their numbers roll up into.
- **Quota Annual** (`quota_annual`), Amount — This user's own annual target, in the reporting currency.
- **Is Active** (`is_active`), Yes / No, required — Clear this instead of deleting a user who has left — their records keep their owner.
- **Last Login** (`last_login`), Date and time — When this account last signed in. Set by the application, not by hand.

### Other fields
- **Id** (`id`), Identifier, unique

## Related records
- Belongs to one Team.
- Has many Territory records.
- Has many Account records.
- Has many Contact records.
- Has many Lead records.
- Has many Campaign records.
- Has many Opportunity records.
- Has many Quote records.
- Has many Contract records.
- Has many Support Case records.
- Has many Activity records.

## Who may read it
Sales Manager, Sales Ops, Support Manager, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Find one by name with `search_reports`, then open it with `open_report`.
- Report: Deals with no activity in 14 days
- Report: Overdue calls, tasks and meetings
- Report: Quota attainment by rep
- Report: Pipeline coverage by team
- Report: Deals that have slipped their close date
- Report: Median resolution hours by agent
- Report: Open work owned by deactivated users
- Report: Licensed users who have stopped signing in
- Report: Users by role
- Report: Total quota annual by role
- Report: Average quota annual per month
- Report: Users — register
- …and 12 more; search by name.
