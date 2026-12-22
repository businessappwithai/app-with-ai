import Showcase from "../../showcase/Showcase";

const page = {
  "page": "mobile-bedside",
  "heading": "Taking the next step",
  "story": "He opens Sofia Fernandes’s visit: fever for three days.",
  "pictures": [
    {
      "img": "m-record",
      "w": 600,
      "h": 1022,
      "title": "A visit and its next step"
    }
  ],
  "see": [
    "The reason for the visit, triage priority and notes are first.",
    "“Edit” corrects a detail.",
    "“What you can do next” offers only the step that fits: “In consultation”."
  ],
  "why": "The same order of steps applies on the phone as on the desktop."
};

export default function MobileBedside() {
  return <Showcase {...page} />;
}
