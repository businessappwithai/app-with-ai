import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "mobile-lists",
  "heading": "Deals and leads",
  "story": "Two quick questions from the car park.",
  "pictures": [
    {
      "img": "m-opportunities",
      "w": 600,
      "h": 1022,
      "title": "Opportunities"
    },
    {
      "img": "m-leads",
      "w": 600,
      "h": 1022,
      "title": "Leads"
    }
  ],
  "see": [
    "Each answer says how many there are and shows the first ten as cards.",
    "Every card carries its state, such as negotiation or contacted.",
    "“Open” shows the whole record."
  ],
  "why": "A state beside each name answers most questions without opening anything."
};

export default function CrmMobileLists() {
  return <Showcase of={crm} {...page} />;
}
