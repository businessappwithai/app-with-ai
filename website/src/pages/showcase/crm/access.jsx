import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "access",
  "heading": "Each job, its own access",
  "story": "A support agent should not see what finance sees.",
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
    "Eleven roles, from sales representative to compliance officer, each with its own grants.",
    "One account is shown for each role; accounts can be edited or removed.",
    "The same roles apply in the reports, the chat and the phone app."
  ],
  "why": "Access follows the job, and is set in one place."
};

export default function CrmAccess() {
  return <Showcase of={crm} {...page} />;
}
