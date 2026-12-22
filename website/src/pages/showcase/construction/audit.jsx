import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "audit",
  "heading": "An answer when someone asks",
  "story": "A question is raised about a change. The audit log is where Meera looks.",
  "pictures": [
    {
      "img": "app-audit",
      "w": 1600,
      "h": 1000,
      "title": "The audit log"
    }
  ],
  "see": [
    "Each line has the time, the person, the action and the part of the system.",
    "It records where the action came from and whether it succeeded.",
    "Lines marked “MCP” are requests made through the assistant’s route while these pictures were taken."
  ],
  "why": "Accountability does not depend on memory."
};

export default function ConAudit() {
  return <Showcase of={con} {...page} />;
}
