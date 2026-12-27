# Lead

An unqualified enquiry that has not been connected to an account yet. A lead is either converted into an account, a contact and an opportunity, or disqualified. Record one for every new enquiry, work it with the Working, Nurturing and Qualified buttons, and finish it by qualifying it, which converts it, or by disqualifying it, after which it is locked. A new lead starts as new. Working shows someone is pursuing it, Nurturing parks it for later, and Qualified immediately creates an account, a primary contact and a first opportunity and leaves the lead converted. Disqualified closes it. Sales roles and marketing can see leads; support roles cannot.

## Finding one
A Lead is known by **First Name** and **Last Name**. Ask to find Lead and give that value, then open the match.

## The form
Opened in the **Lead** window, on the **Lead** tab.

### Lead — The person who showed interest and how to get back to them.
- **First Name**, Text, required — Given name, as supplied on the enquiry. Correct the spelling before converting, because it is carried into the contact. It is required, and after conversion it is what the new contact is called.
- **Last Name**, Text, required — Family name, as supplied on the enquiry. It identifies the enquiry in the list and becomes the contact’s family name on conversion. It is required. Enter the family name only.
- **Email**, Email address, required — The address the enquiry came from, and the one you will reply to. It is required. On conversion it becomes the contact's email, so conversion fails when a contact already uses this address.
- **Phone**, Telephone — A number to call them back on. A lead with a number can be qualified in one conversation. Include the country code. Conversion copies it to the new contact. Ask for it early.
- **Job Title**, Text — Their stated role, which is most of what decides whether this lead is worth working. Ask in the first conversation if the enquiry did not say. Conversion copies it to the contact.

### Company — The business behind the lead — what decides whether it is worth a sales rep's time.
- **Company Name**, Text, required — The company they said they were from. It becomes the account name on conversion. It is required. Check the spelling and search the accounts first, because conversion always creates a new account even if the company already exists.
- **Industry**, Choice, one of Technology, Financial services, Healthcare, Manufacturing, Retail, Public sector, Energy, Education, Other — The sector their company trades in. Use the same wording as on accounts so conversion keeps reports consistent. Choose from the list, or leave it empty when unknown. Conversion copies it to the new account.
- **Employee Count**, Whole number — Roughly how many people work at their company. An estimate is better than leaving it empty when the figure is not public. Enter a whole number. Conversion copies it to the account.
- **Annual Revenue**, Amount — Their company's yearly turnover, where you know it. A larger turnover usually justifies more effort from sales. Enter a plain yearly amount. Conversion copies it to the account, where it helps decide how much attention the customer gets.

### Qualification — Where the lead stands, who is working it, how warm it is, and which campaign produced it.
- **Owner**, Lookup, required, points at User — The user working this lead. Assign it early, because an unowned enquiry tends to go cold. It is required. The same person becomes owner of the account, contact and opportunity that conversion creates.
- **Rating**, Choice, one of Hot, Warm, Cold — A quick judgement of the quality of this lead: hot, warm or cold. Choose it yourself after the first conversation and revise it as you learn more. No rule sets it and nothing else depends on it.
- **Score**, Whole number — A fit score from 0 to 100 that sales staff enter by hand, because nothing calculates it. Conversion reads it: 85 or more makes a strategic account with a 250,000 opportunity, 70 enterprise with 120,000, 40 mid market with 45,000, and anything lower small business with 12,000.
- **Lead Source**, Choice, required, one of Web, Inbound call, Referral, Event, Partner, Outbound, Advertisement — How this lead reached you — a campaign, a referral, the website. It is required. Choose web, inbound call, referral, event, partner, outbound or advertisement, and conversion carries it to the contact and opportunity.
- **Campaign**, Lookup, points at Campaign — The campaign that produced this lead, so its cost can be measured against what it generated. Pick it from the campaigns, and leave it empty when no campaign caused the enquiry. Conversion copies it to the opportunity.

### Outcome — How the lead ended — converted into an account and opportunity, or ruled out and why.
- **Converted At**, Date and time — When this lead became an account. Set by the conversion process, not by hand. It stays empty on a lead that has not been converted. It is filled when you press Qualified, since the conversion runs at that moment.
- **Disqualification Reason**, Text — Why this lead was dropped, in a sentence that a colleague can understand later. The box appears on the form only once the lead is disqualified, when the record is already locked, so note the reason in an activity before pressing Disqualified.

### Progress — When this lead reached each status, stamped by the application as the record moves; the status itself is shown in the header.
- **Working At**, Date and time — When this lead moved to working. Stamped by the application when the move is made; nobody types it. It shows the most recent time someone pressed Working, and helps you see how long the lead has been in play.
- **Nurturing At**, Date and time — When this lead moved to nurturing. Stamped by the application when the move is made; nobody types it. It shows when the lead was last set aside with Nurturing, so you can judge when to return to it.
- **Qualified At**, Date and time — When this lead moved to qualified. Stamped by the application when the move is made; nobody types it. It is set when Qualified is pressed. Compare it with the date the lead was created to see how long qualification takes.
- **Disqualified At**, Date and time — When this lead moved to disqualified. Stamped by the application when the move is made; nobody types it. It records when the lead was ruled out, which reports use to see how quickly unsuitable enquiries are dropped.

### Other — Fields the model did not place in a section.
- **Status**, Choice, required, one of New, Working, Nurturing, Qualified, Converted, Disqualified — Where this lead has got to, from new through to converted or disqualified. A new lead starts as new, the buttons move it, and converted and disqualified leads are locked against editing until reopened by a sales manager.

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
