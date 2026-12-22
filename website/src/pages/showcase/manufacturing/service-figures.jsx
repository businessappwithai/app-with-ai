import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "service-figures",
  "heading": "From a total to the list",
  "story": "Arjun wants to know how the queue looks.",
  "pictures": [
    {
      "img": "rep-chart-cases",
      "w": 1600,
      "h": 1000,
      "title": "Service cases by status"
    },
    {
      "img": "rep-report-cases",
      "w": 1600,
      "h": 1000,
      "title": "The same figures as a table"
    }
  ],
  "see": [
    "Open 51, closed 35, resolved 28, diagnosing 28, draft 5, cancelled 3.",
    "The chart is drawn from the same records the team updates; nobody counts.",
    "The table view can be searched and sorted."
  ],
  "why": "Backlogs are visible before customers complain about them."
};

export default function MfgServiceFigures() {
  return <Showcase of={mfg} {...page} />;
}
