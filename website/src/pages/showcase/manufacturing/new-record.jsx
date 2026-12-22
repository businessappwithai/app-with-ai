import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "new-record",
  "heading": "A new service case",
  "story": "Meera on the service desk records a call before it ends.",
  "pictures": [
    {
      "img": "app-new-case",
      "w": 1600,
      "h": 1000,
      "title": "The new case form"
    }
  ],
  "see": [
    "Required fields are marked with a red star.",
    "The customer is chosen first, then one of that customer’s machines.",
    "Priority is chosen from a list, so everyone uses the same words."
  ],
  "why": "The record starts complete, and points to the right machine."
};

export default function MfgNewRecord() {
  return <Showcase of={mfg} {...page} />;
}
