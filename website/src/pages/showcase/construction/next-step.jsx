import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "next-step",
  "heading": "One button closes the question",
  "story": "Once answered, Meera presses “Move to…”. Only the steps that fit an open request are offered.",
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
      "title": "After choosing Answered"
    }
  ],
  "see": [
    "An open request can be answered or cancelled, and nothing else is offered.",
    "The state beside the name changes to “Final · Answered” and the record is locked.",
    "There is no status box to set by mistake."
  ],
  "why": "Steps happen in the order the company chose."
};

export default function ConNextStep() {
  return <Showcase of={con} {...page} />;
}
