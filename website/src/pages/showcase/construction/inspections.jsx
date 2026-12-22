import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "inspections",
  "heading": "Checks before the next trade",
  "story": "Inspections are scheduled against projects and locations, with a checklist.",
  "pictures": [
    {
      "img": "app-list-inspection",
      "w": 1600,
      "h": 1000,
      "title": "The list of inspections"
    }
  ],
  "see": [
    "80 inspections with type, location, date, inspector and result.",
    "Pass, fail and conditional results are visible at a glance."
  ],
  "why": "Quality is planned, not discovered at handover."
};

export default function ConInspections() {
  return <Showcase of={con} {...page} />;
}
