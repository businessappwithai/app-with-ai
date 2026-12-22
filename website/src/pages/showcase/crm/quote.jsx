import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "quote",
  "heading": "What was offered, and until when",
  "story": "The first phase of the Northwind deal is on paper.",
  "pictures": [
    {
      "img": "app-record-quote",
      "w": 1600,
      "h": 1000,
      "title": "A quote"
    }
  ],
  "see": [
    "It names the deal, the account, the price book used and the amount.",
    "It is valid until a date, with the payment terms written down.",
    "The label reads “Submitted”."
  ],
  "why": "Sales and finance read the same offer."
};

export default function CrmQuote() {
  return <Showcase of={crm} {...page} />;
}
