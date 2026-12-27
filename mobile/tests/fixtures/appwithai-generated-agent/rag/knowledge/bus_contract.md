# Contract

The signed commitment that follows an accepted quote — a term, an annual value and a renewal date. It is drafted automatically when an opportunity is closed won, or written by hand, goes to In approval for signature, becomes Active once counter signed, and is later renewed, expired or terminated. The renewal date and notice period on it tell the owner when the customer has to be approached again. A new contract starts as a draft. Sales managers and sales operations edit it, and account executives can read it. Entering the renewal window deletes every activity linked to the contract, then raises a renewal opportunity and a review meeting. Terminated and expired contracts are locked. It is not the quote: the prices stay on the quote.

## Finding one
A Contract is known by **Contract Number**. Ask to find Contract and give that value, then open the match.

## The form
Opened in the **Contract** window, on the **Contract** tab.

### Contract — The agreement, the account it binds, the quote it came from, and who manages it.
- **Contract Number**, Text, unique — The reference this agreement is known by. Unique. Quote it in correspondence about renewal or termination. Nothing generates it, including on contracts drafted when a deal is won, so type it before sending for signature. Duplicates are refused.
- **Account**, Lookup, required, points at Account — The company that signed. The customer’s commitments and renewals are followed under this account. It is required. A contract drafted from a won deal takes the deal's account. Renewals and commitments are followed there.
- **Quote**, Lookup, points at Quote — The accepted quote this contract was written from. It shows the prices and lines the customer agreed to. It is optional, and a contract drafted from a won deal leaves it empty, so choose the accepted quote yourself.
- **Owner**, Lookup, required, points at another record (see Related records) — The user accountable for this agreement and its renewal. That person is expected to start the renewal conversation in good time. It is required. The renewal opportunity and review meeting created in the renewal window are assigned to them.

### Term — When the contract runs and what it is worth a year — what revenue recognition reads.
- **Start Date**, Date — The day the term begins. The term and the renewal notice are counted from it. It is not filled for you, even on a drafted contract. Enter the date written in the signed agreement.
- **End Date**, Date — The day the term ends, and so the day the renewal conversation is already late. Nothing moves the contract when this date passes; sales operations presses Expiring in good time. A renewal opportunity takes it as its expected close date.
- **Term Months**, Whole number, required — How long the term runs, in months. Make it agree with the start and end dates. It is required. A contract drafted from a won deal gets 36, 24 or 12 months according to the deal's size.
- **Annual Value**, Amount, required — What this agreement is worth per year. The renewal book is the sum of these. It is required, in one agreed currency. A drafted contract takes the won deal's full amount, so correct it when the term is longer than one year.

### Renewal — Whether the contract renews itself and how much notice either side must give to stop it.
- **Auto Renew**, Yes / No, required — Set when the term rolls over unless someone cancels it. Check it early, because it decides whether silence renews or ends the agreement. It starts unticked, and ticking it shows the renewal notice days box, which must then be filled.
- **Renewal Notice Days**, Whole number — How many days' notice either side must give. It decides when the renewal work has to start. A whole number of days, shown and required only when the contract renews automatically. Compare it with the end date to decide when to press Expiring.

### Signature — Who signed and when; record both before pressing Active.
- **Signed By Id**, Lookup, points at User — The user who countersigned on your side. It names who bound your company to the terms. Choose them from the staff directory when the signed copy is received; no button fills it.
- **Signed At**, Date and time — When it was signed. Record the date on the signed document, not the date it was filed. Enter it before pressing Active, since the button records only its own time and does not set this.

### Progress — When this contract reached each status, stamped by the application as the record moves; the status itself is shown in the header.
- **In Approval At**, Date and time — When this contract moved to in approval. Stamped by the application when the move is made; nobody types it. Use it to chase signatures that have been waiting a long time.
- **Draft At**, Date and time — When this contract moved to draft. Stamped by the application when the move is made; nobody types it. It is filled only when a contract is returned to draft or reopened, not when it is first created.
- **Active At**, Date and time — When this contract moved to active. Stamped by the application when the move is made; nobody types it. It is the latest time the Active button was pressed, or the renewed contract made active again.
- **Terminated At**, Date and time — When this contract moved to terminated. Stamped by the application when the move is made; nobody types it. Use it in churn reviews to see when agreements were ended early, and by which date revenue stops.
- **Renewed At**, Date and time — When this contract moved to renewed. Stamped by the application when the move is made; nobody types it. It shows the latest renewal, which counts towards the retention of this customer.
- **Expired At**, Date and time — When this contract moved to expired. Stamped by the application when the move is made; nobody types it. It is stamped when sales operations presses Expired, showing that the agreement ran out without renewal.

### Other — Fields the model did not place in a section.
- **Status**, Choice, required, one of Draft, In approval, Active, Expiring, Renewed, Expired, Terminated — Where the agreement is — drafted, out for signature, active, expired. Only the buttons on the contract change it, in the order the lifecycle allows. It reads draft, in approval, active, expiring, renewed, expired or terminated, and a new contract starts as draft.

## Related records
- Belongs to one Account.
- Belongs to one Quote.
- Has many Activity records.
- Belongs to one User.

## How to move a Contract on: its buttons
A Contract starts at Draft and is final at Expired or Terminated. Open the record and press one of its buttons; you see the ones you may press.

- **In approval** (submit for signature): moves it from Draft to In approval. Pressed by Sales Manager, Sales Ops.
- **Draft** (return for edit): moves it from In approval to Draft. Pressed by Sales Manager, Sales Ops.
- **Active** (counter signed): moves it from In approval to Active. Pressed by Sales Manager, Sales Ops.
- **Expiring** (enter renewal window): moves it from Active to Expiring. Pressed by Sales Ops.
- **Terminated** (terminate): moves it from Active to Terminated. Pressed by Sales Manager.
- **Renewed** (renew): moves it from Expiring to Renewed. Pressed by Sales Ops.
- **Expired** (lapse): moves it from Expiring to Expired. Pressed by Sales Ops.
- **Terminated** (terminate): moves it from Expiring to Terminated. Pressed by Sales Manager.
- **Active** (activate renewal): moves it from Renewed to Active. Pressed by Sales Ops.
- **Draft** (reopen): moves it from Expired to Draft. Pressed by Sales Manager.
- **Draft** (reopen): moves it from Terminated to Draft. Pressed by Sales Manager.

## What can refuse a change
- Rule Renewal Risk, on beforeUpdate (UPDATE).
When a change is refused, the application says why.

## Who may read it
Account Executive, Sales Manager, Sales Ops, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Ask for one by its name.
- Report: Renewals due next quarter
- Report: Contracts expiring in 90 days
- Report: Contracts by status
- Report: Contract lifecycle
- Report: Total term months by status
- Report: Contracts — register
- Report: Contract lifecycle — ContractLifecycle
- Report: Contracts — measures
- Report: Contracts per account
- Report: Contracts per quote
- Report: Activities per contract
- Chart (bar): Contracts by status
- …and 6 more; search by name.
