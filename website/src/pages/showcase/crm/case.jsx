import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "case",
  "heading": "Alerts arriving late",
  "story": "Northwind says temperature alerts reach the depot 20 minutes late.",
  "pictures": [
    {
      "img": "app-record-case",
      "w": 1600,
      "h": 1000,
      "title": "A support case"
    }
  ],
  "see": [
    "The case reads “Working”, with “Move to…” for what comes next.",
    "Contact, priority, the problem in plain words, the queue and the support entitlement are on one screen."
  ],
  "why": "The customer does not have to explain the problem twice."
};

export default function CrmCase() {
  return <Showcase of={crm} {...page} />;
}
