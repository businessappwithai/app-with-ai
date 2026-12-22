import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "new-record",
  "heading": "A new request",
  "story": "An engineer records a question before leaving the spot.",
  "pictures": [
    {
      "img": "app-new",
      "w": 1600,
      "h": 1000,
      "title": "The new request form"
    }
  ],
  "see": [
    "Required fields are marked with a red star.",
    "The project is chosen from a list.",
    "Each field has a help mark beside it."
  ],
  "why": "The record starts complete, and points to the right job."
};

export default function ConNewRecord() {
  return <Showcase of={con} {...page} />;
}
