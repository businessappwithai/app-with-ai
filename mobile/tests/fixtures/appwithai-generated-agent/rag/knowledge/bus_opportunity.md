# Opportunity

A deal in progress against an account, with an amount, a stage and a close date. The pipeline is the sum of these. One is opened when a real buying need is identified, it advances from prospecting to negotiation only by its buttons, and it ends as closed won or closed lost, after which it is locked. A new opportunity starts in prospecting. Sales reps and account executives edit it and advance it through qualification, needs analysis, proposal and negotiation; only a sales manager presses Closed won, and Closed lost can be pressed from qualification onwards. Closed won also drafts a contract and books an onboarding meeting.

## Finding one
An Opportunity is known by **Name**. Ask to find Opportunity and give that value, then open the match.

## The form
Opened in the **Opportunity** window, on the **Opportunity** tab.

### Deal — What is being sold, to which account and buyer, and who is selling it.
- **Name**, Text, required — A short description of what is being bought, as it reads in the pipeline list. It is required. Include the product or project so that several deals with one account can be told apart.
- **Owner**, Lookup, required, points at User — The user selling this deal. The pipeline and results of this deal are credited to that person. It is required. The contract and onboarding meeting created on winning are assigned to them.
- **Account**, Lookup, required, points at Account — The company this deal is with. The deal appears in that account’s history and in its value. It is required. Choose it first, so that the contact you pick next belongs to the same company.
- **Contact**, Lookup, points at Contact — The person championing this deal inside the account. Choose someone who works at the account named on this deal. They are copied onto the onboarding meeting when the deal is won.
- **Description**, Long text — The detail — what they need, what you proposed, what is still open. Also record risks, competitors and, before closing as lost, why the customer chose otherwise. Other people read it before a review.

### Value — What the deal is worth and in which currency — the figure the forecast adds up.
- **Amount**, Amount — The value of this deal. It should agree with its line items. Enter the total by hand in the deal's currency; it decides the term and onboarding level of the contract drafted on winning, and it locks once closed.
- **Currency Code**, Text, required — The currency the amount is in. Use the same currency for the amount and every line of the deal. It is required. Enter the three-letter code, such as USD or EUR; deals created by a lead conversion are set to USD.

### Pipeline — How far the deal has got and when it is expected to close; keep probability and forecast category in step with the stage.
- **Probability**, Whole number — The chance of winning, from 0 to 100, as the seller judges it. Enter a whole number and revise it at each stage, for example low in qualification and high in negotiation. Nothing sets it from the stage.
- **Forecast Category**, Choice, one of Pipeline, Best case, Commit, Closed, Omitted — Which forecast bucket this deal falls in — pipeline, best case, commit. Choose pipeline, best case, commit, closed or omitted. Winning a deal sets it to closed; otherwise keep it up to date yourself.
- **Expected Close Date**, Date — When you expect to win it. Moving this date is the single most watched change on a deal. A date, reviewed at least whenever the stage changes, so that the forecast by period stays believable.
- **Next Step**, Text — The one thing that has to happen next, and by when. Rewrite it after every meeting so a stalled deal is visible at once. A renewal opportunity created by the application may leave this empty, so fill it in.

### Origin — Where the deal came from, so marketing is credited with what it produced.
- **Lead Source**, Choice, one of Web, Inbound call, Referral, Event, Partner, Outbound, Advertisement — Where the deal originally came from. It shows which channels actually produce revenue. Choose from the list. Lead conversion copies it from the lead, so change it only if it was recorded wrongly.
- **Campaign**, Lookup, points at Campaign — The campaign this deal can be attributed to, where there is one. Pick it from the campaigns so that their results can be traced; leave it empty when none led to the deal.

### Outcome — When the deal closed and, if it was lost, the reason — what the win-loss review is built on.
- **Actual Close Date**, Date — The date the deal actually closed, whether it was won or lost. The box shows only after the deal is closed, when the record is locked, and winning or losing does not fill it in; the stage's own time records when it closed.
- **Loss Reason**, Choice, one of Price, Product fit, Competitor, No decision, Timing, Budget — Why the deal was lost, chosen from the list; loss reports are only as good as this answer. The box shows only once the deal is Closed lost, when the record is locked, so write the reason in the description before pressing the button.

### Progress — When this opportunity reached each stage, stamped by the application as the record moves; the stage itself is shown in the header.
- **Qualification At**, Date and time — When this opportunity last entered qualification. The application stamps it when the Qualification button is pressed; typing a time here does not move the deal. It helps to see how quickly new deals are qualified.
- **Needs Analysis At**, Date and time — When this opportunity last entered needs analysis. The application stamps it when the Needs analysis button is pressed; typing a time here does not move the deal. It shows when discovery of the customer's needs began.
- **Closed Lost At**, Date and time — When this opportunity was recorded as lost. The application stamps it when the Closed lost button is pressed, from qualification, needs analysis, proposal or negotiation. Loss reviews use it to group lost deals by period.
- **Proposal At**, Date and time — When this opportunity last entered the proposal stage. The application stamps it when the Proposal button is pressed, including when a deal in negotiation is sent back to be repriced, so it shows the latest proposal.
- **Negotiation At**, Date and time — When this opportunity last entered negotiation. The application stamps it when the Negotiation button is pressed, and stamps it again if the deal returns there after repricing. Long gaps suggest a stalled deal.
- **Closed Won At**, Date and time — When this opportunity was won. The application stamps it when a sales manager presses Closed won, which also drafts the contract and books the onboarding meeting. Revenue reviews count wins from this time.

### Other — Fields the model did not place in a section.
- **Stage**, Choice, required, one of Prospecting, Qualification, Needs analysis, Proposal, Negotiation, Closed won, Closed lost — How far along this deal is. The stage is what the forecast is built from. It starts at prospecting and moves only by the action buttons, so it cannot be typed. Closed won and closed lost end the deal.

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
