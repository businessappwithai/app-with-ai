import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "project",
  "heading": "Riverside Civic Centre",
  "story": "Meera opens the job she is visiting this morning.",
  "pictures": [
    {
      "img": "app-record-project",
      "w": 1600,
      "h": 1000,
      "title": "The project record"
    }
  ],
  "see": [
    "The client, project manager, start and finish dates and contract value are together.",
    "The state reads “Active”.",
    "“Move to…” offers what may happen next."
  ],
  "why": "A visit starts from what the company knows, not from what one person remembers."
};

export default function ConProject() {
  return <Showcase of={con} {...page} />;
}
