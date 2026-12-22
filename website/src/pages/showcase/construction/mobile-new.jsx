import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "mobile-new",
  "heading": "A new question",
  "story": "While walking the floor she notices another clash and records it.",
  "pictures": [
    {
      "img": "m-new",
      "w": 600,
      "h": 1022,
      "title": "A new request on the phone"
    }
  ],
  "see": [
    "Required fields are marked, and each explains itself.",
    "A microphone button sits beside text boxes.",
    "Nothing is saved until she taps to add it, and the phone cannot delete records."
  ],
  "why": "The phone is useful without becoming a way to lose information."
};

export default function ConMobileNew() {
  return <Showcase of={con} {...page} />;
}
