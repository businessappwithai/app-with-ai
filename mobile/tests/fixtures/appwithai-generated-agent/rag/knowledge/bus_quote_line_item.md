# Quote Line Item

One product on one quote, priced, in the order it appears on the document. Each line states a product, quantity, unit price and discount in the order the customer reads them, and these lines are what the manager judges when approving the quote. A line cannot stand alone, so it is always reached through the quote it belongs to.

## Finding one
A Quote Line Item is known by **Quote** and **Product**. Ask to find Quote Line Item and give that value, then open the match.

## The form
Opened in the **Quote** window, on the **Quote Line Item** tab.

### Line — Which product this line prices and where it sits on the printed quote.
- **Quote**, Lookup, required, points at Quote — The quote this line appears on. A line is added and read only as part of its quote.
- **Sort Order**, Whole number — Where this line sits on the printed quote. Smaller numbers appear first when the lines are listed.
- **Product**, Lookup, required, points at Product — What is being quoted on this line. The product comes from the catalogue, so retired products should not be offered.

### Pricing — How many, at what price and discount, and what the line adds to the quote's subtotal.
- **Quantity**, Amount, required — How many. The customer checks this figure first, so match it to what was discussed.
- **Unit Price**, Amount, required — The price for one, before any discount on this line. Take it from the catalogue price unless another figure was agreed.
- **Discount Percent**, Amount — The discount applied to this line, as a percentage. The approving manager weighs it, so record any reason in the approval notes.
- **Line Total**, Computed (read only), read only, Computed on screen, not stored: = round(@quantity@ * @unit_price@ * (100 - coalesce(@discount_percent@, 0)) / 100, 2) — Quantity times unit price, less the discount. Calculated — do not type into it.

## Related records
- Belongs to one Product.
- Belongs to one Quote.

## Who may read it
Account Executive, Sales Manager, Sales Ops, Sales Rep, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Ask for one by its name.
- Report: Quotes presented and not answered
- Report: Quotes waiting on an approver
- Report: Total subtotal by status
- Report: Average quantity per month (Quote Line Item)
- Report: Average unit price per month (Quote Line Item)
- Report: Average discount percent per month (Quote Line Item)
- Report: Quote Line Items — register
- Report: Quote Line Items — measures
- Report: Quote Line Items per product
- Report: Quote Line Items per quote
- Chart (bar): Total subtotal by status
- Chart (line): Average quantity per month (Quote Line Item)
- …and 5 more; search by name.
