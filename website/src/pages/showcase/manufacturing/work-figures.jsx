import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "work-figures",
  "heading": "Where the visits stand",
  "story": "How much authorised work is waiting, under way or finished?",
  "pictures": [
    {
      "img": "rep-chart-work",
      "w": 1600,
      "h": 1000,
      "title": "Work orders by status"
    }
  ],
  "see": [
    "Scheduled, in progress, completed, closed, dispatched and draft, side by side.",
    "“Export” saves it and “Share” sends it on."
  ],
  "why": "Planning is discussed from one set of figures."
};

export default function MfgWorkFigures() {
  return <Showcase of={mfg} {...page} />;
}
