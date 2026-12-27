# User

A member of staff, such as a rep, a manager or a support agent, as the business records know them. Accounts, deals, cases and other records name one as their owner. Add one when a person joins and has to be named on records, give them the role that matches their job and a team, and deactivate rather than remove them when they leave so the records they owned keep their history. One record is one person in the staff directory, not a sign-in account: creating it here gives nobody access, and the role chosen on it grants no permission. Sign-in accounts and their roles are managed separately by an administrator. A person has no status buttons; the record stays editable.

## Finding one
An User is known by **First Name** and **Last Name**. Ask to find User and give that value, then open the match.

## The form
Opened in the **User** window, on the **User** tab.

### Person — Who this user is and how colleagues reach them — the name on every record they own.
- **First Name**, Text, required — Given name, as it should appear on screen and in email. Colleagues and customers see it wherever this person is named as the owner of a record. Spell it the way the person writes it. It is required, and lists and lookups that name an owner are built partly from it.
- **Last Name**, Text, required — Family name, as it should appear on screen and in email. Lists of users and owner lookups are searched and sorted by it. It is required. Enter the family name alone, without titles or initials, so that the directory sorts people consistently and owner lookups find them.
- **Email**, Email address, required, unique — The person's work email address. No two users may share one. Type the full address, such as a company mailbox. Colleagues use it to identify the person, and a save with an address already in the directory is refused.
- **Phone**, Telephone — A direct number for this user, for colleagues rather than customers. Keep it current so a teammate can reach the owner of an urgent deal or case. Include the country code so that the number works from anywhere.
- **Job Title**, Text — The title shown on this user's profile. Presentation only — it grants nothing. Use the wording on the person's contract or business card, such as Senior Account Executive, so that colleagues know what to ask them for.
- **Role**, Choice, required, one of Sales rep, Account executive, Sales manager, Sales ops, Marketing manager, Support agent, Support manager, Administrator — The job this person holds in the business, chosen from the list of roles. Choose the job that matches what the person does, such as sales rep or support manager. It is a description for the directory and reports, and changing it does not change what anyone may open or do.

### Team and target — Where the user sits in the sales organisation and what they are measured against
- **Team**, Lookup, points at Team — The team this user belongs to, and whose quota their numbers roll up into. Pick the team from the list, which holds the teams already created. Leave it empty for staff who sit outside the sales and service teams, and move it when the person transfers so that reports by team stay right.
- **Quota Annual**, Amount — This user's own annual target, in the reporting currency. Leave it empty for people who do not sell, such as support agents. Enter a plain amount for one year. It is shown beside the person for comparison with the deals they close, and nothing adds it up into the team target.
- **Is Active**, Yes / No, required — Clear this instead of deleting a user who has left — their records keep their owner. An inactive person drops out of the ordinary list and therefore out of the choosers, while accounts, deals and cases that already name them are not altered.
- **Last Login**, Date and time — When this person last signed in, as a date and time. The application does not fill this box for you, so it is often empty. Do not rely on it to decide whether an account is still in use.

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
