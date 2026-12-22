import Showcase from "../../showcase/Showcase";

const page = {
  "page": "mobile-start",
  "heading": "Dr Joseph Fernandes is between wards",
  "story": "He signs in with the same e-mail and password he uses on the computer.",
  "pictures": [
    {
      "img": "m-signin",
      "w": 600,
      "h": 1022,
      "title": "Signing in"
    },
    {
      "img": "m-home",
      "w": 600,
      "h": 1022,
      "title": "Ready questions"
    }
  ],
  "see": [
    "One account for both; no second password to manage.",
    "The first screen offers questions he is likely to ask, such as “Which admissions are waiting for me?”.",
    "He can tap one or type his own."
  ],
  "why": "There is nothing new to learn before the first question."
};

export default function MobileStart() {
  return <Showcase {...page} />;
}
