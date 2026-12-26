# Support Case

A customer problem, from the moment it arrives to the moment it is resolved, measured against an SLA. It is opened when a customer reports a problem, then assigned, worked, escalated or put waiting on the customer, resolved and finally closed, each step by its own button. The times it records show whether the promised service level was kept for that customer.

## Finding one
A Support Case is known by **Subject**. Ask to find Support Case and give that value, then open the match.

## The form
Opened in the **Support Case** window, on the **Support Case** tab.

### Case — The number the customer quotes, where the case stands, and what is wrong in their words.
- **Case Number**, Text, unique — The reference the customer quotes when they chase. Unique. Give it to the customer in the first reply.
- **Subject**, Text, required — The problem in one line, as it reads in the queue. Write the symptom rather than a guess at the cause.
- **Description**, Long text — What happened, what they expected, and what they have already tried. Another agent should be able to take the case over from this text alone.

### Customer — Who raised the case and which account it is charged against.
- **Account**, Lookup, required, points at Account — The company reporting the problem. It decides which SLA applies. The case counts in that customer’s history when the relationship is reviewed.
- **Contact**, Lookup, points at Contact — The person who reported it, and who you will reply to. Choose someone from the same account as the case.

### Triage — What kind of problem it is, how urgent, how it arrived, and who is working it.
- **Case Type**, Choice, required, one of Question, Incident, Defect, Feature request, Billing — What kind of case this is — a question, an incident, a defect, a request.
- **Priority**, Choice, required, one of Low, Medium, High, Critical — How urgent it is. The triage rule sets it from type and account tier.
- **Origin**, Choice, required, one of Email, Phone, Web, Chat, Partner portal — How the case reached you — email, phone, the web, the partner portal.
- **Owner**, Lookup, required, points at another record (see Related records) — The agent handling it. An assigned case should have an owner before work starts.
- **Escalated By Id**, Lookup, points at User — The user who escalated this case, when one did. It tells whoever takes over whom to ask about why it was escalated.

### Service level — The response and resolution deadlines the account's SLA sets, and whether either was missed.
- **Sla Policy**, Lookup, points at Sla Policy — The response and resolution times this case is measured against. Normally it is the policy named on the customer’s account.
- **Is Sla Breached**, Yes / No, required — Set when a due time passed unmet. It is what breach reporting counts.
- **First Response Due At**, Date and time — When the customer must have heard from a person. Calculated from the SLA on arrival.
- **First Response At**, Date and time — When they actually did. Empty until someone replies. It is compared with the first response due time to judge the service level.
- **Resolution Due At**, Date and time — When the case must be resolved by, under the SLA. Agents work the queue in the order these times fall due.
- **Resolved At**, Date and time — When it actually was resolved. A time later than the due time means the service level was missed.

### Resolution — What fixed it and how the customer rated the outcome.
- **Resolution Notes**, Long text — What fixed it, in enough detail that the next person with this problem is helped.
- **Satisfaction Score**, Whole number — What the customer scored the handling, 1 to 5, after it closed.

### Progress — When this support case reached each status, stamped by the application as the record moves; the status itself is shown in the header.
- **Assigned At**, Date and time — When this support case moved to assigned. Stamped by the application when the move is made; nobody types it.
- **In Progress At**, Date and time — When this support case moved to in progress. Stamped by the application when the move is made; nobody types it.
- **Waiting On Customer At**, Date and time — When this support case moved to waiting on customer. Stamped by the application when the move is made; nobody types it.
- **Closed At**, Date and time — When this support case moved to closed. Stamped by the application when the move is made; nobody types it.

### Other — Fields the model did not place in a section.
- **Status**, Choice, required, one of New, Assigned, In progress, Waiting on customer, Escalated, Resolved, Closed — Where the case is, from new through to closed. The action buttons move it, and a finished case is locked against editing.

## Related records
- Belongs to one Sla Policy.
- Belongs to one Account.
- Belongs to one Contact.
- Has many Activity records.
- Belongs to one User.

## How to move a Support Case on: its buttons
A Support Case starts at New and is final at Closed. Open the record and press one of its buttons; you see the ones you may press.

- **Assigned** (assign): moves it from New to Assigned. Pressed by Support Manager.
- **In progress** (start work): moves it from Assigned to In progress. Pressed by Support Agent, Support Manager.
- **Waiting on customer** (request information): moves it from In progress to Waiting on customer. Pressed by Support Agent, Support Manager.
- **In progress** (customer responded): moves it from Waiting on customer to In progress. Pressed by Support Agent, Support Manager.
- **Escalated** (escalate): moves it from In progress to Escalated. Pressed by Support Manager.
- **In progress** (de escalate): moves it from Escalated to In progress. Pressed by Support Manager.
- **Resolved** (resolve): moves it from In progress to Resolved. Pressed by Support Agent, Support Manager.
- **In progress** (reopen): moves it from Resolved to In progress. Pressed by Support Agent, Support Manager.
- **Closed** (close): moves it from Resolved to Closed. Pressed by Support Agent, Support Manager.
- **Draft** (reopen): moves it from Closed to Draft. Pressed by Support Manager.

## What can refuse a change
- Rule Case Triage, on beforeCreate (CREATE).
When a change is refused, the application says why.

## Who may read it
Support Agent, Support Manager, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Ask for one by its name.
- Report: Cases past their first-response target
- Report: Open cases by priority
- Report: Cases waiting on a customer for over a week
- Report: Cases approaching their resolution deadline
- Report: SLA breaches by priority
- Report: Median resolution hours by agent
- Report: Satisfaction by case type
- Report: Escalated cases still open
- Report: Open work owned by deactivated users
- Report: Records with no owner
- Report: Support Cases by status
- Report: Support Cases by priority
- …and 24 more; search by name.
