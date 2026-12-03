# Campaign Member

One person on one campaign's target list, and whether they responded.

## Finding one
A Campaign Member is known by **Campaign** (`campaign_id`) and **Lead** (`lead_id`). Search with `search_records` (recordType `bus_campaign_member`) using that value, then open the match with `get_record` (object `bus_campaign_member` and the id the search returned).
If more than one record matches, list them by that value and ask which one is meant. Never guess an id.

## The form
Opened in the **Campaign** window, on the **Campaign Member** tab.

### Member — Who was targeted by the campaign — a lead or a contact, never both.
- **Campaign** (`campaign_id`), Lookup, required, points at Campaign — The campaign this person was targeted by.
- **Lead** (`lead_id`), Lookup, points at Lead — The lead who was targeted, when the target was not yet a known contact.
- **Contact** (`contact_id`), Lookup, points at Contact — The contact who was targeted, when they were already known to you.

### Response — Whether and when the member answered, which is what the campaign's results are counted from.
- **Member Status** (`member_status`), Choice, required, one of `targeted`, `invited`, `registered`, `attended`, `responded`, `converted`, `unsubscribed` — Where this person got to in the campaign — sent, opened, responded.
- **Has Responded** (`has_responded`), Yes / No, required — Set once any response arrives, so response rates can be counted without reading dates.
- **Responded At** (`responded_at`), Date and time — When they responded. Empty until they do.

### Other fields
- **Id** (`id`), Identifier, unique

## Related records
- Belongs to one Contact.
- Belongs to one Lead.
- Belongs to one Campaign.

## Who may read it
Marketing Manager, Sales Ops, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Find one by name with `search_reports`, then open it with `open_report`.
- Report: Campaign response rate
- Report: Campaigns that spent and got nothing
- Report: Campaign Members by member status
- Report: Campaign Members per campaign
- Report: Campaign Members per lead
- Report: Campaign Members — register
- Report: Campaign Members per contact
- Chart (bar): Campaign response rate
- Chart (bar): Campaign Members by member status
- Chart (bar): Campaign Members per campaign
- Chart (bar): Campaign Members per lead
- Chart (line): Campaign Members created per month
- …and 1 more; search by name.
