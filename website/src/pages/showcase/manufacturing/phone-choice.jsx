import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "phone-choice",
  "heading": "The company decides",
  "story": "Not everything belongs on a phone. Arjun chooses.",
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
    "Accounts and machines are on; forecasting screens are off.",
    "The same choice is made for each report."
  ],
  "why": "What leaves the desk is a deliberate decision."
};

export default function MfgPhoneChoice() {
  return <Showcase of={mfg} {...page} />;
}
