import Showcase from "../../showcase/Showcase";

const page = {
  "page": "home",
  "heading": "Where the day starts",
  "story": "Anil opens the hospital system at the front desk. Everything the hospital keeps track of is laid out by area, so he does not need to remember where anything lives.",
  "pictures": [
    {
      "img": "app-dashboard-role",
      "w": 1600,
      "h": 1000,
      "title": "The home screen"
    }
  ],
  "see": [
    "The menu on the left is grouped by area: assets, clinical administration, clinical care and so on.",
    "Each card is one kind of record, with a sentence saying what it is for.",
    "The box at the top finds a screen by name.",
    "“Open the manual” shows a written guide to this hospital's own screens."
  ],
  "why": "A new member of staff can find their way on the first day. What each person sees depends on their role."
};

export default function Home() {
  return <Showcase {...page} />;
}
