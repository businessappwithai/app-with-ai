import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "next-step",
  "heading": "One button starts the diagnosis",
  "story": "Arjun presses “Move to…”. Only the steps that fit an open case are offered.",
  "pictures": [
    {
      "img": "app-moveto",
      "w": 1600,
      "h": 1000,
      "title": "The choices offered"
    },
    {
      "img": "app-moved",
      "w": 1600,
      "h": 1000,
      "title": "After choosing Diagnosing"
    }
  ],
  "see": [
    "An open case can be diagnosed or cancelled, and nothing else is offered.",
    "The state beside the name changes and a short confirmation appears.",
    "There is no status box to set by mistake."
  ],
  "why": "Steps happen in the order the company chose."
};

export default function MfgNextStep() {
  return <Showcase of={mfg} {...page} />;
}
