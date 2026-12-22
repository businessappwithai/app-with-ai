import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "claim",
  "heading": "A seal leak under review",
  "story": "A claim for the Northwind pump is waiting for a decision.",
  "pictures": [
    {
      "img": "app-record-claim",
      "w": 1600,
      "h": 1000,
      "title": "A warranty claim"
    }
  ],
  "see": [
    "The claim number, failure date, failure code and the amount claimed.",
    "The approved amount stays at zero until someone decides.",
    "The state reads “Under review”."
  ],
  "why": "The decision, and the reason for it, are recorded against the machine."
};

export default function MfgClaim() {
  return <Showcase of={mfg} {...page} />;
}
