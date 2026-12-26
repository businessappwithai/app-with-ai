# Contact

A person at an account. Contacts are who you talk to; accounts are who you invoice. Add one the first time somebody is named in a conversation, a lead conversion or a support request, and press Inactive, Bounced or Do not contact when they leave, mail comes back or they opt out, so colleagues know not to reach them. A contact starts as active and can be opened only by sales, marketing and support roles. The buttons record what became of the person: Inactive when they have moved on, Bounced when mail comes back, Do not contact when they ask for silence, and Active to restore one. Inactive and Do not contact records are locked.

## Finding one
A Contact is known by **First Name** and **Last Name**. Ask to find Contact and give that value, then open the match.

## The form
Opened in the **Contact** window, on the **Contact** tab.

### Person — Who the person is, which account they work for, and their role there.
- **First Name**, Text, required — Given name, as you would address them. It opens emails and letters, so spell it the way the person does. It is required, and a lead conversion copies it from the lead, so check it after converting.
- **Last Name**, Text, required — Family name, as it appears on correspondence. Search by it before adding someone, to avoid recording the same person twice. It is required. Enter it without titles, and use it together with the email address to spot a person who is already recorded.
- **Account**, Lookup, points at Account — The company this person works for. Leave empty only for a contact you have not placed yet. Search the accounts by name and pick the right one, creating the account first when the company is new, so that the person appears in its history.
- **Is Primary**, Yes / No, required — Set on the one contact who is your main relationship at this account. Only one person should carry it, and the application does not enforce that, so untick the previous main contact when you change it.
- **Job Title**, Text — Their role at the company, which is how you judge whether they can sign. Write it as the person gives it, such as Head of Procurement. A lead conversion copies it from the lead, so update it when the person is promoted.
- **Department**, Text — The part of the business they sit in. It shows whether you are dealing with the buyer, the user or finance. Free text such as Finance, IT or Operations, written consistently.

### Reaching them — The channels sales and support use — the email is where every notification goes.
- **Email**, Email address, required, unique — Their work address. It must be unique — two records for one person is how a relationship gets lost. It is required. A lead conversion copies the lead's address here, and the conversion fails if another contact already has it.
- **Phone**, Telephone — Desk or switchboard number. Use the mobile field for a personal handset. Include the country code, and leave it empty when you only have a general switchboard already held on the account.
- **Mobile**, Telephone — Mobile number, where they have given you one. Do not call it when the contact is marked as do not call. Include the country code. The do not call mark is advice to people; the application does not stop anyone dialling.

### Consent — What the person has said they do not want; campaigns and dialers must honour both before contacting them.
- **Email Opt Out**, Yes / No, required — Set when they have asked not to receive marketing email. Campaigns must respect it. Tick it as soon as they ask. It is a consent record for people to honour, because it does not itself remove them from any campaign list.
- **Do Not Call**, Yes / No, required — Set when they have asked not to be telephoned. Respect it the same way. Tick it on request, and check it before every call. Nothing else reads it, so the protection depends on staff looking.

### Ownership — Whether the contact is current, who looks after them, and where they first came from.
- **Owner**, Lookup, required, points at User — The user who looks after this person. Reassign it when responsibility changes so follow-ups do not go to the wrong person. It is required. A lead conversion gives the contact the lead's owner, after which you can change it to whoever now manages the relationship.
- **Lead Source**, Choice, one of Web, Inbound call, Referral, Event, Partner, Outbound, Advertisement — Where this person first came from. Marketing reads it to see which activities bring in real relationships. Choose web, inbound call, referral, event, partner, outbound or advertisement. A lead conversion copies it from the lead.

### Other — Fields the model did not place in a section.
- **Status**, Choice, required, one of Active, Inactive, Bounced, Do not contact — Whether this is a live contact, or someone who has moved on. It reads active, inactive, bounced or do not contact. A new contact starts active, and only the action buttons change it, so it cannot be typed.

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
