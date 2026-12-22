import Showcase from "../../showcase/Showcase";

const page = {
  "page": "beds",
  "heading": "“Is there a bed?”",
  "story": "Ravi looks after beds. He used to ring the wards one by one.",
  "pictures": [
    {
      "img": "app-list-bed",
      "w": 1600,
      "h": 1000,
      "title": "Beds, wards and their state"
    }
  ],
  "see": [
    "All 96 beds, with ward, room and type: intensive care, maternity, paediatric, day care and others.",
    "The status column says available, occupied, reserved, cleaning or maintenance.",
    "The last columns show which beds can isolate a patient, have oxygen or have monitoring."
  ],
  "why": "The right bed for the patient can be found, not just any free one."
};

export default function Beds() {
  return <Showcase {...page} />;
}
