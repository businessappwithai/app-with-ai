# Campaign Member

One person on one campaign's target list, and whether they responded. It links one lead or one contact to one campaign, is added from the campaign when the target list is built, and records the date and status of any response so results can be measured. Without it a campaign has a budget but nobody whose reply can be counted.

## Finding one
A Campaign Member is known by **Campaign** and **Lead**. Ask to find Campaign Member and give that value, then open the match.

## The form
Opened in the **Campaign** window, on the **Campaign Member** tab.

### Member — Who was targeted by the campaign — a lead or a contact, never both.
- **Campaign**, Lookup, required, points at Campaign — The campaign this person was targeted by. The member is counted in that campaign’s responses.
- **Lead**, Lookup, points at Lead — The lead who was targeted, when the target was not yet a known contact.
- **Contact**, Lookup, points at Contact — The contact who was targeted, when they were already known to you.

### Response — Whether and when the member answered, which is what the campaign's results are counted from.
- **Member Status**, Choice, required, one of Targeted, Invited, Registered, Attended, Responded, Converted, Unsubscribed — Where this person got to in the campaign — sent, opened, responded.
- **Has Responded**, Yes / No, required — Set once any response arrives, so response rates can be counted without reading dates.
- **Responded At**, Date and time — When they responded. Empty until they do. Fill it on the day of the reply so response timing can be studied.

## Related records
- Belongs to one Contact.
- Belongs to one Lead.
- Belongs to one Campaign.

## Who may read it
Marketing Manager, Sales Ops, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Ask for one by its name.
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
