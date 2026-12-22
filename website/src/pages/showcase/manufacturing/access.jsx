import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "access",
  "heading": "Each job, its own access",
  "story": "A service manager and a sales person do not need the same things.",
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
    "Six roles here, from manufacturing sales to operations planner.",
    "One account is shown for each role.",
    "The same roles apply in the reports, the chat and the phone app."
  ],
  "why": "Access follows the job, and is set in one place."
};

export default function MfgAccess() {
  return <Showcase of={mfg} {...page} />;
}
