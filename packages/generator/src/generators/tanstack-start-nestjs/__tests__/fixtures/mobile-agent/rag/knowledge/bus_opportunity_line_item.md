# Opportunity Line Item

One product on one opportunity, priced. The opportunity's amount is what these add up to.

## Finding one
A Opportunity Line Item is known by **Opportunity** (`opportunity_id`) and **Product** (`product_id`). Search with `search_records` (recordType `bus_opportunity_line_item`) using that value, then open the match with `get_record` (object `bus_opportunity_line_item` and the id the search returned).
If more than one record matches, list them by that value and ask which one is meant. Never guess an id.

## The form
Opened in the **Opportunity** window, on the **Opportunity Line Item** tab.

### Line — Which product this line of the deal is for, in the words the buyer will read.
- **Opportunity** (`opportunity_id`), Lookup, required, points at Opportunity — The deal this line belongs to.
- **Product** (`product_id`), Lookup, required, points at Product — What is being sold on this line.
- **Line Description** (`line_description`), Text — Anything about this line the product name does not say.

### Pricing — How many, at what price and discount, and what the line adds to the deal's amount.
- **Quantity** (`quantity`), Amount, required — How many.
- **Unit Price** (`unit_price`), Amount, required — The price for one, before any discount on this line.
- **Discount Percent** (`discount_percent`), Amount — The discount applied to this line, as a percentage.
- **Line Total** (`line_total`), Amount, required — Quantity times unit price, less the discount. Calculated — do not type into it.

### Other fields
- **Id** (`id`), Identifier, unique

## Related records
- Belongs to one Opportunity.
- Belongs to one Product.

## Who may read it
Account Executive, Sales Manager, Sales Ops, Sales Rep, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Find one by name with `search_reports`, then open it with `open_report`.
- Report: Opportunities with no products
- Report: Average quantity per month
- Report: The ten largest opportunity line items by quantity
- Report: Average unit price per month
- Report: Opportunity Line Items — register
- Report: Opportunity Line Items — measures
- Report: Opportunity Line Items per opportunity
- Report: Opportunity Line Items per product
- Chart (line): Average quantity per month
- Chart (bar): The ten largest opportunity line items by quantity
- Chart (line): Average unit price per month
- Chart (line): Opportunity Line Items created per month
- …and 2 more; search by name.
