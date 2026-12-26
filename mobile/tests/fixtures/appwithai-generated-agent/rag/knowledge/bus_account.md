# Account

A company you sell to or support. Almost everything else in this application hangs off an account. One is created when a lead is converted or a company is first dealt with, and it moves between active, on hold and churned only by the buttons on the record. Its contacts, opportunities, contracts and support cases are all listed with it, which makes it the page to open before any conversation with the customer. A new account saved by hand starts as active. The On hold button pauses business during a dispute, Churned records that the customer has left, and the Active button brings a churned or held account back. A churned account is locked against editing until it is moved back. An account is a company, not a person: people are its contacts.

## Finding one
An Account is known by **Name**. Ask to find Account and give that value, then open the match.

## The form
Opened in the **Account** window, on the **Account** tab.

### Account — The customer organisation, the number it is known by, where it stands, and who owns the relationship.
- **Name**, Text, required — The company's name as it should appear on a contract or an invoice. Use the registered company name without nicknames. It is required, and it is what people search by before creating anything for this customer.
- **Account Number**, Text, unique — Your own reference for this customer. Unique, and usually the key that matches your finance system. Nothing generates it, so type it yourself in your house style. Leave it empty until finance has issued one, and never reuse the number of another account.
- **Account Type**, Choice, required, one of Prospect, Customer, Partner, Reseller, Former customer — What this company is to you — a customer, a prospect, a partner. Choose prospect before the first sale, customer once they buy, partner or reseller for channel companies, and former customer after they stop. It is required and is not updated automatically when a deal is won.
- **Owner**, Lookup, required, points at User — The user accountable for this relationship. That person is expected to notice problems with the customer and act first. It is required. Pick the salesperson or account manager from the staff directory, and change it when responsibility moves to someone else.
- **Territory**, Lookup, points at Territory — The territory this account is covered by, and so which team works it. Pick one from the territory list, comparing its region and headcount band with this company. It is not assigned automatically.

### Company profile — What kind of business this is and how big, which is what segmentation and reporting use.
- **Industry**, Choice, one of Technology, Financial services, Healthcare, Manufacturing, Retail, Public sector, Energy, Education, Other — The sector this company trades in, used for segmentation and reporting. Use the same wording for companies in the same sector so that they group together. Choose the closest entry from the list, using Other only when none fits.
- **Tier**, Choice, one of Strategic, Enterprise, Mid market, Smb — How large or important a customer this is, from strategic down to small business. Choose strategic, enterprise, mid market or small business. A lead conversion fills it from the lead score; otherwise set it by hand and review it as the relationship grows.
- **Employee Count**, Whole number — Roughly how many people work here. Used to size the account and to pick a territory. Enter a whole number. A lead conversion copies it from the lead, and an estimate from a public source is better than nothing.
- **Annual Revenue**, Amount — The company's own annual turnover, not what they spend with you. It helps to judge how large the opportunity with this customer could be. Enter a plain yearly amount in one agreed currency, and leave it empty when you cannot find a reliable figure.
- **Website**, Web address — The company's public website. Sales staff use it to confirm the company before calling and to avoid duplicate accounts. Enter the full address including https so that it opens when clicked.
- **Phone**, Telephone — The main switchboard number. Record a person’s direct line on their contact instead of here. Include the country and area codes so that anyone on the team can dial it.

### Billing address — Where invoices are sent; it must match what the customer's accounts payable expects.
- **Billing Street**, Text — Street address for invoicing. It is printed on quotes and contracts, so copy it exactly from the customer. Include building and floor where the customer's finance team expects them. Update it when they move.
- **Billing City**, Text — City for invoicing. Together with the postal code it locates the customer on invoices and documents. Write it as the customer writes it on their own letterhead, without the postal code, which has its own box.
- **Billing Postal Code**, Text — Postal or ZIP code for invoicing. Enter it in the format the customer’s country uses. Invoices can be returned or delayed when it is wrong, so confirm it with the customer's accounts department before the first quote.
- **Billing Country**, Text — Country for invoicing, which may decide tax treatment. Check it before quoting, because it affects the tax and the currency discussed. Write the country name in full or use one convention throughout, so that reports by country add up.

### Service — The support terms the account is entitled to and how healthy the relationship currently looks.
- **Sla Policy**, Lookup, points at Sla Policy — The response and resolution times this account's support cases are held to. Choose the policy the customer has bought. Support staff read it when they open a case and choose the same policy there.
- **Health Score**, Whole number — A 0-100 read on how well this relationship is going. Maintained by the account team. Enter a whole number from 0 to 100, where higher is healthier. Nothing calculates it, so update it after reviews and serious cases.

### Other — Fields the model did not place in a section.
- **Status**, Choice, required, one of Active, On hold, Churned — Whether this account is active, on hold or churned. The buttons on the record change it, so it cannot be typed over in the form. It reads active, on hold or churned. A new account starts active, and every later change is made by a button.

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
