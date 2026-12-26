# Campaign

A marketing programme with a budget and a window, run to generate leads. Plan it with its budget and dates, press Active when it goes live and Completed or Cancelled when it stops, and add the people it targets as members so that responses can be counted. Its members and the leads it produced show whether the money spent brought the responses that were expected. A new campaign starts in planning. Active launches it, Completed closes it and Cancelled stops it, and a completed or cancelled campaign is locked. Marketing managers and sales operations open this window and press these buttons. It is not a mailing tool: nothing here sends messages to its members.

## Finding one
A Campaign is known by **Name**. Ask to find Campaign and give that value, then open the match.

## The form
Opened in the **Campaign** window, on the **Campaign** tab.

### Campaign — What the campaign is, who runs it, and whom it is aimed at.
- **Name**, Text, required — What this programme is called in reporting. Choose a name that tells one programme apart from last year’s similar one. It is required. Include the year or quarter, such as Spring 2027 Partner Webinar.
- **Campaign Type**, Choice, required, one of Email, Webinar, Conference, Paid search, Content, Field event, Partner — The kind of programme — an event, a mailing, a webinar. Results are compared between types to decide where to spend next. It is required. Choose email, webinar, conference, paid search, content, field event or partner.
- **Owner**, Lookup, required, points at User — The user accountable for this programme. That person approves the spend and reports the results. It is required. Choose them from the staff directory, and move it if the programme changes hands.
- **Target Audience**, Text — Who this campaign was aimed at, in a sentence. It guides who should be added as members of the campaign. For example, finance directors at manufacturers in Germany, which tells a colleague whom to add.

### Schedule — When the campaign runs, which is the period its responses are judged against.
- **Start Date**, Date, required — The day the campaign goes live. Responses dated before it usually belong to an earlier programme. It is required. Enter it while planning, and correct it if the launch slips so that reports by period stay right.
- **End Date**, Date — The day it stops. Leave empty for an open-ended programme. Set it after the start date so the programme can be reported as a period. Nothing closes the campaign on this date; press Completed yourself.

### Budget and return — What the campaign was allowed to spend, what it did spend, and what it was expected to bring back.
- **Budgeted Cost**, Amount — What you agreed to spend. Actual spending is compared against this figure. Enter a plain amount before launching. Reviews set it beside the actual cost, so an empty budget leaves nothing to judge spending against.
- **Actual Cost**, Amount — What it actually cost, which is the half that decides whether to run it again. Add invoices to this total as they arrive, and finish entering it before pressing Completed, because the campaign is locked afterwards.
- **Expected Revenue**, Amount — The pipeline this campaign is expected to generate. Enter a realistic estimate, since the return of the programme is judged against it. It is compared later with the opportunities that name this campaign.
- **Expected Response Count**, Whole number — How many responses you planned for, to compare against what arrived. Set it before launching so the comparison is honest. A whole number. Compare it with the members marked as responded.

### Other — Fields the model did not place in a section.
- **Status**, Choice, required, one of Planning, Active, Completed, Cancelled — Whether this campaign is planned, running, or finished. It is changed only by the Active, Completed and Cancelled buttons. It reads planning, active, completed or cancelled, and starts at planning when the campaign is first saved.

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
