import Showcase, { Fig, Grid, Section } from "../../showcase/Showcase";

export default function Chat() {
  return (
    <Showcase
      page="chat"
      title={"Chat assistant"}
      description={"A chat assistant that opens your application’s screens and reports inside the conversation."}
      eyebrow={"Product 3 of 4"}
      heading={"Ask for it, and work with it in the chat"}
      lede={"The assistant signs in as you and can reach only what you can. It opens the real screen or report inside the conversation, and you carry on working there. It is answered by the language model you configure, and its interface is built on CopilotKit’s open-source OpenBot."}
    >
<Section title={"Sign in with your application account"}>
<Grid>
<Fig img="c-signin" w={1600} h={1000} title={"Sign-in"} text={""} />
<Fig img="c-home" w={1600} h={1000} title={"Start a conversation"} text={""} />
</Grid>
</Section>
<Section title={"Ask for a screen"} lede={"No menus to learn."}>
<Grid>
<Fig img="c-appts" w={1600} h={1000} title={"The appointments list"} text={"is opened, and can be searched right there."} />
<Fig img="c-patient" w={1600} h={1000} title={"One patient’s record"} text={"found by name, with a note that other people share it."} />
<Fig img="c-new" w={1600} h={1000} title={"A new appointment"} text={"opens an empty form for you to fill in."} />
</Grid>
</Section>
<Section title={"Ask for a report or a chart"}>
<Grid>
<Fig img="c-report" w={1600} h={1000} title={"“Show me the Beds by status report.”"} text={""} />
<Fig img="c-dept" w={1600} h={1000} title={"“Show the chart Admissions per department.”"} text={""} />
<Fig img="c-bedchart" w={1600} h={1000} title={"“Show the chart Beds by status.”"} text={""} />
</Grid>
</Section>
<Section title={"Nothing changes until you say so"} lede={"When you ask the assistant to make a change, it proposes it on a card. It is saved only when you press Confirm."}>
<Grid>
<Fig img="c-change" w={1600} h={1000} title={"The proposal"} text={""} />
<Fig img="c-confirmed" w={1600} h={1000} title={"Confirmed and saved"} text={""} />
</Grid>
</Section>
    </Showcase>
  );
}
