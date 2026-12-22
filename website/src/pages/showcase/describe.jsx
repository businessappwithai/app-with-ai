import Showcase, { Fig, Grid, Section } from "../../showcase/Showcase";

const MODEL = `%%enum AppointmentStatus: REQUESTED, SCHEDULED, CONFIRMED, CHECKED_IN, IN_CONSULTATION,
                         COMPLETED, CANCELLED, NO_SHOW, RESCHEDULED

%%entity APPOINTMENT mobile: true

stateDiagram-v2
    [*] --> REQUESTED
    REQUESTED --> SCHEDULED : schedule
    SCHEDULED --> CONFIRMED : confirm
    CONFIRMED --> CHECKED_IN : check_in
    CHECKED_IN --> IN_CONSULTATION : start_consultation
    IN_CONSULTATION --> COMPLETED : complete
    CONFIRMED --> NO_SHOW : mark_no_show`;

export default function Describe() {
  return (
    <Showcase
      page="describe"
      title={"What you provide"}
      description={"One plain-text description of a business is all AppWithAI needs. See what each part of it turns into."}
      eyebrow={"What you provide"}
      heading={"One description of the business"}
      lede={"You say what you keep track of, how those things relate, what happens to them, who may do what, and what you want to see reported. It is a text file that a business analyst can read. A language model can write the first draft with you, one decision at a time."}
    >
<Section title={"A few lines, and what they became"} lede={"This is a shortened extract from the hospital description. It names the states of an appointment and the steps between them."}>
<pre className="sc-code"><code>{MODEL}</code></pre><Grid>
<Fig img="app-record-appointment" w={1600} h={1000} title={"The steps became buttons."} text={"This appointment is checked in, so the only button offered is “In consultation”."} />
<Fig img="m-record" w={600} h={1022} title={"And the same on the phone."} text={""} phone />
</Grid>
</Section>
<Section title={"Each part of the description has a visible result"}>
<table className="sc-table"><thead><tr><th>You describe</th><th>You get</th></tr></thead><tbody><tr><td>The things you keep track of</td><td>A database, lists and forms</td></tr><tr><td>How they relate</td><td>Lookups, and related records on the same screen</td></tr><tr><td>The steps work goes through</td><td>Status, action buttons, and records that lock when finished</td></tr><tr><td>Your rules</td><td>Checks on every save, editable by an administrator</td></tr><tr><td>Who may do what</td><td>Roles that apply in the application, the reports, the chat and the phone</td></tr><tr><td>What you want to know</td><td>Reports, charts and dashboards</td></tr></tbody></table><Grid>
<Fig img="app-new-patient" w={1600} h={1000} title={"A form"} text={"laid out in the headed sections the description gives."} />
<Fig img="admin-rule" w={1600} h={1000} title={"A rule"} text={"drawn as a decision diagram an administrator can change."} />
</Grid>
</Section>
<Section title={"Change the description, generate again"} lede={"The description stays the source of truth, so the software can follow the business."}>
</Section>
    </Showcase>
  );
}
