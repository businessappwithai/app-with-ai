import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "mobile-lists",
  "heading": "Questions, changes and inspections",
  "story": "Quick questions between floors.",
  "pictures": [
    {
      "img": "m-rfis",
      "w": 600,
      "h": 1022,
      "title": "Requests for information"
    },
    {
      "img": "m-changes",
      "w": 600,
      "h": 1022,
      "title": "Change orders"
    },
    {
      "img": "m-inspections",
      "w": 600,
      "h": 1022,
      "title": "Inspections"
    }
  ],
  "see": [
    "Each answer says how many there are and shows the first ten as cards.",
    "Every card carries its state, such as active or closed.",
    "“Open” shows the whole record."
  ],
  "why": "A state beside each name answers most questions without opening anything."
};

export default function ConMobileLists() {
  return <Showcase of={con} {...page} />;
}
