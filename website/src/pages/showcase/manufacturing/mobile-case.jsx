import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "mobile-case",
  "heading": "Taking the next step",
  "story": "Standing by the pump, he opens its case.",
  "pictures": [
    {
      "img": "m-record",
      "w": 600,
      "h": 1022,
      "title": "The case and its next steps"
    }
  ],
  "see": [
    "The case shows priority, subject and the description of the fault.",
    "“Edit” corrects a detail.",
    "“What you can do next” offers only the steps that fit."
  ],
  "why": "The same order of steps applies on the phone as on the desktop."
};

export default function MfgMobileCase() {
  return <Showcase of={mfg} {...page} />;
}
