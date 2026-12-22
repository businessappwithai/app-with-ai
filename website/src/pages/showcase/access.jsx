import Showcase from "../../showcase/Showcase";

const page = {
  "page": "access",
  "heading": "Each job, its own access",
  "story": "A cashier should not see what a doctor sees.",
  "pictures": [
    {
      "img": "admin-users",
      "w": 1600,
      "h": 1000,
      "title": "Users and their roles"
    }
  ],
  "see": [
    "One account is shown for each role: accountant, ambulance coordinator, auditor, bed manager, cashier, dietitian, doctor and more.",
    "Each account can be edited or removed, and shows whether it is active.",
    "The same roles apply in the reports, the chat and the phone app."
  ],
  "why": "Access follows the job, and is set in one place."
};

export default function Access() {
  return <Showcase {...page} />;
}
