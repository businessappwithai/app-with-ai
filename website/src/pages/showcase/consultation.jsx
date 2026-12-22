import Showcase from "../../showcase/Showcase";

const page = {
  "page": "consultation",
  "heading": "One button moves the visit on",
  "story": "Vikram has checked in for his review after surgery. Dr Gupta opens the visit.",
  "pictures": [
    {
      "img": "app-record-appointment",
      "w": 1600,
      "h": 1000,
      "title": "A checked-in appointment"
    }
  ],
  "see": [
    "The label beside the number reads “Checked in”.",
    "The button next to it, “In consultation”, is the next step. There is no status to pick from a list.",
    "Below are the doctor, department, time, reason (“Post-surgery review”) and triage priority."
  ],
  "why": "Steps happen in the hospital’s order, and each one is recorded with who pressed it. A finished visit is locked."
};

export default function Consultation() {
  return <Showcase {...page} />;
}
