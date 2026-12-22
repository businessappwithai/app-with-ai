import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "change-order",
  "heading": "Extra work, priced",
  "story": "The services clash means extra work. It is raised as a change order against the contract.",
  "pictures": [
    {
      "img": "app-record-changeorder",
      "w": 1600,
      "h": 1000,
      "title": "A change order"
    }
  ],
  "see": [
    "The change event and contract it comes from.",
    "Value submitted, value approved (still zero until decided) and six days of extension asked for.",
    "The state reads “Under review”."
  ],
  "why": "Nothing is paid for that was not asked for and decided."
};

export default function ConChangeOrder() {
  return <Showcase of={con} {...page} />;
}
