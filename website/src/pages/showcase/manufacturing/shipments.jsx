import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "shipments",
  "heading": "What is on the road",
  "story": "The warehouse tracks what has left and what has arrived.",
  "pictures": [
    {
      "img": "app-list-shipment",
      "w": 1600,
      "h": 1000,
      "title": "The list of shipments"
    }
  ],
  "see": [
    "80 shipments with planned, actual and delivered dates, and the carrier reference.",
    "Planned, dispatched and delivered are told apart."
  ],
  "why": "A delivery question is answered from the list, not from a phone chase."
};

export default function MfgShipments() {
  return <Showcase of={mfg} {...page} />;
}
