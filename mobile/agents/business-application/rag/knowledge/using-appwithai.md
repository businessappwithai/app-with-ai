# Using the AppWithAI application from the assistant

## What the assistant can see

The assistant reads the AppWithAI application and Enterprise Reporting as you. It is given a
session for your own account, so it sees exactly the record types, records, reports and
dashboards you would see when signed in — no more. If you cannot open a record in the
application, the assistant cannot read it either.

## Record types and fields

A record type is what the application calls a kind of record, such as Fee Invoice or Account.
The names the assistant uses are the ones on the application's screens. To see what a record
type holds, ask "what fields does a fee invoice have?". Fields marked encrypted are never read,
and masked fields (card numbers, for example) are shown masked, as the list shows them.

## Finding records

Ask for a record type and what to look for: "find fee invoices for ACME". Ask "which invoices
are waiting for me?" for the records whose next step is yours. At most twenty records are
returned at a time; narrow the search if the one you want is not among them.

## Statuses and action buttons

A record moves through its statuses only by its action buttons, and only the people the
application allows may press each one. Open a record here and its card
shows the buttons you may press now; pressing one asks you to confirm. The assistant never presses
one, or changes a record, by itself.

## Reports and dashboards

Ask "is there a report on overdue invoices?" to find reports, charts and dashboards by name.
The assistant can run a report and read up to fifty of its rows; open the report in Enterprise
Reporting for the rest, for filters, or to export it.

## When the assistant cannot answer

If your sign-in has no verified e-mail address, or the application has no active account with
that address, the assistant cannot act as you and will say so. Ask your administrator to check
that your account in the application uses the same e-mail as your sign-in. When the device is
offline, the assistant answers only from what you looked up recently and says how old it is.
