import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "filter",
  "heading": "When a word is not enough",
  "story": "Sometimes the question is about value or stage, not a name.",
  "pictures": [
    {
      "img": "app-filter-opportunity",
      "w": 1600,
      "h": 1000,
      "title": "The filter panel above the deals"
    }
  ],
  "see": [
    "Press “Add Filter”, choose a detail, how to match it and the value.",
    "Several conditions combine, and “Apply” runs them."
  ],
  "why": "People can ask their own questions without waiting for someone to write a query."
};

export default function CrmFilter() {
  return <Showcase of={crm} {...page} />;
}
