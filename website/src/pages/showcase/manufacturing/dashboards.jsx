import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "dashboards",
  "heading": "A view for each job",
  "story": "Sales, channel, service and operations care about different things.",
  "pictures": [
    {
      "img": "rep-dashboards",
      "w": 1600,
      "h": 1000,
      "title": "The list of dashboards"
    }
  ],
  "see": [
    "Dashboards are named for the role they serve and say what they show.",
    "They can be private, shared, or switched on for phones."
  ],
  "why": "People start from a view made for their work, not a blank page."
};

export default function MfgDashboards() {
  return <Showcase of={mfg} {...page} />;
}
