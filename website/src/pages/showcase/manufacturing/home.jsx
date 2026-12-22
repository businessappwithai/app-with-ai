import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "home",
  "heading": "Where the day starts",
  "story": "Arjun runs customer service at Ashgrove Manufacturing, which makes and supports pumps, drives and compressors. He signs in, and everything the company keeps track of is laid out by area.",
  "pictures": [
    {
      "img": "app-home",
      "w": 1600,
      "h": 1000,
      "title": "The home screen"
    }
  ],
  "see": [
    "The menu on the left is grouped by area: channel, commercial, service and so on.",
    "Each card is one kind of record, with a sentence saying what it is for.",
    "The box at the top finds a screen by name.",
    "“Open the manual” shows a written guide to this company’s own screens."
  ],
  "why": "A new member of staff can find their way on the first day. What each person sees depends on their role."
};

export default function MfgHome() {
  return <Showcase of={mfg} {...page} />;
}
