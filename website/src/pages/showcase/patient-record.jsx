import Showcase from "../../showcase/Showcase";

const page = {
  "page": "patient-record",
  "heading": "Everything about one patient, in order",
  "story": "Anil opens the record and confirms the date of birth aloud.",
  "pictures": [
    {
      "img": "app-record-patient",
      "w": 1600,
      "h": 1000,
      "title": "A patient record"
    }
  ],
  "see": [
    "The name is at the top with a label showing the state of the record.",
    "Fields are grouped under headings: who the patient is, then emergency contact, address and insurance.",
    "The policy number is partly hidden.",
    "The arrows step through patients; “Edit” changes the record and “Print” prints it."
  ],
  "why": "The same layout on every screen means staff learn it once."
};

export default function PatientRecord() {
  return <Showcase {...page} />;
}
