import Showcase, { Fig, Grid, Section } from "../../showcase/Showcase";

export default function Reporting() {
  return (
    <Showcase
      page="reporting"
      title={"Enterprise reporting"}
      description={"The reporting tool AppWithAI sets up beside your application, with dashboards, reports and charts already filled."}
      eyebrow={"Product 2 of 4"}
      heading={"An enterprise reporting tool, already filled in"}
      lede={"It reads the application’s own database, so there is nothing to copy across. It has its own sign-in and its own permissions."}
    >
<Section title={"Ready on the first day"} lede={"For the hospital example it arrived with 931 reports, 791 charts and 301 dashboards."}>
<Grid>
<Fig img="rep-home" w={1600} h={1000} title={"Home"} text={""} />
<Fig img="rep-dashboards" w={1600} h={1000} title={"Dashboards"} text={"written for each role."} />
</Grid>
</Section>
<Section title={"Dashboards by role"} lede={"A bed manager, a doctor and a facility manager each get their own view."}>
<Grid>
<Fig img="rep-dash-bed" w={1600} h={1000} title={"Bed manager"} text={""} />
<Fig img="rep-dash-doctor" w={1600} h={1000} title={"Doctor"} text={""} />
<Fig img="rep-dash-facility" w={1600} h={1000} title={"Facility manager"} text={""} />
</Grid>
</Section>
<Section title={"Reports and charts"} lede={"Open one, refresh it, export it or share it."}>
<Grid>
<Fig img="rep-report-appt" w={1600} h={1000} title={"A register report"} text={""} />
<Fig img="rep-reports" w={1600} h={1000} title={"All reports"} text={""} />
<Fig img="rep-chart-beds" w={1600} h={1000} title={"Beds by status"} text={""} />
<Fig img="rep-chart-dept" w={1600} h={1000} title={"Admissions by department"} text={""} />
<Fig img="rep-charts" w={1600} h={1000} title={"All charts"} text={"with a switch to offer each on the phone."} />
</Grid>
</Section>
<Section title={"Build your own"} lede={"Analysts can write queries, save them and turn them into reports. Questions can also be asked in plain English, with a language model configured."}>
<Grid>
<Fig img="rep-sql" w={1600} h={1000} title={"Query editor"} text={"with its result."} />
<Fig img="rep-queries" w={1600} h={1000} title={"Saved queries"} text={""} />
<Fig img="rep-nl" w={1600} h={1000} title={"Ask in plain English"} text={""} />
<Fig img="rep-jobs" w={1600} h={1000} title={"Scheduled jobs"} text={"run reports on a timetable."} />
</Grid>
</Section>
<Section title={"Controlled access"} lede={"The roles you described are carried over."}>
<Grid>
<Fig img="rep-users" w={1600} h={1000} title={"Users"} text={""} />
<Fig img="rep-roles" w={1600} h={1000} title={"Roles"} text={""} />
<Fig img="rep-datasources" w={1600} h={1000} title={"Data source"} text={"is the application’s own database."} />
</Grid>
</Section>
    </Showcase>
  );
}
