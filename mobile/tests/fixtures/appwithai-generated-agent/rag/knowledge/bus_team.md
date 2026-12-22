# Team

A group of users under one manager, carrying a shared quota. Teams are how sales targets roll up.

## Finding one
A Team is known by **Name** (`name`). Search with `search_records` (recordType `bus_team`) using that value, then open the match with `get_record` (object `bus_team` and the id the search returned).
If more than one record matches, list them by that value and ask which one is meant. Never guess an id.

## The form
Opened in the **Team** window, on the **Team** tab.

### Team — The selling group, who leads it, and the target its members' quotas roll up to.
- **Name** (`name`), Text, required — What this team is called on reports and in the team picker.
- **Manager** (`manager_id`), Lookup, points at another record (see Related records) — The user who runs this team and reviews its pipeline.
- **Region** (`region`), Text — The part of the world this team sells into.
- **Quota Annual** (`quota_annual`), Amount — The team's combined annual target. Its members' quotas should add up to about this.
- **Is Active** (`is_active`), Yes / No, required — Clear this to retire a team without losing the history of who was in it.

### Other fields
- **Id** (`id`), Identifier, unique

## Related records
- Has many User records.
- Has many Territory records.

## Who may read it
Sales Manager, Sales Ops, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Find one by name with `search_reports`, then open it with `open_report`.
- Report: Pipeline coverage by team
- Report: Average quota annual per month (Team)
- Report: The ten largest teams by quota annual
- Report: Teams: the most common region
- Report: Teams — register
- Report: Teams — measures
- Report: Users per team
- Chart (bar): Pipeline coverage by team
- Chart (line): Average quota annual per month (Team)
- Chart (bar): The ten largest teams by quota annual
- Chart (bar): Teams: the most common region
- Chart (line): Teams created per month
- …and 1 more; search by name.
