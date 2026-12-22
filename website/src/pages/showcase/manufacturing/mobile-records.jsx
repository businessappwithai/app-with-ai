import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "mobile-records",
  "heading": "Only what his work needs",
  "story": "He asks what is available to him.",
  "pictures": [
    {
      "img": "m-records",
      "w": 600,
      "h": 1022,
      "title": "The kinds of record on the phone"
    }
  ],
  "see": [
    "The company chose what is offered here, with a short description of each.",
    "His role still decides what he may open."
  ],
  "why": "A small screen shows what matters for the work."
};

export default function MfgMobileRecords() {
  return <Showcase of={mfg} {...page} />;
}
