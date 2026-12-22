import Showcase from "../../showcase/Showcase";

const page = {
  "page": "mobile-patient",
  "heading": "One name, one card",
  "story": "A colleague asks about Priya Nair.",
  "pictures": [
    {
      "img": "m-patient",
      "w": 600,
      "h": 1022,
      "title": "A patient found by name"
    }
  ],
  "see": [
    "The card shows the medical record number and date of birth, to confirm identity.",
    "The national health ID is partly hidden.",
    "“Open” shows the whole record; “New Patient” starts a registration."
  ],
  "why": "Identity is checked before anything else is read."
};

export default function MobilePatient() {
  return <Showcase {...page} />;
}
