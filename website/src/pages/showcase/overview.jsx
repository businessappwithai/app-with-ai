import Showcase, { A, Fig, Grid, Phones, Section } from "../../showcase/Showcase";

export default function Overview() {
  return (
    <Showcase
      page="overview"
      title={"What can be built with AppWithAI"}
      description={"A picture tour of the software AppWithAI generates from one description of a business: application, reporting, chat assistant and phone app."}
      eyebrow={"What can be built with AppWithAI"}
      heading={"Describe your business once. Get four products."}
      lede={"We described a hospital: its patients, beds, bills, staff and the steps work goes through. From that one description AppWithAI generated the software below. A hospital is only the example. The same happens for a school, a shipping line or a dance studio."}
    >
<div className="sc-wrap"><Fig img="app-record-appointment" w={1600} h={1000} title={"A working application."} text={"An appointment, with its current status and the one step that comes next."} eager />
</div>
<div className="sc-wrap"><ul className="sc-stats"><li><b>88</b><span>kinds of record</span></li><li><b>931</b><span>reports</span></li><li><b>791</b><span>charts</span></li><li><b>301</b><span>dashboards</span></li><li><b>91</b><span>business rules</span></li><li><b>22</b><span>roles with their own access</span></li></ul></div>
<Section title={"1. The application your staff work in"} lede={"Lists, search, forms, approvals and administration, for every record you described."}>
<Grid>
<Fig img="app-dashboard-role" w={1600} h={1000} title={"Each person’s dashboard"} text={"shows the records their job touches."} />
<Fig img="app-list-patient" w={1600} h={1000} title={"Lists"} text={"with search, sorting and export."} />
</Grid>
<p><A to="showcase/application.html">See the application →</A></p></Section>
<Section title={"2. An enterprise reporting tool on the same data"} lede={"Dashboards, reports and charts are written for you, and new ones can be built."}>
<Grid>
<Fig img="rep-dash-bed" w={1600} h={1000} title={"A bed manager’s dashboard."} text={""} />
<Fig img="rep-chart-dept" w={1600} h={1000} title={"Admissions by department."} text={""} />
</Grid>
<p><A to="showcase/reporting.html">See the reporting tool →</A></p></Section>
<Section title={"3. A chat assistant"} lede={"Ask for a list, a record or a report in your own words. It opens inside the conversation."}>
<Grid>
<Fig img="c-appts" w={1600} h={1000} title={"“Show me the appointments list.”"} text={""} />
<Fig img="c-dept" w={1600} h={1000} title={"“Show the chart Admissions per department.”"} text={""} />
</Grid>
<p><A to="showcase/chat.html">See the chat assistant →</A></p></Section>
<Section title={"4. A phone app for people on the move"} lede={"Sign in with the same account. Look something up, take the next step, read a report."}>
<Phones>
<Fig img="m-home" w={600} h={1022} title={"Start"} text={"with questions ready to tap."} phone />
<Fig img="m-record" w={600} h={1022} title={"A record"} text={"and what you can do next."} phone />
<Fig img="m-report-open" w={600} h={1022} title={"A report"} text={"in your hand."} phone />
</Phones>
<p><A to="showcase/mobile.html">See the phone app →</A></p></Section>
    </Showcase>
  );
}
