import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "asset",
  "heading": "Which pump is it?",
  "story": "Before anyone drives out, the pump’s own record says what is installed there.",
  "pictures": [
    {
      "img": "app-record-asset",
      "w": 1600,
      "h": 1000,
      "title": "One installed machine"
    }
  ],
  "see": [
    "Serial number, product, installation date and how critical it is.",
    "Its warranty programme, running hours and whether it reports readings by itself.",
    "It belongs to the customer’s account."
  ],
  "why": "The technician leaves with the right parts in mind."
};

export default function MfgAsset() {
  return <Showcase of={mfg} {...page} />;
}
