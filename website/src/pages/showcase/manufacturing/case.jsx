import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "case",
  "heading": "A pump is losing pressure",
  "story": "Northwind Infrastructure reports that a pump loses pressure after an hour of running. The line is at reduced output.",
  "pictures": [
    {
      "img": "app-record-case",
      "w": 1600,
      "h": 1000,
      "title": "A service case"
    }
  ],
  "see": [
    "The case reads “Open” and is marked critical.",
    "The customer and the exact installed pump are on it.",
    "“Move to…” offers what may happen next."
  ],
  "why": "The customer does not have to explain the problem twice."
};

export default function MfgCase() {
  return <Showcase of={mfg} {...page} />;
}
