import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "deliveries",
  "heading": "When the steel arrives",
  "story": "Planned and actual arrivals are tracked so a crew is not left waiting.",
  "pictures": [
    {
      "img": "app-list-material_delivery",
      "w": 1600,
      "h": 1000,
      "title": "Material deliveries"
    }
  ],
  "see": [
    "60 deliveries with reference, planned and actual arrival and status."
  ],
  "why": "A late delivery is seen before the crew is standing idle."
};

export default function ConDeliveries() {
  return <Showcase of={con} {...page} />;
}
