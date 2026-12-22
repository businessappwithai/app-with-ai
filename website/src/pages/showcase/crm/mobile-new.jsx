import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "mobile-new",
  "heading": "A new lead at an event",
  "story": "Someone stops at the stand. Imran adds them there and then.",
  "pictures": [
    {
      "img": "m-new",
      "w": 600,
      "h": 1022,
      "title": "A new lead on the phone"
    }
  ],
  "see": [
    "Required fields are marked, and each explains itself.",
    "A microphone button sits beside text boxes.",
    "Nothing is saved until he taps to add it, and the phone cannot delete records."
  ],
  "why": "The phone is useful without becoming a way to lose information."
};

export default function CrmMobileNew() {
  return <Showcase of={crm} {...page} />;
}
