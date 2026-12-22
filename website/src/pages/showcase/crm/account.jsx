import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "account",
  "heading": "Everything about Northwind",
  "story": "Before visiting, Nadia opens the account.",
  "pictures": [
    {
      "img": "app-record-account",
      "w": 1600,
      "h": 1000,
      "title": "An account record"
    }
  ],
  "see": [
    "Industry, size, territory, addresses and a note on the current decision.",
    "The account number ties it to deals, quotes, invoices and support cases."
  ],
  "why": "A visit starts from what the company knows, not from what one person remembers."
};

export default function CrmAccount() {
  return <Showcase of={crm} {...page} />;
}
