import Showcase from "../../showcase/Showcase";

const page = {
  "page": "phone-choice",
  "heading": "The hospital decides",
  "story": "Not everything belongs on a phone. Meera chooses.",
  "pictures": [
    {
      "img": "admin-windows",
      "w": 1600,
      "h": 1000,
      "title": "Switching screens on for the phone app"
    }
  ],
  "see": [
    "Each screen has a “Mobile app” switch.",
    "Admissions, ambulance trips and appointments are on; accounts and asset records are off.",
    "The same choice is made for each report."
  ],
  "why": "What leaves the desk is a deliberate decision."
};

export default function PhoneChoice() {
  return <Showcase {...page} />;
}
