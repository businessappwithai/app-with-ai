import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "rfi",
  "heading": "Which drawing governs?",
  "story": "An opening in a slab does not match the services drawing. The team needs an answer before the concrete goes in.",
  "pictures": [
    {
      "img": "app-record-rfi",
      "w": 1600,
      "h": 1000,
      "title": "A request for information"
    }
  ],
  "see": [
    "Subject, question, who raised it, who it is with and the due date.",
    "Cost and schedule impact are recorded on the question itself.",
    "The state reads “Active”."
  ],
  "why": "The question, the answer and its consequences stay together."
};

export default function ConRfi() {
  return <Showcase of={con} {...page} />;
}
