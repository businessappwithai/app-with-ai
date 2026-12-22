import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "permit",
  "heading": "Hot work, under control",
  "story": "Before cutting and welding on the roof deck, a permit is opened.",
  "pictures": [
    {
      "img": "app-record-permit",
      "w": 1600,
      "h": 1000,
      "title": "A permit to work"
    }
  ],
  "see": [
    "Where, when it is valid from and to, the control measures and who authorised it.",
    "The state reads “Authorised”."
  ],
  "why": "Risky work has a written permission that others can see."
};

export default function ConPermit() {
  return <Showcase of={con} {...page} />;
}
