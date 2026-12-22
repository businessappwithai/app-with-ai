import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "report-library",
  "heading": "Finding the report you need",
  "story": "Looking for a report by its name or what it says it does.",
  "pictures": [
    {
      "img": "rep-reports",
      "w": 1600,
      "h": 1000,
      "title": "The list of reports"
    }
  ],
  "see": [
    "Each report has a description of what it counts.",
    "A switch beside each decides whether it is offered on phones.",
    "“New Report” adds one of your own."
  ],
  "why": "Managers can see what already exists before asking for something new."
};

export default function MfgReportLibrary() {
  return <Showcase of={mfg} {...page} />;
}
