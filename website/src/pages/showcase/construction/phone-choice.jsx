import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "phone-choice",
  "heading": "The company decides",
  "story": "Not everything belongs on a phone. Meera chooses.",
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
    "Accounts, projects and requests are on; accounting screens are off.",
    "The same choice is made for each report."
  ],
  "why": "What leaves the desk is a deliberate decision."
};

export default function ConPhoneChoice() {
  return <Showcase of={con} {...page} />;
}
