# Campaign

A marketing programme with a budget and a window, run to generate leads.

## Finding one
A Campaign is known by **Name**. Ask to find Campaign and give that value, then open the match.

## The form
Opened in the **Campaign** window, on the **Campaign** tab.

### Campaign — What the campaign is, who runs it, and whom it is aimed at.
- **Name**, Text, required — What this programme is called in reporting.
- **Campaign Type**, Choice, required, one of Email, Webinar, Conference, Paid search, Content, Field event, Partner — The kind of programme — an event, a mailing, a webinar.
- **Status**, Choice, required, one of Planning, Active, Completed, Cancelled — Whether this campaign is planned, running, or finished.
- **Owner**, Lookup, required, points at User — The user accountable for this programme.
- **Target Audience**, Text — Who this campaign was aimed at, in a sentence.

### Schedule — When the campaign runs; members can only respond inside these dates.
- **Start Date**, Date, required — The day the campaign goes live.
- **End Date**, Date — The day it stops. Leave empty for an open-ended programme.

### Budget and return — What the campaign was allowed to spend, what it did spend, and what it was expected to bring back.
- **Budgeted Cost**, Amount — What you agreed to spend.
- **Actual Cost**, Amount — What it actually cost, which is the half that decides whether to run it again.
- **Expected Revenue**, Amount — The pipeline this campaign is expected to generate.
- **Expected Response Count**, Whole number — How many responses you planned for, to compare against what arrived.

## Related records
- Has many Campaign Member records.
- Has many Lead records.
- Has many Opportunity records.
- Belongs to one User.

## Who may read it
Marketing Manager, Sales Ops, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Ask for one by its name.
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
