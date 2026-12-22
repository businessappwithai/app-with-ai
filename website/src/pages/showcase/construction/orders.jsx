import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "orders",
  "heading": "What has been ordered",
  "story": "Materials and specialist work are ordered against projects.",
  "pictures": [
    {
      "img": "app-list-purchase_order",
      "w": 1600,
      "h": 1000,
      "title": "The list of purchase orders"
    }
  ],
  "see": [
    "70 orders with supplier, project, date and value."
  ],
  "why": "Spending is visible while it can still be changed."
};

export default function ConOrders() {
  return <Showcase of={con} {...page} />;
}
