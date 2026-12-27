# Activity

A call, a meeting, an email or a task, attached to whatever it was about. The history of a relationship is its activities. Log one as soon as a call or meeting happens or a task is agreed, link it to the account, contact, deal, contract or case it concerns, and move it with the In progress, Completed and Cancelled buttons. A new activity starts as planned. In progress marks it being done, Completed records it done and stamps the time, and Cancelled drops it; completed and cancelled activities are locked. Sales, marketing and support roles can all log and move them. It is not a reminder: nothing sends a notice when it falls due.

## Finding one
An Activity is known by **Subject**. Ask to find Activity and give that value, then open the match.

## The form
Opened in the **Activity** window, on the **Activity** tab.

### Activity — What was done or has to be done, how urgent it is, and whose it is.
- **Activity Type**, Choice, required, one of Call, Email, Meeting, Task, Note, Demo — What happened — a call, a meeting, an email, a task. Reports count the effort on a customer by these types. It is required. Choose call, email, meeting, task, note or demo; a note or an email has no duration box.
- **Subject**, Text, required — The activity in one line, as it reads on a timeline. Someone reading the history should understand it without opening the record. It is required, and some activities are created by the application with their own subject, such as a renewal review.
- **Priority**, Choice, required, one of Low, Medium, High, Urgent — How urgent it is, for the person whose list it is on. It is required. Choose low, medium, high or urgent; tasks raised by escalation are urgent, and approvals and kickoff meetings are high.
- **Owner**, Lookup, required, points at User — The user who did it, or has to. It appears in that person’s list of work to do until it is completed. It is required. Tasks raised by the application take the owner of the record that raised them.
- **Description**, Long text — What was said, agreed or found out. Note commitments made by either side so they are not forgotten. On tasks created by the application it holds the approval level, escalation tier or onboarding level.

### Timing — When it is due, when it was done, and how long it took.
- **Due At**, Date and time — When it has to happen by. Set it for every planned task so that overdue work shows up. A date and time. Nothing warns you when it passes, so sort your list by it to find what is overdue.
- **Completed At**, Date and time — When it actually did. It puts the activity in its true place on the customer’s timeline. Pressing Completed stamps it for you, so there is no need to type it.
- **Duration Minutes**, Whole number — How long it took, for calls and meetings. It shows how much time a customer actually takes. A whole number of minutes. The box is hidden for notes and emails.

### Related to — The records this activity is about; it appears on the timeline of each one set here.
- **Account**, Lookup, points at Account — The company this activity was about. Link it so the whole team sees the contact in the account’s history. Set it whenever the work concerns one company, including tasks on its deals or cases.
- **Contact**, Lookup, points at Contact — The person it involved. Leave it empty for internal work that involved nobody at the customer. Choose a person who works at the account you chose, so that their own history shows the conversation too.
- **Lead**, Lookup, points at Lead — The lead it was about, before there is an account. Choose a lead only while the enquiry has not yet been converted. Conversion does not move these activities to the new account, so look on the lead for the earlier history.
- **Opportunity**, Lookup, points at Opportunity — The deal it moved forward. The deal’s history then shows what was done to win it. Meetings created when a deal is won or a contract enters its renewal window are linked here.
- **Support Case**, Lookup, points at Support Case — The case it was part of handling. Link calls and emails about a problem so the next agent can read them. The escalation task raised for a critical case is linked to that case automatically.
- **Contract**, Lookup, points at Contract — The agreement it concerned. Use it for renewal meetings and contractual queries. Every activity linked here is deleted when the contract moves to Expiring, so copy anything you need to keep.

### Other — Fields the model did not place in a section.
- **Status**, Choice, required, one of Planned, In progress, Completed, Cancelled — Whether this is still to do, in hand, or done. The In progress, Completed and Cancelled buttons move it from one value to the next. It reads planned, in progress, completed or cancelled, and a new activity starts as planned.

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
