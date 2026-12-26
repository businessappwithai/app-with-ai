# Campaign

A marketing programme with a budget and a window, run to generate leads. Plan it with its budget and dates, press launch when it goes live and finish or cancel when it stops, and add the people it targets as members so that responses can be counted. Its members and the leads it produced show whether the money spent brought the responses that were expected.

## Finding one
A Campaign is known by **Name**. Ask to find Campaign and give that value, then open the match.

## The form
Opened in the **Campaign** window, on the **Campaign** tab.

### Campaign — What the campaign is, who runs it, and whom it is aimed at.
- **Name**, Text, required — What this programme is called in reporting. Choose a name that tells one programme apart from last year’s similar one.
- **Campaign Type**, Choice, required, one of Email, Webinar, Conference, Paid search, Content, Field event, Partner — The kind of programme — an event, a mailing, a webinar. Results are compared between types to decide where to spend next.
- **Owner**, Lookup, required, points at User — The user accountable for this programme. That person approves the spend and reports the results.
- **Target Audience**, Text — Who this campaign was aimed at, in a sentence. It guides who should be added as members of the campaign.

### Schedule — When the campaign runs; members can only respond inside these dates.
- **Start Date**, Date, required — The day the campaign goes live. Responses dated before it usually belong to an earlier programme.
- **End Date**, Date — The day it stops. Leave empty for an open-ended programme. Set it after the start date so the programme can be reported as a period.

### Budget and return — What the campaign was allowed to spend, what it did spend, and what it was expected to bring back.
- **Budgeted Cost**, Amount — What you agreed to spend. Actual spending is compared against this figure.
- **Actual Cost**, Amount — What it actually cost, which is the half that decides whether to run it again.
- **Expected Revenue**, Amount — The pipeline this campaign is expected to generate. Enter a realistic estimate, since the return of the programme is judged against it.
- **Expected Response Count**, Whole number — How many responses you planned for, to compare against what arrived. Set it before launching so the comparison is honest.

### Other — Fields the model did not place in a section.
- **Status**, Choice, required, one of Planning, Active, Completed, Cancelled — Whether this campaign is planned, running, or finished. It is changed by the launch, finish and cancel buttons only.

## Related records
- Has many Campaign Member records.
- Has many Lead records.
- Has many Opportunity records.
- Belongs to one User.

## How to move a Campaign on: its buttons
A Campaign starts at Planning and is final at Completed or Cancelled. Open the record and press one of its buttons; you see the ones you may press.

- **Active** (launch): moves it from Planning to Active. Pressed by Marketing Manager, Sales Ops.
- **Cancelled** (cancel): moves it from Planning to Cancelled. Pressed by Marketing Manager, Sales Ops.
- **Completed** (finish): moves it from Active to Completed. Pressed by Marketing Manager, Sales Ops.
- **Cancelled** (cancel): moves it from Active to Cancelled. Pressed by Marketing Manager, Sales Ops.
- **Draft** (reopen): moves it from Completed to Draft. Pressed by the administrator.
- **Draft** (reopen): moves it from Cancelled to Draft. Pressed by the administrator.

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
- Report: Campaign lifecycle — CampaignLifecycle
- Report: Campaigns — measures
- Report: Leads per campaign
- Report: Opportunities per campaign
- …and 10 more; search by name.
