# Territory

A slice of the market — a region, a country, a company-size band — that accounts are assigned to.

## Finding one
A Territory is known by **Name** (`name`). Search with `search_records` (recordType `bus_territory`) using that value, then open the match with `get_record` (object `bus_territory` and the id the search returned).
If more than one record matches, list them by that value and ask which one is meant. Never guess an id.

## The form
Opened in the **Territory** window, on the **Territory** tab.

### Territory — The patch of the market this territory covers and the manager accounts in it report to.
- **Name** (`name`), Text, required — What this territory is called when an account is assigned to it.
- **Manager** (`manager_id`), Lookup, points at another record (see Related records) — The user accountable for everything in this territory.
- **Region** (`region`), Text, required — The geography this territory covers.
- **Country Code** (`country_code`), Text — The ISO country code, when the territory is a single country.
- **Is Active** (`is_active`), Yes / No, required — Clear this to stop new accounts being assigned here without disturbing the ones already in it.

### Account size — The band of company sizes routed here — accounts outside it belong to another territory.
- **Employee Count Floor** (`employee_count_floor`), Whole number — The smallest company that belongs in this territory, by headcount. Leave empty for no lower bound.
- **Employee Count Ceiling** (`employee_count_ceiling`), Whole number — The largest company that belongs in this territory, by headcount. Leave empty for no upper bound.

### Other fields
- **Id** (`id`), Identifier, unique

## Related records
- Belongs to one Team.
- Belongs to one User.
- Has many Account records.

## Who may read it
Sales Manager, Sales Ops, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Find one by name with `search_reports`, then open it with `open_report`.
- Report: Accounts per territory
- Report: Average employee count floor per month
- Report: Territories: the most common region
- Report: Territories: the most common country code
- Report: Territories — register
- Report: Territories — measures
- Chart (bar): Accounts per territory
- Chart (line): Average employee count floor per month
- Chart (bar): Territories: the most common region
- Chart (bar): Territories: the most common country code
- Chart (line): Territories created per month
