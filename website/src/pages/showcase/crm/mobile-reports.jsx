import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "mobile-reports",
  "heading": "On the way to the meeting",
  "story": "He wants the pipeline before he walks in.",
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
      "title": "Opportunities by stage"
    }
  ],
  "see": [
    "Seven reports are switched on for phones here.",
    "The pipeline report gives the same counts as the chart on the computer.",
    "The label shows it is live from the reporting tool."
  ],
  "why": "Nobody needs to be at a desk to have the figures."
};

export default function CrmMobileReports() {
  return <Showcase of={crm} {...page} />;
}
