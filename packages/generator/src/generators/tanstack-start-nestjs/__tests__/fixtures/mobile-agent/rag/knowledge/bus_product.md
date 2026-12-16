# Product

Something you sell, with a list price. Products are what line items point at.

## Finding one
A Product is known by **Name** (`name`). Search with `search_records` (recordType `bus_product`) using that value, then open the match with `get_record` (object `bus_product` and the id the search returned).
If more than one record matches, list them by that value and ask which one is meant. Never guess an id.

## The form
Opened in the **Product Catalogue** window, on the **Product Catalogue** tab.

### Product — What is sold, the code it is ordered by, its product family, and whether it can still be quoted.
- **Name** (`name`), Text, required — The product's name as it appears on a quote.
- **Product Code** (`product_code`), Text, required, unique — Your own catalogue code for this product. Unique, and what an order refers to.
- **Family** (`family`), Choice, required, one of `platform`, `add_on`, `professional_services`, `support_plan`, `training` — The group this product belongs to, for reporting and for the product picker.
- **Is Active** (`is_active`), Yes / No, required — Clear this to stop the product being added to new quotes without disturbing the ones it is already on.
- **Description** (`description`), Long text — What it is and what it includes, in the words a customer would read.

### Price — What the product lists at, what it costs to deliver, and how often it is billed.
- **List Price** (`list_price`), Amount, required — The published price before any discount.
- **Unit Cost** (`unit_cost`), Amount — What it costs you, which is what makes margin calculable.
- **Billing Frequency** (`billing_frequency`), Text — How often this is charged — once, monthly, annually.

### Other fields
- **Id** (`id`), Identifier, unique

## Related records
- Has many Opportunity Line Item records.
- Has many Quote Line Item records.

## Who may read it
Account Executive, Sales Manager, Sales Ops, Sales Rep, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Find one by name with `search_reports`, then open it with `open_report`.
- Report: Products by family
- Report: Total list price by family
- Report: Average list price per month
- Report: Products — register
- Report: Products — measures
- Report: Opportunity Line Items per product
- Report: Quote Line Items per product
- Chart (pie): Products by family
- Chart (bar): Total list price by family
- Chart (line): Average list price per month
- Chart (line): Products created per month
- Chart (bar): Opportunity Line Items per product
- …and 1 more; search by name.
