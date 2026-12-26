# Territory

A slice of the market — a region, a country, a company-size band — that accounts are assigned to. Define one when the business decides that a distinct market needs its own accountable person, giving its region, country where it applies and the range of company sizes it is meant to take.

## Finding one
A Territory is known by **Name**. Ask to find Territory and give that value, then open the match.

## The form
Opened in the **Territory** window, on the **Territory** tab.

### Territory — The patch of the market this territory covers and the manager accounts in it report to.
- **Name**, Text, required — What this territory is called when an account is assigned to it.
- **Manager**, Lookup, points at another record (see Related records) — The user accountable for everything in this territory. Questions about which account belongs where are settled by this person.
- **Region**, Text, required — The geography this territory covers. Account coverage and territory reports are read by this value.
- **Country Code**, Text — The ISO country code, when the territory is a single country. Leave it empty when the territory covers several countries or a whole region.
- **Is Active**, Yes / No, required — Clear this to stop new accounts being assigned here without disturbing the ones already in it.

### Account size — The band of company sizes routed here — accounts outside it belong to another territory.
- **Employee Count Floor**, Whole number — The smallest company that belongs in this territory, by headcount. Leave empty for no lower bound.
- **Employee Count Ceiling**, Whole number — The largest company that belongs in this territory, by headcount. Leave empty for no upper bound.

## Related records
- Belongs to one Team.
- Belongs to one User.
- Has many Account records.

## Who may read it
Sales Manager, Sales Ops, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Ask for one by its name.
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
