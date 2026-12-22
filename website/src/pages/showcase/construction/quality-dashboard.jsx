import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "quality-dashboard",
  "heading": "Where inspections and defects stand",
  "story": "The quality manager opens a dashboard before the weekly meeting.",
  "pictures": [
    {
      "img": "d3-top",
      "w": 1600,
      "h": 560,
      "title": "A quality dashboard"
    }
  ],
  "see": [
    "Inspections, nonconformances, punch items and commissioning tests, by state.",
    "“Edit Layout” rearranges the tiles."
  ],
  "why": "The meeting can start with the figures instead of collecting them."
};

export default function ConQualityDashboard() {
  return <Showcase of={con} {...page} />;
}
