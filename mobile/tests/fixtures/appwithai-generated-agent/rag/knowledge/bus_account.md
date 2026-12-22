# Account

A company you sell to or support. Almost everything else in this application hangs off an account.

## Finding one
A Account is known by **Name** (`name`). Search with `search_records` (recordType `bus_account`) using that value, then open the match with `get_record` (object `bus_account` and the id the search returned).
If more than one record matches, list them by that value and ask which one is meant. Never guess an id.

## The form
Opened in the **Account** window, on the **Account** tab.

### Account — The customer organisation, the number it is known by, where it stands, and who owns the relationship.
- **Name** (`name`), Text, required — The company's name as it should appear on a contract or an invoice.
- **Account Number** (`account_number`), Text, unique — Your own reference for this customer. Unique, and usually the key that matches your finance system.
- **Account Type** (`account_type`), Choice, required, one of `prospect`, `customer`, `partner`, `reseller`, `former_customer` — What this company is to you — a customer, a prospect, a partner.
- **Status** (`status`), Choice, required, one of `active`, `on_hold`, `churned` — Whether this account is live, on hold, or closed.
- **Owner** (`owner_id`), Lookup, required, points at User — The user accountable for this relationship.
- **Territory** (`territory_id`), Lookup, points at Territory — The territory this account is covered by, and so which team works it.

### Company profile — What kind of business this is and how big — what segmentation, tiering and routing read.
- **Industry** (`industry`), Choice, one of `technology`, `financial_services`, `healthcare`, `manufacturing`, `retail`, `public_sector`, `energy`, `education`, `other` — The sector this company trades in, used for segmentation and reporting.
- **Tier** (`tier`), Choice, one of `strategic`, `enterprise`, `mid_market`, `smb` — The service level this account is entitled to. It decides which SLA its cases are measured against.
- **Employee Count** (`employee_count`), Whole number — Roughly how many people work here. Used to size the account and to pick a territory.
- **Annual Revenue** (`annual_revenue`), Amount — The company's own annual turnover, not what they spend with you.
- **Website** (`website`), Web address — The company's public website.
- **Phone** (`phone`), Telephone — The main switchboard number.

### Billing address — Where invoices are sent; it must match what the customer's accounts payable expects.
- **Billing Street** (`billing_street`), Text — Street address for invoicing.
- **Billing City** (`billing_city`), Text — City for invoicing.
- **Billing Postal Code** (`billing_postal_code`), Text — Postal or ZIP code for invoicing.
- **Billing Country** (`billing_country`), Text — Country for invoicing, which may decide tax treatment.

### Service — The support terms the account is entitled to and how healthy the relationship currently looks.
- **Sla Policy** (`sla_policy_id`), Lookup, points at Sla Policy — The response and resolution times this account's support cases are held to.
- **Health Score** (`health_score`), Whole number — A 0-100 read on how well this relationship is going. Maintained by the account team.

### Other fields
- **Id** (`id`), Identifier, unique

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

## Who may read it
Account Executive, Marketing Manager, Sales Manager, Sales Ops, Sales Rep, Support Agent, Support Manager, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Find one by name with `search_reports`, then open it with `open_report`.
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
- …and 60 more; search by name.
