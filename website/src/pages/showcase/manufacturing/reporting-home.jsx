import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "reporting-home",
  "heading": "Figures without waiting for a spreadsheet",
  "story": "Arjun signs in to the reporting tool that comes with the system.",
  "pictures": [
    {
      "img": "rep-home",
      "w": 1600,
      "h": 1000,
      "title": "The reporting tool’s home page"
    }
  ],
  "see": [
    "For this company it arrived with 355 reports, 300 charts and 41 dashboards.",
    "The workspace links to reports, charts, dashboards, saved queries and filters.",
    "Scheduled jobs show zero: none has been set up yet."
  ],
  "why": "Reports exist on the first day, reading the company’s own records."
};

export default function MfgReportingHome() {
  return <Showcase of={mfg} {...page} />;
}
