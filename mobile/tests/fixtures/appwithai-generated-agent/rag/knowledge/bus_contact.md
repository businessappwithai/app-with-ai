# Contact

A person at an account. Contacts are who you talk to; accounts are who you invoice.

## Finding one
A Contact is known by **First Name** (`first_name`) and **Last Name** (`last_name`). Search with `search_records` (recordType `bus_contact`) using that value, then open the match with `get_record` (object `bus_contact` and the id the search returned).
If more than one record matches, list them by that value and ask which one is meant. Never guess an id.

## The form
Opened in the **Contact** window, on the **Contact** tab.

### Person — Who the person is, which account they work for, and their role there.
- **First Name** (`first_name`), Text, required — Given name, as you would address them.
- **Last Name** (`last_name`), Text, required — Family name, as it appears on correspondence.
- **Account** (`account_id`), Lookup, points at Account — The company this person works for. Leave empty only for a contact you have not placed yet.
- **Is Primary** (`is_primary`), Yes / No, required — Set on the one contact who is your main relationship at this account.
- **Job Title** (`job_title`), Text — Their role at the company, which is how you judge whether they can sign.
- **Department** (`department`), Text — The part of the business they sit in.

### Reaching them — The channels sales and support use — the email is where every notification goes.
- **Email** (`email`), Email address, required, unique — Their work address. It must be unique — two records for one person is how a relationship gets lost.
- **Phone** (`phone`), Telephone — Desk or switchboard number.
- **Mobile** (`mobile`), Telephone — Mobile number, where they have given you one.

### Consent — What the person has said they do not want; campaigns and dialers must honour both before contacting them.
- **Email Opt Out** (`email_opt_out`), Yes / No, required — Set when they have asked not to receive marketing email. Campaigns must respect it.
- **Do Not Call** (`do_not_call`), Yes / No, required — Set when they have asked not to be telephoned. Respect it the same way.

### Ownership — Whether the contact is current, who looks after them, and where they first came from.
- **Status** (`status`), Choice, required, one of `active`, `inactive`, `bounced`, `do_not_contact` — Whether this is a live contact, or someone who has moved on.
- **Owner** (`owner_id`), Lookup, required, points at User — The user who looks after this person.
- **Lead Source** (`lead_source`), Choice, one of `web`, `inbound_call`, `referral`, `event`, `partner`, `outbound`, `advertisement` — Where this person first came from.

### Other fields
- **Id** (`id`), Identifier, unique

## Related records
- Belongs to one Account.
- Has many Opportunity records.
- Has many Support Case records.
- Has many Campaign Member records.
- Has many Activity records.
- Belongs to one User.

## Who may read it
Account Executive, Marketing Manager, Sales Manager, Sales Ops, Sales Rep, Support Agent, Support Manager, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Find one by name with `search_reports`, then open it with `open_report`.
- Report: Accounts with nobody to call
- Report: Contacts by status
- Report: Contacts by lead source
- Report: Contacts created per month
- Report: How recently contacts were changed
- Report: Contacts: is primary
- Report: Contacts: email opt out
- Report: Contacts: do not call
- Report: Contacts per account
- Report: Contacts: the most common department
- Report: How complete contacts are
- Report: Activities per contact
- …and 20 more; search by name.
