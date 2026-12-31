# Opportunity Line Item

One product on one opportunity, priced. The opportunity's amount should equal what these add up to, but nothing copies the total across. Each line names a product with its quantity, price and discount, and the lines together are the value of the deal, so keep them in step with what the customer is actually being offered. Change lines only while the deal is open, because the lock on a won or lost opportunity does not extend to its lines. Lines have no status of their own, and they are reached through the deal rather than the menu. Sales reps and account executives typically add them.

## Finding one
An Opportunity Line Item is known by **Opportunity** and **Product**. Ask to find Opportunity Line Item and give that value, then open the match.

## The form
Opened in the **Opportunity** window, on the **Opportunity Line Item** tab.

### Line — Which product this line of the deal is for, in the words the buyer will read.
- **Opportunity**, Lookup, required, points at Opportunity — The deal this line belongs to. A line exists only inside its deal and is added from there. It is required and is filled from the deal you have open when you press New.
- **Product**, Lookup, required, points at Product — What is being sold on this line. Choose it from the catalogue so sales of each product can be counted. It is required. Only products in the catalogue can be picked, so add a missing product there first.
- **Line Description**, Text — Anything about this line the product name does not say. Scope, options or delivery notes that the customer was told belong here. Keep it short and in the customer's words.

### Pricing — How many, at what price and discount, and what the line adds to the deal's amount.
- **Quantity**, Amount, required — How many. The line total is this number multiplied by the unit price, less discount. It is required. A decimal is allowed, for example days of professional services or a number of seats.
- **Unit Price**, Amount, required — The price for one, before any discount on this line. Start from the product’s list price and change it only for what was agreed. It is required. Enter it in the currency of the deal; nothing copies it from the product for you.
- **Discount Percent**, Amount — The discount applied to this line, as a percentage. Leave it empty when the customer pays the unit price in full. Enter a number such as 10 for ten percent.
- **Line Total**, Computed (read only), read only, Worked out on screen, not stored: Quantity × Unit Price × (100 - Discount Percent) ÷ 100, rounded to 2 decimal places. — Quantity times unit price, less the discount. Calculated — do not type into it. The screen works it out as you type and it is not stored, so use it to check the line before adjusting the deal's amount.

## Related records
- Belongs to one Opportunity.
- Belongs to one Product.

## Who may read it
Account Executive, Sales Manager, Sales Ops, Sales Rep, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Ask for one by its name.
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
