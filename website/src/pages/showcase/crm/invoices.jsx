import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "invoices",
  "heading": "Which invoices are overdue?",
  "story": "Omar in finance starts with what has not been paid.",
  "pictures": [
    {
      "img": "app-list-invoice",
      "w": 1600,
      "h": 1000,
      "title": "The list of invoices"
    }
  ],
  "see": [
    "110 invoices with issue date, due date, total and balance still due.",
    "The balance shows part-payments as well as unpaid bills."
  ],
  "why": "Chasing money starts from a current list."
};

export default function CrmInvoices() {
  return <Showcase of={crm} {...page} />;
}
