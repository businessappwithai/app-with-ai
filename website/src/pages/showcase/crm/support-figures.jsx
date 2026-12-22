import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "support-figures",
  "heading": "From a total to the list",
  "story": "The service manager wants to know how the queue looks.",
  "pictures": [
    {
      "img": "rep-chart-cases",
      "w": 1600,
      "h": 1000,
      "title": "Cases by status"
    },
    {
      "img": "rep-report-cases",
      "w": 1600,
      "h": 1000,
      "title": "The same figures as a table"
    }
  ],
  "see": [
    "Resolved 32, working 31, triaged 26, new 25, closed 21, waiting for the customer 9, escalated 6.",
    "The table view can be searched and sorted."
  ],
  "why": "Backlogs are visible before customers complain about them."
};

export default function CrmSupportFigures() {
  return <Showcase of={crm} {...page} />;
}
