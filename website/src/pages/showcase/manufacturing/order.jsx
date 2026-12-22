import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "order",
  "heading": "Confirmed, and tied to the agreement",
  "story": "An order for Northwind is confirmed.",
  "pictures": [
    {
      "img": "app-record-order",
      "w": 1600,
      "h": 1000,
      "title": "An order"
    }
  ],
  "see": [
    "The account and the agreement it draws from.",
    "Order date, requested date and total amount.",
    "The state reads “Confirmed”."
  ],
  "why": "Each order can be traced to what was agreed."
};

export default function MfgOrder() {
  return <Showcase of={mfg} {...page} />;
}
