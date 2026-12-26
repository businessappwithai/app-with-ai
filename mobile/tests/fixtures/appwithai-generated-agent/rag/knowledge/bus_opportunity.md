# Opportunity

A deal in progress against an account, with an amount, a stage and a close date. The pipeline is the sum of these. One is opened when a real buying need is identified, it advances from prospecting to negotiation only by its buttons, and it ends as closed won or closed lost, after which it is locked.

## Finding one
An Opportunity is known by **Name**. Ask to find Opportunity and give that value, then open the match.

## The form
Opened in the **Opportunity** window, on the **Opportunity** tab.

### Deal — What is being sold, to which account and buyer, and who is selling it.
- **Name**, Text, required — A short description of what is being bought, as it reads in the pipeline list.
- **Owner**, Lookup, required, points at User — The user selling this deal. The pipeline and results of this deal are credited to that person.
- **Account**, Lookup, required, points at Account — The company this deal is with. The deal appears in that account’s history and in its value.
- **Contact**, Lookup, points at Contact — The person championing this deal inside the account. Choose someone who works at the account named on this deal.
- **Description**, Long text — The detail — what they need, what you proposed, what is still open.

### Value — What the deal is worth and in which currency — the figure the forecast adds up.
- **Amount**, Amount — The value of this deal. It should agree with its line items.
- **Currency Code**, Text, required — The currency the amount is in. Use the same currency for the amount and every line of the deal.

### Pipeline — How far the deal has got and when it is expected to close; probability and forecast follow from the stage.
- **Probability**, Whole number — The 0-100 chance of winning. The forecasting rule derives it from the stage.
- **Forecast Category**, Choice, one of Pipeline, Best case, Commit, Closed, Omitted — Which forecast bucket this deal falls in — pipeline, best case, commit.
- **Expected Close Date**, Date — When you expect to win it. Moving this date is the single most watched change on a deal.
- **Next Step**, Text — The one thing that has to happen next, and by when. Rewrite it after every meeting so a stalled deal is visible at once.

### Origin — Where the deal came from, so marketing is credited with what it produced.
- **Lead Source**, Choice, one of Web, Inbound call, Referral, Event, Partner, Outbound, Advertisement — Where the deal originally came from. It shows which channels actually produce revenue.
- **Campaign**, Lookup, points at Campaign — The campaign this deal can be attributed to, where there is one.

### Outcome — When the deal closed and, if it was lost, the reason — what the win-loss review is built on.
- **Actual Close Date**, Date — When it actually closed, won or lost. Set when the stage becomes final.
- **Loss Reason**, Choice, one of Price, Product fit, Competitor, No decision, Timing, Budget — Why the deal was lost. Required on a closed-lost deal, and the reason loss reports mean anything.

### Progress — The times that move this opportunity along its lifecycle. Recording one is how its stage changes; the stage itself is shown in the header.
- **Qualification At**, Date and time — When the move to qualification was recorded on this opportunity. Recording it moves an opportunity from prospecting to qualification: the workflows set the stage, which nobody changes by hand.
- **Needs Analysis At**, Date and time — When the move to needs analysis was recorded on this opportunity. Recording it moves an opportunity from qualification to needs analysis: the workflows set the stage, which nobody changes by hand.
- **Closed Lost At**, Date and time — When the move to closed lost was recorded on this opportunity. Recording it moves an opportunity from qualification, needs analysis, proposal or negotiation to closed lost: the workflows set the stage, which nobody changes by hand.
- **Proposal At**, Date and time — When the move to proposal was recorded on this opportunity. Recording it moves an opportunity from needs analysis or negotiation to proposal: the workflows set the stage, which nobody changes by hand.
- **Negotiation At**, Date and time — When the move to negotiation was recorded on this opportunity. Recording it moves an opportunity from proposal to negotiation: the workflows set the stage, which nobody changes by hand.
- **Closed Won At**, Date and time — When the move to closed won was recorded on this opportunity. Recording it moves an opportunity from negotiation to closed won: the workflows set the stage, which nobody changes by hand.

### Other — Fields the model did not place in a section.
- **Stage**, Choice, required, one of Prospecting, Qualification, Needs analysis, Proposal, Negotiation, Closed won, Closed lost — How far along this deal is. The stage is what the forecast is built from.

## Related records
- Belongs to one Account.
- Belongs to one Contact.
- Belongs to one Campaign.
- Has many Opportunity Line Item records.
- Has many Quote records.
- Has many Activity records.
- Belongs to one User.

## How to move an Opportunity on: its buttons
An Opportunity starts at Prospecting and is final at Closed won or Closed lost. Open the record and press one of its buttons; you see the ones you may press.

- **Qualification** (qualify): moves it from Prospecting to Qualification. Pressed by Account Executive, Sales Rep.
- **Needs analysis** (discover): moves it from Qualification to Needs analysis. Pressed by Account Executive, Sales Rep.
- **Closed lost** (disqualify): moves it from Qualification to Closed lost. Pressed by Account Executive, Sales Manager, Sales Rep.
- **Proposal** (send proposal): moves it from Needs analysis to Proposal. Pressed by Account Executive, Sales Rep.
- **Closed lost** (no fit): moves it from Needs analysis to Closed lost. Pressed by Account Executive, Sales Manager, Sales Rep.
- **Negotiation** (negotiate): moves it from Proposal to Negotiation. Pressed by Account Executive, Sales Rep.
- **Closed lost** (lose): moves it from Proposal to Closed lost. Pressed by Account Executive, Sales Manager, Sales Rep.
- **Closed won** (close won): moves it from Negotiation to Closed won. Pressed by Sales Manager.
- **Closed lost** (close lost): moves it from Negotiation to Closed lost. Pressed by Account Executive, Sales Manager, Sales Rep.
- **Proposal** (reprice): moves it from Negotiation to Proposal. Pressed by Account Executive, Sales Rep.
- **Draft** (reopen): moves it from Closed won to Draft. Pressed by Sales Ops.
- **Draft** (reopen): moves it from Closed lost to Draft. Pressed by Sales Ops.

## What can refuse a change
- Rule Opportunity Forecast, on beforeUpdate (UPDATE).
- Rule Opportunity Close Gate, on beforeUpdate (UPDATE).
- Rule Opportunity Handoff, on beforeUpdate (UPDATE).
When a change is refused, the application says why.

## Who may read it
Account Executive, Sales Manager, Sales Ops, Sales Rep, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Ask for one by its name.
- Report: Deals with no activity in 14 days
- Report: Open pipeline value by stage
- Report: Deals closing this month
- Report: Quota attainment by rep
- Report: Why deals were lost
- Report: Pipeline coverage by team
- Report: Deals that have slipped their close date
- Report: Opportunities with no products
- Report: Cost against influenced revenue
- Report: Open work owned by deactivated users
- Report: Records with no owner
- Report: Opportunities by stage
- …and 26 more; search by name.
