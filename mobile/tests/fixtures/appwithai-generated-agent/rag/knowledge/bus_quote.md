# Quote

A priced, versioned offer to an account for one opportunity. A quote is what gets approved and sent. It is raised from an opportunity, submitted for approval, approved or rejected by a manager, then presented to the customer, who accepts it, renegotiates it or lets it expire. Open it to see what was offered, who approved it and until when the price holds. A new quote starts as a draft. In review submits it, a sales manager presses Approved or Rejected, Draft sends a rejected one back, and Presented and Accepted record the customer's side. Sales operations presses Expired. Accepted and expired quotes are locked, and accepting a quote does not by itself create a contract.

## Finding one
A Quote is known by **Name**. Ask to find Quote and give that value, then open the match.

## The form
Opened in the **Quote** window, on the **Quote** tab.

### Quote — Which quote this is, the deal and account it prices, where it stands, and how long it is valid.
- **Quote Number**, Text, unique — The reference the customer will quote back at you. Unique. Never reuse a number, even for a quote that was rejected. Nothing generates it, so type it in your house style before sending the quote. A number already in use is refused.
- **Version Number**, Whole number, required — Which revision this is. A new version is raised rather than an old one edited. It is required. Enter 1 for the first offer and the next number for each revision; nothing increases it for you.
- **Name**, Text, required — A short title for this quote, so several versions can be told apart. It is required. For example, say which option or term it covers, so that the customer and the approver can tell the offers apart at a glance.
- **Opportunity**, Lookup, required, points at Opportunity — The deal this quote prices. The quote is judged and reported as part of that deal. It is required. Raise the quote against the live deal it prices. It cannot be left empty, so open the deal first.
- **Account**, Lookup, required, points at Account — The company the quote is addressed to. It should be the same company as on the opportunity being priced. It is required, and it is not copied from the opportunity, so choose it yourself and check the two agree.
- **Owner**, Lookup, required, points at another record (see Related records) — The user who raised this quote. That person follows the customer until the quote is accepted or lapses. It is required. Any task raised to approve the discount is assigned to them.
- **Valid Until**, Date — The day this offer expires. After it a presented quote can be marked as expired. A date. Nothing expires the quote automatically; sales operations presses Expired when it has passed.

### Totals — What the customer is asked to pay — the lines' subtotal, the discount, tax, and the grand total.
- **Subtotal**, Computed (read only), read only, Computed on screen, not stored: the total of Line Total over its Quote Line Item rows. — The line items added up, before discount and tax. Check it against the lines before asking for approval. The screen adds up the line totals as you view the quote; it is not stored, so there is nothing to type.
- **Discount Percent**, Amount — The discount agreed across the whole quote, as a percentage from 0 to 100. Above 15 it asks for an approval task, above 40 it is refused at the next save, and it does not change the grand total.
- **Discount Amount**, Amount — The discount in money, where it was agreed as an amount rather than a percentage. This is the figure the grand total subtracts, so enter it whenever a discount applies, matching the percentage.
- **Tax Amount**, Amount — Tax on the discounted subtotal. Use the rate that applies where the customer is billed. Type it in, because no tax rate is held and nothing works it out. It is added to the grand total.
- **Grand Total**, Computed (read only), read only, Computed on screen, not stored: = @subtotal@ - coalesce(@discount_amount@, 0) + coalesce(@tax_amount@, 0) — What the customer will actually pay: the line items, less the discount, plus tax. The screen calculates it from the lines, the discount amount and the tax; it is not stored.

### Approval — Who signed off a discount beyond a rep's authority, when, and on what grounds.
- **Approved By Id**, Lookup, points at User — The manager who approved this quote's discount. Empty until one does. It records who accepted responsibility for the price offered. Nothing fills it, so record the approving manager here after approval.
- **Approved At**, Date and time — When approval was given. A quote presented to a customer should carry an approval date before the presentation. Pressing Approved stamps it for you. It stays empty on quotes that were never approved.
- **Approval Notes**, Long text — What the approver said — the conditions, or why they refused. The person who raised the quote reads it to know what to change. Explain any discount here when you submit the quote, so the manager can judge it.

### Progress — When this quote reached each status, stamped by the application as the record moves; the status itself is shown in the header.
- **Rejected At**, Date and time — When this quote moved to rejected. Stamped by the application when the move is made; nobody types it. It shows the latest time a manager rejected the quote, and helps you see how long revisions take.
- **Draft At**, Date and time — When this quote moved to draft. Stamped by the application when the move is made; nobody types it. It is the latest time the quote was sent back to draft, after a rejection, a renegotiation or a reopening.
- **Presented At**, Date and time — When this quote moved to presented. Stamped by the application when the move is made; nobody types it. Use it to follow up: a quote presented long ago with no answer is worth chasing before it expires.
- **Expired At**, Date and time — When this quote moved to expired. Stamped by the application when the move is made; nobody types it. It is stamped when sales operations presses Expired, and shows how long the offer stood.
- **Accepted At**, Date and time — When this quote moved to accepted. Stamped by the application when the move is made; nobody types it. It is the date the customer's acceptance was recorded, which is when the price became agreed.

### Other — Fields the model did not place in a section.
- **Status**, Choice, required, one of Draft, In review, Approved, Rejected, Presented, Accepted, Expired — Where this quote is — draft, waiting for approval, sent, accepted, rejected. It starts at draft and reads in review, approved, rejected, presented, accepted or expired. Only the action buttons change it.

## Related records
- Belongs to one Account.
- Belongs to one Opportunity.
- Has many Quote Line Item records.
- Has many Contract records.
- Belongs to one User.

## How to move a Quote on: its buttons
A Quote starts at Draft and is final at Accepted or Expired. Open the record and press one of its buttons; you see the ones you may press.

- **In review** (submit for approval): moves it from Draft to In review. Pressed by Account Executive, Sales Rep.
- **Approved** (approve): moves it from In review to Approved. Pressed by Sales Manager.
- **Rejected** (reject): moves it from In review to Rejected. Pressed by Sales Manager.
- **Draft** (revise): moves it from Rejected to Draft. Pressed by Account Executive, Sales Rep.
- **Presented** (present): moves it from Approved to Presented. Pressed by Account Executive, Sales Rep.
- **Expired** (lapse): moves it from Approved to Expired. Pressed by Sales Ops.
- **Accepted** (accept): moves it from Presented to Accepted. Pressed by Account Executive, Sales Rep.
- **Draft** (renegotiate): moves it from Presented to Draft. Pressed by Account Executive, Sales Rep.
- **Expired** (lapse): moves it from Presented to Expired. Pressed by Sales Ops.
- **Draft** (reopen): moves it from Accepted to Draft. Pressed by Sales Manager.
- **Draft** (reopen): moves it from Expired to Draft. Pressed by Sales Manager.

## What can refuse a change
- Rule Quote Discount Approval, on beforeUpdate (UPDATE).
When a change is refused, the application says why.

## Who may read it
Account Executive, Sales Manager, Sales Ops, Sales Rep, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Ask for one by its name.
- Report: Quotes presented and not answered
- Report: Quotes waiting on an approver
- Report: Discount exposure by tier
- Report: Quotes by status
- Report: Quote lifecycle
- Report: Total subtotal by status
- Report: Quotes — register
- Report: Quote lifecycle — QuoteApproval
- Report: Quotes — measures
- Report: Quotes per account
- Report: Quotes per opportunity
- Report: Quote Line Items per quote
- …and 10 more; search by name.
