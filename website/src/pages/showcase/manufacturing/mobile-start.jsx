import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "mobile-start",
  "heading": "A technician on the road",
  "story": "He signs in with the same e-mail and password he uses on the computer.",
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
    "The first screen offers questions he is likely to ask, such as “Which work orders are waiting for me?”.",
    "He can tap one or type his own."
  ],
  "why": "There is nothing new to learn before the first question."
};

export default function MfgMobileStart() {
  return <Showcase of={mfg} {...page} />;
}
