import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "rules",
  "heading": "What the system checks",
  "story": "Nadia asks what stops a wrong entry.",
  "pictures": [
    {
      "img": "app-rules",
      "w": 1600,
      "h": 1000,
      "title": "The list of business rules"
    }
  ],
  "see": [
    "115 rules, all active, each against a kind of record.",
    "They run when a record is saved.",
    "An administrator can search, add, edit or remove them."
  ],
  "why": "The checks are visible to the company, not buried inside a program."
};

export default function CrmRules() {
  return <Showcase of={crm} {...page} />;
}
