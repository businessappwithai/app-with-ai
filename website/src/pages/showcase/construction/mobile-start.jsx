import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "mobile-start",
  "heading": "A manager on site",
  "story": "She signs in with the same e-mail and password she uses on the computer.",
  "pictures": [
    {
      "img": "m-home",
      "w": 600,
      "h": 1022,
      "title": "Ready questions"
    }
  ],
  "see": [
    "One account for both; no second password to manage.",
    "The first screen offers questions she is likely to ask, such as “Which work orders are waiting for me?”.",
    "She can tap one or type her own."
  ],
  "why": "There is nothing new to learn before the first question."
};

export default function ConMobileStart() {
  return <Showcase of={con} {...page} />;
}
