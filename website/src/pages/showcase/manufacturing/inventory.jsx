import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "inventory",
  "heading": "What is where",
  "story": "Priya plans operations. She needs to know what can be promised.",
  "pictures": [
    {
      "img": "app-list-inventory_balance",
      "w": 1600,
      "h": 1000,
      "title": "Inventory balances"
    }
  ],
  "see": [
    "Stock by location and product: on hand, reserved and in quarantine.",
    "Depots, plants, partners and service vans are all locations."
  ],
  "why": "Parts for a repair can be found before a technician is sent."
};

export default function MfgInventory() {
  return <Showcase of={mfg} {...page} />;
}
