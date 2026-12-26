# Activity

A call, a meeting, an email or a task, attached to whatever it was about. The history of a relationship is its activities. Log one as soon as a call or meeting happens or a task is agreed, link it to the account, contact, deal, contract or case it concerns, and start, complete or cancel it by its buttons.

## Finding one
An Activity is known by **Subject**. Ask to find Activity and give that value, then open the match.

## The form
Opened in the **Activity** window, on the **Activity** tab.

### Activity — What was done or has to be done, how urgent it is, and whose it is.
- **Activity Type**, Choice, required, one of Call, Email, Meeting, Task, Note, Demo — What happened — a call, a meeting, an email, a task. Reports count the effort on a customer by these types.
- **Subject**, Text, required — The activity in one line, as it reads on a timeline. Someone reading the history should understand it without opening the record.
- **Priority**, Choice, required, one of Low, Medium, High, Urgent — How urgent it is, for the person whose list it is on.
- **Owner**, Lookup, required, points at User — The user who did it, or has to. It appears in that person’s list of work to do until it is completed.
- **Description**, Long text — What was said, agreed or found out. Note commitments made by either side so they are not forgotten.

### Timing — When it is due, when it was done, and how long it took.
- **Due At**, Date and time — When it has to happen by. Set it for every planned task so that overdue work shows up.
- **Completed At**, Date and time — When it actually did. It puts the activity in its true place on the customer’s timeline.
- **Duration Minutes**, Whole number — How long it took, for calls and meetings. It shows how much time a customer actually takes.

### Related to — The records this activity is about; it appears on the timeline of each one set here.
- **Account**, Lookup, points at Account — The company this activity was about. Link it so the whole team sees the contact in the account’s history.
- **Contact**, Lookup, points at Contact — The person it involved. Leave it empty for internal work that involved nobody at the customer.
- **Lead**, Lookup, points at Lead — The lead it was about, before there is an account. Choose a lead only while the enquiry has not yet been converted.
- **Opportunity**, Lookup, points at Opportunity — The deal it moved forward. The deal’s history then shows what was done to win it.
- **Support Case**, Lookup, points at Support Case — The case it was part of handling. Link calls and emails about a problem so the next agent can read them.
- **Contract**, Lookup, points at Contract — The agreement it concerned. Use it for renewal meetings and contractual queries.

### Other — Fields the model did not place in a section.
- **Status**, Choice, required, one of Planned, In progress, Completed, Cancelled — Whether this is still to do, in hand, or done. The start, complete and cancel buttons move it from one value to the next.

## Related records
- Belongs to one Account.
- Belongs to one Contact.
- Belongs to one Lead.
- Belongs to one Opportunity.
- Belongs to one Contract.
- Belongs to one Support Case.
- Belongs to one User.

## How to move an Activity on: its buttons
An Activity starts at Planned and is final at Completed or Cancelled. Open the record and press one of its buttons; you see the ones you may press.

- **In progress** (start): moves it from Planned to In progress. Pressed by Account Executive, Marketing Manager, Sales Manager, Sales Ops, Sales Rep, Support Agent, Support Manager.
- **Completed** (complete): moves it from Planned to Completed. Pressed by Account Executive, Marketing Manager, Sales Manager, Sales Ops, Sales Rep, Support Agent, Support Manager.
- **Cancelled** (cancel): moves it from Planned to Cancelled. Pressed by Account Executive, Marketing Manager, Sales Manager, Sales Ops, Sales Rep, Support Agent, Support Manager.
- **Completed** (complete): moves it from In progress to Completed. Pressed by Account Executive, Marketing Manager, Sales Manager, Sales Ops, Sales Rep, Support Agent, Support Manager.
- **Cancelled** (cancel): moves it from In progress to Cancelled. Pressed by Account Executive, Marketing Manager, Sales Manager, Sales Ops, Sales Rep, Support Agent, Support Manager.
- **Draft** (reopen): moves it from Completed to Draft. Pressed by the administrator.
- **Draft** (reopen): moves it from Cancelled to Draft. Pressed by the administrator.

## Who may read it
Account Executive, Marketing Manager, Sales Manager, Sales Ops, Sales Rep, Support Agent, Support Manager, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Ask for one by its name.
- Report: Overdue calls, tasks and meetings
- Report: Activities by status
- Report: Activities by priority
- Report: Activities by activity type
- Report: Activities created per month
- Report: How recently activities were changed
- Report: Activities by due at
- Report: Activities by completed at
- Report: Total duration minutes by status
- Report: Average duration minutes per month
- Report: The ten largest activities by duration minutes
- Report: Activities per account
- …and 31 more; search by name.
