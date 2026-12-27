# Team

A group of users under one manager, carrying a shared quota. Teams are how sales targets roll up. Create one when a manager takes on a group who are measured together, name the manager who reviews its pipeline, and set the region and annual quota that the team answers for. One record is one team, such as a regional sales group or a support desk. A team has no status buttons and stays editable. People are attached to it from their own user records, territories can be grouped under it, and it holds no deals or cases itself. Only sales managers and sales operations can see this window. Its annual quota is a target for comparison and is not calculated from anything.

## Finding one
A Team is known by **Name**. Ask to find Team and give that value, then open the match.

## The form
Opened in the **Team** window, on the **Team** tab.

### Team — The selling group, who leads it, and the target its members' quotas roll up to.
- **Name**, Text, required — What this team is called on reports and in the team picker. Use a short, distinct name such as North Europe Enterprise. It is required, and two teams with similar names are easy to confuse when assigning people.
- **Manager**, Lookup, points at another record (see Related records) — The user who runs this team and reviews its pipeline. That manager is who the team’s pipeline reviews and quota questions go to. Choose an existing person from the staff directory. It records who leads the team and gives that person no extra permissions.
- **Region**, Text — The part of the world this team sells into. Reports group results by it, so write the same region name consistently across teams. Free text such as Europe or Latin America. Leave it empty only for a team that serves every region.
- **Quota Annual**, Amount — The team's combined annual target. Its members' quotas should add up to about this. Enter a plain yearly amount. The application does not add up the members' quotas, so revise this figure by hand when people join or leave.
- **Is Active**, Yes / No, required — Clear this to retire a team without losing the history of who was in it. A retired team no longer appears in the ordinary list or the team chooser. Move its members to another team at the same time so that they are not left pointing at it.

## Related records
- Has many User records.
- Has many Territory records.

## Who may read it
Sales Manager, Sales Ops, and the Administrator. Other people do not see it at all.

## Reports and charts about it
On the reporting platform. Ask for one by its name.
- Report: Pipeline coverage by team
- Report: Average quota annual per month (Team)
- Report: The ten largest teams by quota annual
- Report: Teams: the most common region
- Report: Teams — register
- Report: Teams — measures
- Report: Users per team
- Chart (bar): Pipeline coverage by team
- Chart (line): Average quota annual per month (Team)
- Chart (bar): The ten largest teams by quota annual
- Chart (bar): Teams: the most common region
- Chart (line): Teams created per month
- …and 1 more; search by name.
