import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "opportunities",
  "heading": "Every deal and where it stands",
  "story": "Nadia opens the list that used to be a spreadsheet passed around by e-mail.",
  "pictures": [
    {
      "img": "app-list-opportunity",
      "w": 1600,
      "h": 1000,
      "title": "The list of opportunities"
    }
  ],
  "see": [
    "180 deals with stage, value and expected close date.",
    "A closed deal shows the date it actually closed."
  ],
  "why": "One list everyone trusts replaces several copies that disagree."
};

export default function CrmOpportunities() {
  return <Showcase of={crm} {...page} />;
}
