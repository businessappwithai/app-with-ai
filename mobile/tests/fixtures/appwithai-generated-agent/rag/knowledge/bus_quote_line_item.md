# Quote Line Item

One product on one quote, priced, in the order it appears on the document.

## Finding one
A Quote Line Item is known by **Quote** (`quote_id`) and **Product** (`product_id`). Search with `search_records` (recordType `bus_quote_line_item`) using that value, then open the match with `get_record` (object `bus_quote_line_item` and the id the search returned).
If more than one record matches, list them by that value and ask which one is meant. Never guess an id.

## The form
Opened in the **Quote** window, on the **Quote Line Item** tab.

### Line — Which product this line prices and where it sits on the printed quote.
- **Quote** (`quote_id`), Lookup, required, points at Quote — The quote this line appears on.
- **Sort Order** (`sort_order`), Whole number — Where this line sits on the printed quote.
- **Product** (`product_id`), Lookup, required, points at Product — What is being quoted on this line.

### Pricing — How many, at what price and discount, and what the line adds to the quote's subtotal.
- **Quantity** (`quantity`), Amount, required — How many.
- **Unit Price** (`unit_price`), Amount, required — The price for one, before any discount on this line.
- **Discount Percent** (`discount_percent`), Amount — The discount applied to this line, as a percentage.
- **Line Total** (`line_total`), Amount, required — Quantity times unit price, less the discount. Calculated — do not type into it.

### Other fields
- **Id** (`id`), Identifier, unique

## Related records
- Belongs to one Product.
- Belongs to one Quote.

## Who may read it
Account Executive, Sales Manager, Sales Ops, Sales Rep, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Find one by name with `search_reports`, then open it with `open_report`.
- Report: Average quantity per month (Quote Line Item)
- Report: Average unit price per month (Quote Line Item)
- Report: Average discount percent per month (Quote Line Item)
- Report: Quote Line Items — register
- Report: Quote Line Items — measures
- Report: Quote Line Items per product
- Report: Quote Line Items per quote
- Chart (line): Average quantity per month (Quote Line Item)
- Chart (line): Average unit price per month (Quote Line Item)
- Chart (line): Average discount percent per month (Quote Line Item)
- Chart (line): Quote Line Items created per month
- Chart (bar): Quote Line Items per product
- …and 1 more; search by name.
