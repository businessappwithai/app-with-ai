import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "change-figures",
  "heading": "From a total to the list",
  "story": "Meera wants to know where change orders stand.",
  "pictures": [
    {
      "img": "rep-chart-co",
      "w": 1600,
      "h": 1000,
      "title": "Change orders by status"
    },
    {
      "img": "rep-report-co",
      "w": 1600,
      "h": 1000,
      "title": "The same figures as a table"
    }
  ],
  "see": [
    "Under review 20, approved 14, draft 8, cancelled 3.",
    "The chart is drawn from the same records the team updates; nobody counts.",
    "The table view can be searched and sorted."
  ],
  "why": "Unpriced change is visible before the client asks about it."
};

export default function ConChangeFigures() {
  return <Showcase of={con} {...page} />;
}
