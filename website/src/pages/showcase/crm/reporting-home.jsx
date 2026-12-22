import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "reporting-home",
  "heading": "Figures without waiting for a spreadsheet",
  "story": "Nadia signs in to the reporting tool that comes with the system.",
  "pictures": [
    {
      "img": "rep-home",
      "w": 1600,
      "h": 1000,
      "title": "The reporting tool’s home page"
    }
  ],
  "see": [
    "For this company it arrived with 723 reports, 589 charts and 91 dashboards.",
    "The workspace links to reports, charts, dashboards, saved queries and filters.",
    "Scheduled jobs show zero: none has been set up yet."
  ],
  "why": "Reports exist on the first day, reading the company’s own records."
};

export default function CrmReportingHome() {
  return <Showcase of={crm} {...page} />;
}
