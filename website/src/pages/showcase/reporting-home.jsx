import Showcase from "../../showcase/Showcase";

const page = {
  "page": "reporting-home",
  "heading": "Figures without waiting for a spreadsheet",
  "story": "Meera, the hospital administrator, signs in to the reporting tool that comes with the hospital system.",
  "pictures": [
    {
      "img": "rep-home",
      "w": 1600,
      "h": 1000,
      "title": "The reporting tool’s home page"
    }
  ],
  "see": [
    "For this hospital it arrived with 931 reports, 791 charts and 301 dashboards.",
    "The workspace links to reports, charts, dashboards, saved queries and filters.",
    "Scheduled jobs show zero: none has been set up yet."
  ],
  "why": "Reports exist on the first day, reading the hospital’s own records."
};

export default function ReportingHome() {
  return <Showcase {...page} />;
}
