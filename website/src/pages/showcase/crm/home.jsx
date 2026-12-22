import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "home",
  "heading": "Where the day starts",
  "story": "Imran sells fleet tracking and temperature sensors at Meridian Sensing. He signs in, and everything the company keeps track of is laid out by area.",
  "pictures": [
    {
      "img": "app-home",
      "w": 1600,
      "h": 1000,
      "title": "The home screen"
    }
  ],
  "see": [
    "The menu on the left is grouped by area: sales, customers, support, revenue, marketing and so on.",
    "Each card is one kind of record, with a sentence saying what it is for.",
    "The box at the top finds a screen by name.",
    "“Open the manual” shows a written guide to this company's own screens."
  ],
  "why": "A new member of staff can find their way on the first day. What each person sees depends on their role."
};

export default function CrmHome() {
  return <Showcase of={crm} {...page} />;
}
