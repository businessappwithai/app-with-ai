# User

Someone who signs in and does the work — a rep, a manager, an agent. Every business record names one as its owner. Add one when a person joins and needs to work in the application, give them the role that matches their job and a team, and deactivate rather than remove them when they leave so the records they owned keep their history.

## Finding one
An User is known by **First Name** and **Last Name**. Ask to find User and give that value, then open the match.

## The form
Opened in the **User** window, on the **User** tab.

### Person — Who this user is and how colleagues reach them — the name on every record they own.
- **First Name**, Text, required — Given name, as it should appear on screen and in email. Colleagues and customers see it wherever this person is named as the owner of a record.
- **Last Name**, Text, required — Family name, as it should appear on screen and in email. Lists of users and owner lookups are searched and sorted by it.
- **Email**, Email address, required, unique — The address this user signs in with. It must be unique across the application.
- **Phone**, Telephone — A direct number for this user, for colleagues rather than customers. Keep it current so a teammate can reach the owner of an urgent deal or case.
- **Job Title**, Text — The title shown on this user's profile. Presentation only — it grants nothing.
- **Role**, Choice, required, one of Sales rep, Account executive, Sales manager, Sales ops, Marketing manager, Support agent, Support manager, Administrator — What this user is allowed to do. The role decides which records they can see at all.

### Team and target — Where the user sits in the sales organisation and what they are measured against
- **Team**, Lookup, points at Team — The team this user belongs to, and whose quota their numbers roll up into.
- **Quota Annual**, Amount — This user's own annual target, in the reporting currency. Leave it empty for people who do not sell, such as support agents.
- **Is Active**, Yes / No, required — Clear this instead of deleting a user who has left — their records keep their owner.
- **Last Login**, Date and time — When this account last signed in. Set by the application, not by hand.

## Related records
- Belongs to one Team.
- Has many Territory records.
- Has many Account records.
- Has many Contact records.
- Has many Lead records.
- Has many Campaign records.
- Has many Opportunity records.
- Has many Quote records.
- Has many Contract records.
- Has many Support Case records.
- Has many Activity records.

## Who may read it
Sales Manager, Sales Ops, Support Manager, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Ask for one by its name.
- Report: Deals with no activity in 14 days
- Report: Overdue calls, tasks and meetings
- Report: Quota attainment by rep
- Report: Pipeline coverage by team
- Report: Deals that have slipped their close date
- Report: Median resolution hours by agent
- Report: Open work owned by deactivated users
- Report: Licensed users who have stopped signing in
- Report: Users by role
- Report: Total quota annual by role
- Report: Average quota annual per month
- Report: Users — register
- …and 12 more; search by name.
