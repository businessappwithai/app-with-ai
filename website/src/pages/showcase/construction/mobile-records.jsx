import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "mobile-records",
  "heading": "Only what her work needs",
  "story": "She asks what is available to her.",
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
    "Her role still decides what she may open."
  ],
  "why": "A small screen shows what matters for the work."
};

export default function ConMobileRecords() {
  return <Showcase of={con} {...page} />;
}
