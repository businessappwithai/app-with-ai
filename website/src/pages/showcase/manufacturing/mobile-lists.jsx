import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "mobile-lists",
  "heading": "Cases, visits and claims",
  "story": "Quick questions from the van.",
  "pictures": [
    {
      "img": "m-cases",
      "w": 600,
      "h": 1022,
      "title": "Service cases"
    },
    {
      "img": "m-workorders",
      "w": 600,
      "h": 1022,
      "title": "Work orders"
    },
    {
      "img": "m-claims",
      "w": 600,
      "h": 1022,
      "title": "Warranty claims"
    }
  ],
  "see": [
    "Each answer says how many there are and shows the first ten as cards.",
    "Every card carries its state, such as open or closed.",
    "“Open” shows the whole record."
  ],
  "why": "A state beside each name answers most questions without opening anything."
};

export default function MfgMobileLists() {
  return <Showcase of={mfg} {...page} />;
}
