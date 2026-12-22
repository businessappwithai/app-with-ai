import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "why-change",
  "heading": "The reasons behind change",
  "story": "Which reason codes lie behind the changes?",
  "pictures": [
    {
      "img": "rep-chart-reason",
      "w": 1600,
      "h": 1000,
      "title": "Change orders by reason code"
    },
    {
      "img": "rep-chart-ncr",
      "w": 1600,
      "h": 1000,
      "title": "Nonconformances by status"
    }
  ],
  "see": [
    "Each slice is a share of the records.",
    "“Export” saves a chart and “Share” sends it on."
  ],
  "why": "Planning is discussed from one set of figures."
};

export default function ConWhyChange() {
  return <Showcase of={con} {...page} />;
}
