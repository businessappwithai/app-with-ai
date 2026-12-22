import Showcase from "../../showcase/Showcase";

const page = {
  "page": "mobile-edit",
  "heading": "A change, made by a person",
  "story": "A detail needs correcting, or a new booking is needed on the spot.",
  "pictures": [
    {
      "img": "m-edit",
      "w": 600,
      "h": 1022,
      "title": "Correcting an appointment"
    },
    {
      "img": "m-new",
      "w": 600,
      "h": 1022,
      "title": "Adding one"
    }
  ],
  "see": [
    "Each field explains itself and marks what is required.",
    "Patient and doctor are chosen from existing records.",
    "A microphone button sits beside text boxes.",
    "Nothing is saved until he taps to save, and the phone cannot delete records."
  ],
  "why": "The phone is useful without becoming a way to lose information."
};

export default function MobileEdit() {
  return <Showcase {...page} />;
}
