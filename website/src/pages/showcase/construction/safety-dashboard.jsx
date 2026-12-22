import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "safety-dashboard",
  "heading": "Risks and actions",
  "story": "The health and safety manager looks at risks and open actions.",
  "pictures": [
    {
      "img": "d4-top",
      "w": 1600,
      "h": 560,
      "title": "A health and safety dashboard"
    }
  ],
  "see": [
    "Risks by status, category and response, and action items by status."
  ],
  "why": "Open actions are visible to the person accountable for them."
};

export default function ConSafetyDashboard() {
  return <Showcase of={con} {...page} />;
}
