# Campaign

A marketing programme with a budget and a window, run to generate leads.

## Finding one
A Campaign is known by **Name** (`name`). Search with `search_records` (recordType `bus_campaign`) using that value, then open the match with `get_record` (object `bus_campaign` and the id the search returned).
If more than one record matches, list them by that value and ask which one is meant. Never guess an id.

## The form
Opened in the **Campaign** window, on the **Campaign** tab.

### Campaign — What the campaign is, who runs it, and whom it is aimed at.
- **Name** (`name`), Text, required — What this programme is called in reporting.
- **Campaign Type** (`campaign_type`), Choice, required, one of `email`, `webinar`, `conference`, `paid_search`, `content`, `field_event`, `partner` — The kind of programme — an event, a mailing, a webinar.
- **Status** (`status`), Choice, required, one of `planning`, `active`, `completed`, `cancelled` — Whether this campaign is planned, running, or finished.
- **Owner** (`owner_id`), Lookup, required, points at User — The user accountable for this programme.
- **Target Audience** (`target_audience`), Text — Who this campaign was aimed at, in a sentence.

### Schedule — When the campaign runs; members can only respond inside these dates.
- **Start Date** (`start_date`), Date, required — The day the campaign goes live.
- **End Date** (`end_date`), Date — The day it stops. Leave empty for an open-ended programme.

### Budget and return — What the campaign was allowed to spend, what it did spend, and what it was expected to bring back.
- **Budgeted Cost** (`budgeted_cost`), Amount — What you agreed to spend.
- **Actual Cost** (`actual_cost`), Amount — What it actually cost, which is the half that decides whether to run it again.
- **Expected Revenue** (`expected_revenue`), Amount — The pipeline this campaign is expected to generate.
- **Expected Response Count** (`expected_response_count`), Whole number — How many responses you planned for, to compare against what arrived.

### Other fields
- **Id** (`id`), Identifier, unique

## Related records
- Has many Campaign Member records.
- Has many Lead records.
- Has many Opportunity records.
- Belongs to one User.

## Who may read it
Marketing Manager, Sales Ops, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Find one by name with `search_reports`, then open it with `open_report`.
- Report: Campaign response rate
- Report: Cost against influenced revenue
- Report: Campaigns that spent and got nothing
- Report: Campaigns by status
- Report: Campaigns by campaign type
- Report: Total budgeted cost by status
- Report: Campaign Members per campaign
- Report: Campaigns — register
- Report: Campaigns — measures
- Report: Leads per campaign
- Report: Opportunities per campaign
- Chart (bar): Campaign response rate
- …and 8 more; search by name.
