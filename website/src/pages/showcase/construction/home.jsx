import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "home",
  "heading": "Where the day starts",
  "story": "Meera runs delivery at Fernhill Construction, which builds offices, schools, hospital wings and civic buildings. She signs in, and everything the company keeps track of is laid out by area.",
  "pictures": [
    {
      "img": "app-home",
      "w": 1600,
      "h": 1000,
      "title": "The home screen"
    }
  ],
  "see": [
    "The menu on the left is grouped by area: business development, commercial, design and document control and so on.",
    "Each card is one kind of record, with a sentence saying what it is for.",
    "The box at the top finds a screen by name.",
    "“Open the manual” shows a written guide to this company’s own screens."
  ],
  "why": "A new member of staff can find their way on the first day. What each person sees depends on their role."
};

export default function ConHome() {
  return <Showcase of={con} {...page} />;
}
