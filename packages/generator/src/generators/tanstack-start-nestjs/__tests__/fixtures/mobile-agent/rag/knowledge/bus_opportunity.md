# Opportunity

A deal in progress against an account, with an amount, a stage and a close date. The pipeline is the sum of these.

## Finding one
A Opportunity is known by **Name** (`name`). Search with `search_records` (recordType `bus_opportunity`) using that value, then open the match with `get_record` (object `bus_opportunity` and the id the search returned).
If more than one record matches, list them by that value and ask which one is meant. Never guess an id.

## The form
Opened in the **Opportunity** window, on the **Opportunity** tab.

### Deal — What is being sold, to which account and buyer, and who is selling it.
- **Name** (`name`), Text, required — A short description of what is being bought, as it reads in the pipeline list.
- **Owner** (`owner_id`), Lookup, required, points at User — The user selling this deal.
- **Account** (`account_id`), Lookup, required, points at Account — The company this deal is with.
- **Contact** (`contact_id`), Lookup, points at Contact — The person championing this deal inside the account.
- **Description** (`description`), Long text — The detail — what they need, what you proposed, what is still open.

### Value — What the deal is worth and in which currency — the figure the forecast adds up.
- **Amount** (`amount`), Amount — The value of this deal. It should agree with its line items.
- **Currency Code** (`currency_code`), Text, required — The currency the amount is in.

### Pipeline — How far the deal has got and when it is expected to close; probability and forecast follow from the stage.
- **Probability** (`probability`), Whole number — The 0-100 chance of winning. The forecasting rule derives it from the stage.
- **Forecast Category** (`forecast_category`), Choice, one of `pipeline`, `best_case`, `commit`, `closed`, `omitted` — Which forecast bucket this deal falls in — pipeline, best case, commit.
- **Expected Close Date** (`expected_close_date`), Date — When you expect to win it. Moving this date is the single most watched change on a deal.
- **Next Step** (`next_step`), Text — The one thing that has to happen next, and by when.

### Origin — Where the deal came from, so marketing is credited with what it produced.
- **Lead Source** (`lead_source`), Choice, one of `web`, `inbound_call`, `referral`, `event`, `partner`, `outbound`, `advertisement` — Where the deal originally came from.
- **Campaign** (`campaign_id`), Lookup, points at Campaign — The campaign this deal can be attributed to, where there is one.

### Outcome — When the deal closed and, if it was lost, the reason — what the win-loss review is built on.
- **Actual Close Date** (`actual_close_date`), Date — When it actually closed, won or lost. Set when the stage becomes final.
- **Loss Reason** (`loss_reason`), Choice, one of `price`, `product_fit`, `competitor`, `no_decision`, `timing`, `budget` — Why the deal was lost. Required on a closed-lost deal, and the reason loss reports mean anything.

### Progress — The times that move this opportunity along its lifecycle. Recording one is how its stage changes; the stage itself is shown in the header.
- **Qualification At** (`qualification_at`), Date and time — When the move to qualification was recorded on this opportunity. Recording it moves an opportunity from prospecting to qualification: the workflows set the stage, which nobody changes by hand.
- **Needs Analysis At** (`needs_analysis_at`), Date and time — When the move to needs analysis was recorded on this opportunity. Recording it moves an opportunity from qualification to needs analysis: the workflows set the stage, which nobody changes by hand.
- **Closed Lost At** (`closed_lost_at`), Date and time — When the move to closed lost was recorded on this opportunity. Recording it moves an opportunity from qualification, needs analysis, proposal or negotiation to closed lost: the workflows set the stage, which nobody changes by hand.
- **Proposal At** (`proposal_at`), Date and time — When the move to proposal was recorded on this opportunity. Recording it moves an opportunity from needs analysis or negotiation to proposal: the workflows set the stage, which nobody changes by hand.
- **Negotiation At** (`negotiation_at`), Date and time — When the move to negotiation was recorded on this opportunity. Recording it moves an opportunity from proposal to negotiation: the workflows set the stage, which nobody changes by hand.
- **Closed Won At** (`closed_won_at`), Date and time — When the move to closed won was recorded on this opportunity. Recording it moves an opportunity from negotiation to closed won: the workflows set the stage, which nobody changes by hand.

### Other — Fields the model did not place in a section.
- **Stage** (`stage`), Choice, required, one of `prospecting`, `qualification`, `needs_analysis`, `proposal`, `negotiation`, `closed_won`, `closed_lost` — How far along this deal is. The stage is what the forecast is built from.

### Other fields
- **Id** (`id`), Identifier, unique

## Related records
- Belongs to one Account.
- Belongs to one Contact.
- Belongs to one Campaign.
- Has many Opportunity Line Item records.
- Has many Quote records.
- Has many Activity records.
- Belongs to one User.

## Lifecycle — OpportunityPipeline
A record starts at `prospecting` and is final at `closed_won` or `closed_lost`. It moves only by its buttons: read the ones open to this person with `get_record_actions`, then propose one with `propose_move` — the person confirms it.

| From | Button | To | Who may press |
|---|---|---|---|
| `prospecting` | Qualification (`qualify`) | `qualification` | Account Executive, Sales Rep |
| `qualification` | Needs analysis (`discover`) | `needs_analysis` | Account Executive, Sales Rep |
| `qualification` | Closed lost (`disqualify`) | `closed_lost` | Account Executive, Sales Manager, Sales Rep |
| `needs_analysis` | Proposal (`send_proposal`) | `proposal` | Account Executive, Sales Rep |
| `needs_analysis` | Closed lost (`no_fit`) | `closed_lost` | Account Executive, Sales Manager, Sales Rep |
| `proposal` | Negotiation (`negotiate`) | `negotiation` | Account Executive, Sales Rep |
| `proposal` | Closed lost (`lose`) | `closed_lost` | Account Executive, Sales Manager, Sales Rep |
| `negotiation` | Closed won (`close_won`) | `closed_won` | Sales Manager |
| `negotiation` | Closed lost (`close_lost`) | `closed_lost` | Account Executive, Sales Manager, Sales Rep |
| `negotiation` | Proposal (`reprice`) | `proposal` | Account Executive, Sales Rep |
| `closed_won` | Draft (`reopen`) | `draft` | Sales Ops |
| `closed_lost` | Draft (`reopen`) | `draft` | Sales Ops |

## What can refuse a change
- Rule `opportunityForecast`, on beforeUpdate (UPDATE).
- Rule `opportunityCloseGate`, on beforeUpdate (UPDATE).
- Rule `opportunityHandoff`, on beforeUpdate (UPDATE).
When a change is refused, report the application's own words; do not retry another way.

## Who may read it
Account Executive, Sales Manager, Sales Ops, Sales Rep, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Find one by name with `search_reports`, then open it with `open_report`.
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
