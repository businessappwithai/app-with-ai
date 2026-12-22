import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "defect",
  "heading": "Cover too thin at the slab edge",
  "story": "An inspection finds reinforcement cover below specification. It becomes a nonconformance.",
  "pictures": [
    {
      "img": "app-record-ncr",
      "w": 1600,
      "h": 1000,
      "title": "A nonconformance report"
    }
  ],
  "see": [
    "The project and inspection it came from, the description, severity and who is responsible.",
    "The fix is written down: rework and re-inspect, with a due date."
  ],
  "why": "A defect has an owner and a date until it is closed."
};

export default function ConDefect() {
  return <Showcase of={con} {...page} />;
}
