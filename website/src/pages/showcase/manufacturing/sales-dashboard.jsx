import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "sales-dashboard",
  "heading": "Who do we do business with?",
  "story": "Kavita opens a sales dashboard before the weekly meeting.",
  "pictures": [
    {
      "img": "rep-dash-sales-top",
      "w": 1600,
      "h": 560,
      "title": "A manufacturing sales dashboard"
    }
  ],
  "see": [
    "Accounts by commercial role: supplier, prospect, distributor, customer.",
    "Where the active accounts are, by country.",
    "“Edit Layout” lets her rearrange the tiles."
  ],
  "why": "The meeting can start with the figures instead of collecting them."
};

export default function MfgSalesDashboard() {
  return <Showcase of={mfg} {...page} />;
}
