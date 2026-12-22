import Showcase from "../../showcase/Showcase";

const page = {
  "page": "rules",
  "heading": "What the system checks",
  "story": "Meera wants to know what stops a wrong entry.",
  "pictures": [
    {
      "img": "admin-ruleslist",
      "w": 1600,
      "h": 1000,
      "title": "The list of business rules"
    }
  ],
  "see": [
    "91 rules, all active, each against a kind of record.",
    "They run when a record is saved.",
    "An administrator can search, add, edit or remove them."
  ],
  "why": "The checks are visible to the hospital, not buried inside a program."
};

export default function Rules() {
  return <Showcase {...page} />;
}
