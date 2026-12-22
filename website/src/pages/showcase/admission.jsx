import Showcase from "../../showcase/Showcase";

const page = {
  "page": "admission",
  "heading": "The record follows the patient",
  "story": "A patient is being admitted for observation after chest pain.",
  "pictures": [
    {
      "img": "app-record-admission-top",
      "w": 1600,
      "h": 840,
      "title": "An admission record"
    }
  ],
  "see": [
    "It names the patient, the visit it came from, the hospital, department and doctor.",
    "The type is “Emergency” and the label shows it is still “Requested”.",
    "The reason for admission is written where the next person will read it."
  ],
  "why": "Nobody has to ask the patient the same questions again on the ward."
};

export default function Admission() {
  return <Showcase {...page} />;
}
