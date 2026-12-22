import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "agreement",
  "heading": "What the customer has committed to",
  "story": "Northwind buys on a year’s agreement with quarterly call-offs.",
  "pictures": [
    {
      "img": "app-record-agreement",
      "w": 1600,
      "h": 1000,
      "title": "A sales agreement"
    }
  ],
  "see": [
    "Agreement number, type, start and end dates and committed value.",
    "The terms are written on the record.",
    "The state reads “Active”."
  ],
  "why": "Sales, planning and finance read the same promise."
};

export default function MfgAgreement() {
  return <Showcase of={mfg} {...page} />;
}
