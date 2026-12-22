import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "campaigns",
  "heading": "What did it cost?",
  "story": "The marketing manager keeps each campaign with its budget and spend.",
  "pictures": [
    {
      "img": "app-list-campaign",
      "w": 1600,
      "h": 1000,
      "title": "The list of campaigns"
    }
  ],
  "see": [
    "Email, webinar, event and other campaigns, each with status, dates, budget and actual cost.",
    "Deals and leads can point back to the campaign that started them."
  ],
  "why": "Spend and results sit in the same system."
};

export default function CrmCampaigns() {
  return <Showcase of={crm} {...page} />;
}
