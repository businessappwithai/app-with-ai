import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "mobile-reports",
  "heading": "Before the progress meeting",
  "story": "She wants to know where change orders stand.",
  "pictures": [
    {
      "img": "m-reports",
      "w": 600,
      "h": 1022,
      "title": "Reports offered"
    },
    {
      "img": "m-report-open",
      "w": 600,
      "h": 1022,
      "title": "Change orders by status"
    }
  ],
  "see": [
    "Six reports are switched on for phones here.",
    "The change order report lists under review, approved, draft and cancelled with their totals.",
    "The label shows it is live from the reporting tool."
  ],
  "why": "Nobody needs to be at a desk to have the figures."
};

export default function ConMobileReports() {
  return <Showcase of={con} {...page} />;
}
