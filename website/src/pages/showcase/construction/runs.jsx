import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "runs",
  "heading": "Seeing the automation work",
  "story": "When a record changes, the steps attached to it run by themselves. The run history shows them.",
  "pictures": [
    {
      "img": "app-runs",
      "w": 1600,
      "h": 1000,
      "title": "The run history"
    }
  ],
  "see": [
    "Each run shows the record, the step, the result and how long it took.",
    "The runs pictured are the updates made while these pictures were taken.",
    "A failed run shows here too, with the reason."
  ],
  "why": "Automation you cannot see is automation you cannot trust."
};

export default function ConRuns() {
  return <Showcase of={con} {...page} />;
}
