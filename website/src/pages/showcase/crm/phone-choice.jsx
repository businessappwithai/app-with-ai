import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "phone-choice",
  "heading": "The company decides",
  "story": "Not everything belongs on a phone. Nadia chooses.",
  "pictures": [
    {
      "img": "app-phone-switch",
      "w": 1600,
      "h": 1000,
      "title": "Switching screens on for the phone app"
    }
  ],
  "see": [
    "Each screen has a “Mobile app” switch.",
    "Accounts, campaigns and cases are on; approval requests and assets are off.",
    "The same choice is made for each report."
  ],
  "why": "What leaves the desk is a deliberate decision."
};

export default function CrmPhoneChoice() {
  return <Showcase of={crm} {...page} />;
}
