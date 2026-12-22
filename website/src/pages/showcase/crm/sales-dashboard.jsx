import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "sales-dashboard",
  "heading": "Who are our customers?",
  "story": "Nadia opens her own dashboard before the weekly meeting.",
  "pictures": [
    {
      "img": "rep-dash-sales",
      "w": 1600,
      "h": 1000,
      "title": "The sales manager’s dashboard"
    }
  ],
  "see": [
    "Customers against prospects, and accounts by industry.",
    "Leads by status, from new to converted.",
    "“Edit Layout” lets her rearrange the tiles."
  ],
  "why": "The meeting can start with the figures instead of collecting them."
};

export default function CrmSalesDashboard() {
  return <Showcase of={crm} {...page} />;
}
