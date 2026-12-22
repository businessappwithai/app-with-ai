import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "mobile-new",
  "heading": "A second fault found",
  "story": "While on site he notices another problem and records it.",
  "pictures": [
    {
      "img": "m-new",
      "w": 600,
      "h": 1022,
      "title": "A new service case on the phone"
    }
  ],
  "see": [
    "Required fields are marked, and each explains itself.",
    "A microphone button sits beside text boxes.",
    "Nothing is saved until he taps to add it, and the phone cannot delete records."
  ],
  "why": "The phone is useful without becoming a way to lose information."
};

export default function MfgMobileNew() {
  return <Showcase of={mfg} {...page} />;
}
