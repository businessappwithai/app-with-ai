import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "mobile-reports",
  "heading": "Before the review meeting",
  "story": "He wants the priorities of the open queue.",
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
      "title": "Cases by priority"
    }
  ],
  "see": [
    "Six reports are switched on for phones here.",
    "The priority report lists high, critical, low and normal with their totals.",
    "The label shows it is live from the reporting tool."
  ],
  "why": "Nobody needs to be at a desk to have the figures."
};

export default function MfgMobileReports() {
  return <Showcase of={mfg} {...page} />;
}
