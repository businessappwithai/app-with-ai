# crm — record types

Every record type this application keeps. Read one type's skill with `read_skill` (its object) before working with it: how its records are named, its form, its buttons and the reports about it.

| Object | Label | Group | Named by | What it is |
|---|---|---|---|---|
| `bus_account` | Account | Accounts and Contacts | `name` | A company you sell to or support. Almost everything else in this application hangs off an account. |
| `bus_activity` | Activity | Activities | `subject` | A call, a meeting, an email or a task, attached to whatever it was about. The history of a relationship is its activities. |
| `bus_campaign` | Campaign | Demand Generation | `name` | A marketing programme with a budget and a window, run to generate leads. |
| `bus_campaign_member` | Campaign Member | People and Teams | `campaign_id`, `lead_id` | One person on one campaign's target list, and whether they responded. |
| `bus_contact` | Contact | Accounts and Contacts | `first_name`, `last_name` | A person at an account. Contacts are who you talk to; accounts are who you invoice. |
| `bus_contract` | Contract | Quotes and Contracts | `contract_number` | The signed commitment that follows an accepted quote — a term, an annual value and a renewal date. |
| `bus_lead` | Lead | Demand Generation | `first_name`, `last_name` | An unqualified enquiry that has not been connected to an account yet. A lead is either converted into an account, a contact and an opportuni |
| `bus_opportunity` | Opportunity | Sales Pipeline | `name` | A deal in progress against an account, with an amount, a stage and a close date. The pipeline is the sum of these. |
| `bus_opportunity_line_item` | Opportunity Line Item | People and Teams | `opportunity_id`, `product_id` | One product on one opportunity, priced. The opportunity's amount is what these add up to. |
| `bus_product` | Product | Sales Pipeline | `name` | Something you sell, with a list price. Products are what line items point at. |
| `bus_quote` | Quote | Quotes and Contracts | `name` | A priced, versioned offer to an account for one opportunity. A quote is what gets approved and sent. |
| `bus_quote_line_item` | Quote Line Item | People and Teams | `quote_id`, `product_id` | One product on one quote, priced, in the order it appears on the document. |
| `bus_sla_policy` | Sla Policy | Customer Service | `name` | How quickly cases must be answered and resolved for a given tier of customer. |
| `bus_support_case` | Support Case | Customer Service | `subject` | A customer problem, from the moment it arrives to the moment it is resolved, measured against an SLA. |
| `bus_team` | Team | People and Teams | `name` | A group of users under one manager, carrying a shared quota. Teams are how sales targets roll up. |
| `bus_territory` | Territory | Accounts and Contacts | `name` | A slice of the market — a region, a country, a company-size band — that accounts are assigned to. |
| `bus_user` | User | People and Teams | `first_name`, `last_name` | Someone who signs in and does the work — a rep, a manager, an agent. Every business record names one as its owner. |
