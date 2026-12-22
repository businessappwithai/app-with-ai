import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "orders",
  "heading": "What has been ordered",
  "story": "Orders arrive against agreements and price books.",
  "pictures": [
    {
      "img": "app-list-order",
      "w": 1600,
      "h": 1000,
      "title": "The list of orders"
    }
  ],
  "see": [
    "90 orders with number, state, dates and the agreement and price book used.",
    "Confirmed, fulfilled and closed are visible."
  ],
  "why": "An order is not lost between sales and the warehouse."
};

export default function MfgOrders() {
  return <Showcase of={mfg} {...page} />;
}
