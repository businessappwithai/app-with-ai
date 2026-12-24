# Contact

A person at an account. Contacts are who you talk to; accounts are who you invoice.

## Finding one
A Contact is known by **First Name** and **Last Name**. Ask to find Contact and give that value, then open the match.

## The form
Opened in the **Contact** window, on the **Contact** tab.

### Person — Who the person is, which account they work for, and their role there.
- **First Name**, Text, required — Given name, as you would address them.
- **Last Name**, Text, required — Family name, as it appears on correspondence.
- **Account**, Lookup, points at Account — The company this person works for. Leave empty only for a contact you have not placed yet.
- **Is Primary**, Yes / No, required — Set on the one contact who is your main relationship at this account.
- **Job Title**, Text — Their role at the company, which is how you judge whether they can sign.
- **Department**, Text — The part of the business they sit in.

### Reaching them — The channels sales and support use — the email is where every notification goes.
- **Email**, Email address, required, unique — Their work address. It must be unique — two records for one person is how a relationship gets lost.
- **Phone**, Telephone — Desk or switchboard number.
- **Mobile**, Telephone — Mobile number, where they have given you one.

### Consent — What the person has said they do not want; campaigns and dialers must honour both before contacting them.
- **Email Opt Out**, Yes / No, required — Set when they have asked not to receive marketing email. Campaigns must respect it.
- **Do Not Call**, Yes / No, required — Set when they have asked not to be telephoned. Respect it the same way.

### Ownership — Whether the contact is current, who looks after them, and where they first came from.
- **Owner**, Lookup, required, points at User — The user who looks after this person.
- **Lead Source**, Choice, one of Web, Inbound call, Referral, Event, Partner, Outbound, Advertisement — Where this person first came from.

### Other — Fields the model did not place in a section.
- **Status**, Choice, required, one of Active, Inactive, Bounced, Do not contact — Whether this is a live contact, or someone who has moved on.

## Related records
- Belongs to one Account.
- Has many Opportunity records.
- Has many Support Case records.
- Has many Campaign Member records.
- Has many Activity records.
- Belongs to one User.

## How to move a Contact on: its buttons
A Contact starts at Active and is final at Inactive or Do not contact. Open the record and press one of its buttons; you see the ones you may press.

- **Inactive** (mark left): moves it from Active to Inactive. Pressed by Account Executive, Marketing Manager, Sales Manager, Sales Ops, Sales Rep, Support Agent, Support Manager.
- **Bounced** (mark bounced): moves it from Active to Bounced. Pressed by Account Executive, Marketing Manager, Sales Manager, Sales Ops, Sales Rep, Support Agent, Support Manager.
- **Active** (correct email): moves it from Bounced to Active. Pressed by Account Executive, Marketing Manager, Sales Manager, Sales Ops, Sales Rep, Support Agent, Support Manager.
- **Inactive** (mark left): moves it from Bounced to Inactive. Pressed by Account Executive, Marketing Manager, Sales Manager, Sales Ops, Sales Rep, Support Agent, Support Manager.
- **Do not contact** (opt out): moves it from Active to Do not contact. Pressed by Account Executive, Marketing Manager, Sales Manager, Sales Ops, Sales Rep, Support Agent, Support Manager.
- **Do not contact** (opt out): moves it from Bounced to Do not contact. Pressed by Account Executive, Marketing Manager, Sales Manager, Sales Ops, Sales Rep, Support Agent, Support Manager.
- **Active** (reactivate): moves it from Inactive to Active. Pressed by Account Executive, Marketing Manager, Sales Manager, Sales Ops, Sales Rep, Support Agent, Support Manager.
- **Active** (opt in again): moves it from Do not contact to Active. Pressed by Account Executive, Marketing Manager, Sales Manager, Sales Ops, Sales Rep, Support Agent, Support Manager.
- **Draft** (reopen): moves it from Inactive to Draft. Pressed by the administrator.
- **Draft** (reopen): moves it from Do not contact to Draft. Pressed by the administrator.

## Who may read it
Account Executive, Marketing Manager, Sales Manager, Sales Ops, Sales Rep, Support Agent, Support Manager, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Ask for one by its name.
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
- …and 22 more; search by name.
