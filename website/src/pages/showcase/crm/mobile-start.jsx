import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "mobile-start",
  "heading": "Imran is between visits",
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
    "The first screen offers questions he is likely to ask, such as “Which cases are waiting for me?”.",
    "He can tap one or type his own."
  ],
  "why": "There is nothing new to learn before the first question."
};

export default function CrmMobileStart() {
  return <Showcase of={crm} {...page} />;
}
