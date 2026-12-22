import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "punch",
  "heading": "Finishing the last items",
  "story": "Before handover, the remaining defects are listed by location and trade.",
  "pictures": [
    {
      "img": "app-list-punch_item",
      "w": 1600,
      "h": 1000,
      "title": "The punch list"
    }
  ],
  "see": [
    "110 items with location, trade, responsible company, priority and due date."
  ],
  "why": "Handover does not wait on a list kept on someone’s clipboard."
};

export default function ConPunch() {
  return <Showcase of={con} {...page} />;
}
