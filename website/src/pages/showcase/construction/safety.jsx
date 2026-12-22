import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "safety",
  "heading": "What went wrong, and where",
  "story": "Incidents are recorded with severity and place.",
  "pictures": [
    {
      "img": "app-list-safety_incident",
      "w": 1600,
      "h": 1000,
      "title": "The list of safety incidents"
    }
  ],
  "see": [
    "30 incidents with date, type, severity, location and description.",
    "Columns sort to bring the serious ones up."
  ],
  "why": "Patterns are easier to see when incidents are in one place."
};

export default function ConSafety() {
  return <Showcase of={con} {...page} />;
}
