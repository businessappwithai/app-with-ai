import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "failure-cost",
  "heading": "Which faults take the money?",
  "story": "Which failure codes drive the most approved warranty cost?",
  "pictures": [
    {
      "img": "rep-chart-failures",
      "w": 1600,
      "h": 1000,
      "title": "Approved warranty cost by failure code"
    }
  ],
  "see": [
    "Bearing wear and impeller damage stand out in this demonstration data.",
    "The answer points engineering and suppliers at the right part."
  ],
  "why": "A recurring fault can be seen as a cost, not just a complaint."
};

export default function MfgFailureCost() {
  return <Showcase of={mfg} {...page} />;
}
