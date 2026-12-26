# Lead

An unqualified enquiry that has not been connected to an account yet. A lead is either converted into an account, a contact and an opportunity, or disqualified. Record one for every new enquiry, work it with the engage, nurture and qualify buttons, and finish it by converting it or disqualifying it with a reason, after which it is locked.

## Finding one
A Lead is known by **First Name** and **Last Name**. Ask to find Lead and give that value, then open the match.

## The form
Opened in the **Lead** window, on the **Lead** tab.

### Lead — The person who showed interest and how to get back to them.
- **First Name**, Text, required — Given name, as supplied on the enquiry. Correct the spelling before converting, because it is carried into the contact.
- **Last Name**, Text, required — Family name, as supplied on the enquiry. It identifies the enquiry in the list and becomes the contact’s family name on conversion.
- **Email**, Email address, required — The address the enquiry came from, and the one you will reply to.
- **Phone**, Telephone — A number to call them back on. A lead with a number can be qualified in one conversation.
- **Job Title**, Text — Their stated role, which is most of what decides whether this lead is worth working.

### Company — The business behind the lead — what decides whether it is worth a sales rep's time.
- **Company Name**, Text, required — The company they said they were from. It becomes the account name on conversion.
- **Industry**, Choice, one of Technology, Financial services, Healthcare, Manufacturing, Retail, Public sector, Energy, Education, Other — The sector their company trades in. Use the same wording as on accounts so conversion keeps reports consistent.
- **Employee Count**, Whole number — Roughly how big their company is. Feeds the score. An estimate is better than leaving it empty when the figure is not public.
- **Annual Revenue**, Amount — Their company's turnover, where you know it. Feeds the score. A larger turnover usually justifies more effort from sales.

### Qualification — Where the lead stands, who is working it, how warm it is, and which campaign produced it.
- **Owner**, Lookup, required, points at User — The user working this lead. Assign it early, because an unowned enquiry tends to go cold.
- **Rating**, Choice, one of Hot, Warm, Cold — A quick judgement of quality. The scoring rule sets it; you may override it.
- **Score**, Whole number — A 0-100 fit score the scoring rule calculates from title, size and source. Do not type into it.
- **Lead Source**, Choice, required, one of Web, Inbound call, Referral, Event, Partner, Outbound, Advertisement — How this lead reached you — a campaign, a referral, the website.
- **Campaign**, Lookup, points at Campaign — The campaign that produced this lead, so its cost can be measured against what it generated.

### Outcome — How the lead ended — converted into an account and opportunity, or ruled out and why.
- **Converted At**, Date and time — When this lead became an account. Set by the conversion process, not by hand.
- **Disqualification Reason**, Text — Why this lead was dropped. Required when you disqualify one, and it is what makes the report worth reading.

### Progress — When this lead reached each status, stamped by the application as the record moves; the status itself is shown in the header.
- **Working At**, Date and time — When this lead moved to working. Stamped by the application when the move is made; nobody types it.
- **Nurturing At**, Date and time — When this lead moved to nurturing. Stamped by the application when the move is made; nobody types it.
- **Qualified At**, Date and time — When this lead moved to qualified. Stamped by the application when the move is made; nobody types it.
- **Disqualified At**, Date and time — When this lead moved to disqualified. Stamped by the application when the move is made; nobody types it.

### Other — Fields the model did not place in a section.
- **Status**, Choice, required, one of New, Working, Nurturing, Qualified, Converted, Disqualified — Where this lead has got to, from new through to converted or disqualified.

## Related records
- Has many Campaign Member records.
- Has many Activity records.
- Belongs to one Campaign.
- Belongs to one User.

## How to move a Lead on: its buttons
A Lead starts at New and is final at Converted or Disqualified. Open the record and press one of its buttons; you see the ones you may press.

- **Working** (engage): moves it from New to Working. Pressed by Account Executive, Sales Manager, Sales Rep.
- **Nurturing** (nurture): moves it from Working to Nurturing. Pressed by Account Executive, Sales Manager, Sales Rep.
- **Working** (re engage): moves it from Nurturing to Working. Pressed by Account Executive, Sales Manager, Sales Rep.
- **Qualified** (qualify): moves it from Working to Qualified. Pressed by Account Executive, Sales Manager, Sales Rep.
- **Working** (return to working): moves it from Qualified to Working. Pressed by Account Executive, Sales Manager, Sales Rep.
- **Converted** (convert): moves it from Qualified to Converted. Pressed by Account Executive, Sales Manager.
- **Disqualified** (disqualify): moves it from Working to Disqualified. Pressed by Sales Manager, Sales Rep.
- **Disqualified** (disqualify): moves it from Nurturing to Disqualified. Pressed by Sales Manager, Sales Rep.
- **Disqualified** (reject): moves it from New to Disqualified. Pressed by Sales Manager, Sales Rep.
- **Draft** (reopen): moves it from Converted to Draft. Pressed by Sales Manager.
- **Draft** (reopen): moves it from Disqualified to Draft. Pressed by Sales Manager.

## What can refuse a change
- Rule Lead Scoring, on beforeCreate (CREATE).
- Rule Lead Routing, on afterCreate (CREATE).
- Rule Lead Qualification, on beforeUpdate (UPDATE).
When a change is refused, the application says why.

## Who may read it
Account Executive, Marketing Manager, Sales Manager, Sales Ops, Sales Rep, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Ask for one by its name.
- Report: New leads nobody has worked
- Report: Lead quality by source
- Report: Records with no owner
- Report: Leads by status
- Report: Leads by industry
- Report: Lead lifecycle
- Report: Campaign Members per lead
- Report: Leads — register
- Report: Lead lifecycle — LeadLifecycle
- Report: Leads — measures
- Report: Activities per lead
- Report: Leads per campaign
- …and 8 more; search by name.
