import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "lead-next-step",
  "heading": "One button marks the call made",
  "story": "Imran rang Sofia Kapoor of Aurora Carriers. One press records it.",
  "pictures": [
    {
      "img": "app-lead-moved",
      "w": 1600,
      "h": 1000,
      "title": "A lead after pressing “Contacted”"
    }
  ],
  "see": [
    "The label beside the name now reads “Contacted”.",
    "The button offers only the steps that fit from here.",
    "There is no status box to set by mistake."
  ],
  "why": "Steps happen in the order the company chose, and each press is recorded."
};

export default function CrmLeadNextStep() {
  return <Showcase of={crm} {...page} />;
}
