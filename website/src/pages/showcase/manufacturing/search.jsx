import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "search",
  "heading": "“Which cases mention vibration?”",
  "story": "Arjun types one word over the case list.",
  "pictures": [
    {
      "img": "app-search",
      "w": 1600,
      "h": 1000,
      "title": "Searching the cases for “vibration”"
    }
  ],
  "see": [
    "The list narrows as he types.",
    "The same box is on every list."
  ],
  "why": "Answers come from the records, not from memory."
};

export default function MfgSearch() {
  return <Showcase of={mfg} {...page} />;
}
