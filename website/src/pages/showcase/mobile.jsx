import Showcase, { Fig, Phones, Section } from "../../showcase/Showcase";

export default function Mobile() {
  return (
    <Showcase
      page="mobile"
      title={"Phone app"}
      description={"The phone app AppWithAI generates: look up records, take the next step and read reports on the go."}
      eyebrow={"Product 4 of 4"}
      heading={"The same business, on the phone"}
      lede={"People sign in with their application account. You decide which screens and reports are offered on phones. For this hospital we chose what a shift needs away from a desk: patients, appointments, admissions, beds and wards, doctors, orders, results, nursing observations, medicines, ambulance trips and housekeeping."}
    >
<Section title={"Start"} lede={"Sign in once, then tap a question or type one."}>
<Phones>
<Fig img="m-signin" w={600} h={1022} title={"Sign in"} text={""} phone />
<Fig img="m-home" w={600} h={1022} title={"Ready questions"} text={""} phone />
<Fig img="m-records" w={600} h={1022} title={"What can I see?"} text={"Only what your role allows."} phone />
</Phones>
</Section>
<Section title={"Look things up"} lede={"Answers come from the live system."}>
<Phones>
<Fig img="m-appointments" w={600} h={1022} title={"Appointments"} text={""} phone />
<Fig img="m-beds" w={600} h={1022} title={"Beds"} text={""} phone />
<Fig img="m-admissions" w={600} h={1022} title={"Admissions"} text={""} phone />
<Fig img="m-patient" w={600} h={1022} title={"Find a patient"} text={"by name."} phone />
</Phones>
</Section>
<Section title={"Act"} lede={"Take the next step, change a record or add one. Only a person can save, by tapping."}>
<Phones>
<Fig img="m-record" w={600} h={1022} title={"Next step"} text={""} phone />
<Fig img="m-edit" w={600} h={1022} title={"Edit"} text={""} phone />
<Fig img="m-new" w={600} h={1022} title={"New"} text={""} phone />
</Phones>
</Section>
<Section title={"Read reports"}>
<Phones>
<Fig img="m-reports" w={600} h={1022} title={"Which reports?"} text={""} phone />
<Fig img="m-report" w={600} h={1022} title={"Find one"} text={""} phone />
<Fig img="m-report-open" w={600} h={1022} title={"Read it"} text={""} phone />
</Phones>
</Section>
    </Showcase>
  );
}
