import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "search",
  "heading": "“Which questions mention a drawing?”",
  "story": "Meera types one word over the list of requests.",
  "pictures": [
    {
      "img": "app-search",
      "w": 1600,
      "h": 1000,
      "title": "Searching the requests for “drawing”"
    }
  ],
  "see": [
    "The list narrows as she types.",
    "The same box is on every list."
  ],
  "why": "Answers come from the records, not from memory."
};

export default function ConSearch() {
  return <Showcase of={con} {...page} />;
}
