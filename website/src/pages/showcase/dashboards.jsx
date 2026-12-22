import Showcase from "../../showcase/Showcase";

const page = {
  "page": "dashboards",
  "heading": "A view for each job",
  "story": "The billing clerk, the dietitian and the nurse care about different things.",
  "pictures": [
    {
      "img": "rep-dashboards",
      "w": 1600,
      "h": 1000,
      "title": "The list of dashboards"
    }
  ],
  "see": [
    "Dashboards are named for the role they serve.",
    "Each says in a sentence what it shows.",
    "They can be private, shared, or switched on for phones."
  ],
  "why": "People start from a view made for their work, not a blank page."
};

export default function Dashboards() {
  return <Showcase {...page} />;
}
