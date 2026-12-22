import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "claims",
  "heading": "Who pays for the failure?",
  "story": "Partners and customers claim for parts that failed. The claims are kept in one list.",
  "pictures": [
    {
      "img": "app-list-warranty_claim",
      "w": 1600,
      "h": 1000,
      "title": "The list of warranty claims"
    }
  ],
  "see": [
    "70 claims with the machine, the partner, the failure code, the amount and the state.",
    "Under review, approved and paid are told apart at a glance."
  ],
  "why": "Money going out for failures is visible, not scattered."
};

export default function MfgClaims() {
  return <Showcase of={mfg} {...page} />;
}
