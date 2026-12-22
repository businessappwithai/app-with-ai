import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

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
    "One run is shown: the lead update made while these pictures were taken.",
    "It records the record, the step, the result and how long it took.",
    "A failed run shows here too, with the reason."
  ],
  "why": "Automation you cannot see is automation you cannot trust."
};

export default function CrmRuns() {
  return <Showcase of={crm} {...page} />;
}
