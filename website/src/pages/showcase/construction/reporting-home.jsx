import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "reporting-home",
  "heading": "Figures without waiting for a spreadsheet",
  "story": "Meera signs in to the reporting tool that comes with the system.",
  "pictures": [
    {
      "img": "rep-home",
      "w": 1600,
      "h": 1000,
      "title": "The reporting tool’s home page"
    }
  ],
  "see": [
    "For this company it arrived with 1,789 reports, 1,462 charts and 341 dashboards.",
    "The workspace links to reports, charts, dashboards, saved queries and filters.",
    "Scheduled jobs show zero: none has been set up yet."
  ],
  "why": "Reports exist on the first day, reading the company’s own records."
};

export default function ConReportingHome() {
  return <Showcase of={con} {...page} />;
}
