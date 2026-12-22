import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "access",
  "heading": "Each job, its own access",
  "story": "A site manager and an accountant do not need the same things.",
  "pictures": [
    {
      "img": "app-roles",
      "w": 1600,
      "h": 1000,
      "title": "The roles"
    },
    {
      "img": "app-users",
      "w": 1600,
      "h": 1000,
      "title": "The people in them"
    }
  ],
  "see": [
    "Thirty-six roles here, from site and project managers to finance and safety.",
    "One account is shown for each role.",
    "The same roles apply in the reports, the chat and the phone app."
  ],
  "why": "Access follows the job, and is set in one place."
};

export default function ConAccess() {
  return <Showcase of={con} {...page} />;
}
