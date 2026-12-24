# Account

A company you sell to or support. Almost everything else in this application hangs off an account.

## Finding one
An Account is known by **Name**. Ask to find Account and give that value, then open the match.

## The form
Opened in the **Account** window, on the **Account** tab.

### Account — The customer organisation, the number it is known by, where it stands, and who owns the relationship.
- **Name**, Text, required — The company's name as it should appear on a contract or an invoice.
- **Account Number**, Text, unique — Your own reference for this customer. Unique, and usually the key that matches your finance system.
- **Account Type**, Choice, required, one of Prospect, Customer, Partner, Reseller, Former customer — What this company is to you — a customer, a prospect, a partner.
- **Owner**, Lookup, required, points at User — The user accountable for this relationship.
- **Territory**, Lookup, points at Territory — The territory this account is covered by, and so which team works it.

### Company profile — What kind of business this is and how big — what segmentation, tiering and routing read.
- **Industry**, Choice, one of Technology, Financial services, Healthcare, Manufacturing, Retail, Public sector, Energy, Education, Other — The sector this company trades in, used for segmentation and reporting.
- **Tier**, Choice, one of Strategic, Enterprise, Mid market, Smb — The service level this account is entitled to. It decides which SLA its cases are measured against.
- **Employee Count**, Whole number — Roughly how many people work here. Used to size the account and to pick a territory.
- **Annual Revenue**, Amount — The company's own annual turnover, not what they spend with you.
- **Website**, Web address — The company's public website.
- **Phone**, Telephone — The main switchboard number.

### Billing address — Where invoices are sent; it must match what the customer's accounts payable expects.
- **Billing Street**, Text — Street address for invoicing.
- **Billing City**, Text — City for invoicing.
- **Billing Postal Code**, Text — Postal or ZIP code for invoicing.
- **Billing Country**, Text — Country for invoicing, which may decide tax treatment.

### Service — The support terms the account is entitled to and how healthy the relationship currently looks.
- **Sla Policy**, Lookup, points at Sla Policy — The response and resolution times this account's support cases are held to.
- **Health Score**, Whole number — A 0-100 read on how well this relationship is going. Maintained by the account team.

### Other — Fields the model did not place in a section.
- **Status**, Choice, required, one of Active, On hold, Churned — Whether this account is live, on hold, or closed.

## Related records
- Belongs to one Territory.
- Belongs to one Sla Policy.
- Has many Contact records.
- Has many Opportunity records.
- Has many Quote records.
- Has many Contract records.
- Has many Support Case records.
- Has many Activity records.
- Belongs to one User.

## How to move an Account on: its buttons
An Account starts at Active and is final at Churned. Open the record and press one of its buttons; you see the ones you may press.

- **On hold** (place on hold): moves it from Active to On hold. Pressed by Account Executive, Marketing Manager, Sales Manager, Sales Ops, Sales Rep, Support Agent, Support Manager.
- **Active** (release hold): moves it from On hold to Active. Pressed by Account Executive, Marketing Manager, Sales Manager, Sales Ops, Sales Rep, Support Agent, Support Manager.
- **Churned** (mark churned): moves it from Active to Churned. Pressed by Account Executive, Marketing Manager, Sales Manager, Sales Ops, Sales Rep, Support Agent, Support Manager.
- **Churned** (mark churned): moves it from On hold to Churned. Pressed by Account Executive, Marketing Manager, Sales Manager, Sales Ops, Sales Rep, Support Agent, Support Manager.
- **Active** (win back): moves it from Churned to Active. Pressed by Account Executive, Marketing Manager, Sales Manager, Sales Ops, Sales Rep, Support Agent, Support Manager.
- **Draft** (reopen): moves it from Churned to Draft. Pressed by the administrator.

## Who may read it
Account Executive, Marketing Manager, Sales Manager, Sales Ops, Sales Rep, Support Agent, Support Manager, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Ask for one by its name.
- Report: Deals closing this month
- Report: Accounts at risk
- Report: Quotes presented and not answered
- Report: Renewals due next quarter
- Report: Deals that have slipped their close date
- Report: Quotes waiting on an approver
- Report: Accounts with nobody to call
- Report: Opportunities with no products
- Report: Discount exposure by tier
- Report: Accounts per territory
- Report: Escalated cases still open
- Report: Contracts expiring in 90 days
- …and 62 more; search by name.
