# Sla Policy

How quickly cases must be answered and resolved for a given tier of customer. It is maintained by the service manager, one for each customer tier, and an account that names it has its cases measured against these response and resolution times. Changing a policy changes what is promised to every account that names it, so agree it first.

## Finding one
A Sla Policy is known by **Name**. Ask to find Sla Policy and give that value, then open the match.

## The form
Opened in the **Sla Policy** window, on the **Sla Policy** tab.

### Policy — The support promise, the account tier it is sold to, and whether it is still offered.
- **Name**, Text, required — What this policy is called when an account or a case is assigned to it.
- **Tier**, Choice, required, one of Standard, Premium, Enterprise, Platinum — The customer tier this policy is written for. Accounts of that tier are the ones that should name this policy.
- **Is Active**, Yes / No, required — Clear this to retire a policy without disturbing the cases already measured against it.

### Targets — How fast a case must be answered and resolved, and whether the clock stops outside office hours.
- **First Response Minutes**, Whole number, required — How long a customer may wait to hear from a person, in minutes.
- **Resolution Hours**, Whole number, required — How long they may wait for the problem to be fixed, in hours.
- **Business Hours Only**, Yes / No, required — Set when the clock stops overnight and at weekends. It changes what a due time means, so tell the customer which applies.

## Related records
- Has many Account records.
- Has many Support Case records.

## Who may read it
Support Agent, Support Manager, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Ask for one by its name.
- Report: Sla Policies by tier
- Report: Total first response minutes by tier
- Report: Average first response minutes per month
- Report: Sla Policies — register
- Report: Sla Policies — measures
- Report: Accounts per sla policy
- Report: Support Cases per sla policy
- Chart (pie): Sla Policies by tier
- Chart (bar): Total first response minutes by tier
- Chart (line): Average first response minutes per month
- Chart (line): Sla Policies created per month
- Chart (bar): Accounts per sla policy
- …and 1 more; search by name.
