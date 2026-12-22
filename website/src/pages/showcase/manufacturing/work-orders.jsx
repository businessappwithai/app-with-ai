import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "work-orders",
  "heading": "Who goes where, and when",
  "story": "The service case becomes work for a technician.",
  "pictures": [
    {
      "img": "app-list-work_order",
      "w": 1600,
      "h": 1000,
      "title": "The list of work orders"
    }
  ],
  "see": [
    "120 work orders with state, priority, scheduled time and who is assigned.",
    "Each points back to its case and machine."
  ],
  "why": "The week’s visits are visible to everyone who needs to plan around them."
};

export default function MfgWorkOrders() {
  return <Showcase of={mfg} {...page} />;
}
