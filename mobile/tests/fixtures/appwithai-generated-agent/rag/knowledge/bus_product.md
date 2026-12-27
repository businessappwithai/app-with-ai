# Product

Something you sell, with a list price. Products are what line items point at. The catalogue is the single source for what may be quoted, holding the code, family, list price, unit cost and billing frequency, and a product no longer sold is deactivated rather than deleted. Quote lines and opportunity lines both point to it, so its history of sales stays readable after it is withdrawn. A product has no status buttons. Sales roles maintain the catalogue, and its list price is a reference: nothing copies it onto a line, so the person adding a line types the unit price agreed.

## Finding one
A Product is known by **Name**. Ask to find Product and give that value, then open the match.

## The form
Opened in the **Product Catalogue** window, on the **Product Catalogue** tab.

### Product — What is sold, the code it is ordered by, its product family, and whether it can still be quoted.
- **Name**, Text, required — The product's name as it appears on a quote. Keep it the way customers know it, because they read it on the document. It is required. Quote lines refer to the product by this name.
- **Product Code**, Text, required, unique — Your own catalogue code for this product. Unique, and what an order refers to. It is required. Use your catalogue's numbering, and do not change it once quotes use the product.
- **Family**, Choice, required, one of Platform, Add on, Professional services, Support plan, Training — The group this product belongs to, for reporting and for the product picker. It is required. Choose platform, add-on, professional services, support plan or training, according to how the business reports its sales.
- **Is Active**, Yes / No, required — Clear this to stop the product being added to new quotes without disturbing the ones it is already on. An inactive product leaves the ordinary list and the choosers, so new lines cannot easily pick it, while existing lines keep it.
- **Description**, Long text — What it is and what it includes, in the words a customer would read. Include what is excluded, so that sales staff do not promise something the product does not do.

### Price — What the product lists at, what it costs to deliver, and how often it is billed.
- **List Price**, Amount, required — The published price before any discount. Discounts on quotes and deals are measured against it. It is required, in one agreed currency, and cannot be negative. Sales staff read it when pricing a line.
- **Unit Cost**, Amount — What it costs you, which is what makes margin calculable. Keep it up to date so discounts are not agreed below cost unnoticed. Leave it empty when the cost is not known.
- **Billing Frequency**, Text — How often this is charged — once, monthly, annually. It tells a reader whether the price recurs over the term of a contract. Write it consistently. Sales staff read it when pricing a subscription.

## Related records
- Has many Opportunity Line Item records.
- Has many Quote Line Item records.

## Who may read it
Account Executive, Sales Manager, Sales Ops, Sales Rep, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Ask for one by its name.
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
