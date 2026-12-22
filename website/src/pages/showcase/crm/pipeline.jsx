import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "pipeline",
  "heading": "Where the deals are stuck",
  "story": "How many deals sit at each stage?",
  "pictures": [
    {
      "img": "rep-chart-pipeline",
      "w": 1600,
      "h": 1000,
      "title": "Opportunities by stage"
    }
  ],
  "see": [
    "Prospecting 34, qualification 33, discovery 32, proposal 30, negotiation 20, won 18, lost 13.",
    "The chart is drawn from the same records the sales team update; nobody counts.",
    "“Export” saves it and “Share” sends it on."
  ],
  "why": "Forecasting is discussed from one set of figures."
};

export default function CrmPipeline() {
  return <Showcase of={crm} {...page} />;
}
