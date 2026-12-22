import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "deal",
  "heading": "Northwind Logistics wants a fleet rollout",
  "story": "The pilot at the Pune depot went well. Imran opens the deal.",
  "pictures": [
    {
      "img": "app-record-opportunity",
      "w": 1600,
      "h": 1000,
      "title": "One opportunity"
    }
  ],
  "see": [
    "The stage reads “Negotiation”, with “Move to…” for the next step.",
    "Value, chance of winning, owner, territory and the campaign that started it are together.",
    "The notes say what the customer wants: all 120 vehicles."
  ],
  "why": "Anyone covering for Imran can pick the deal up where it is."
};

export default function CrmDeal() {
  return <Showcase of={crm} {...page} />;
}
