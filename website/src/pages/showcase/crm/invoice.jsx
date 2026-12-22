import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "invoice",
  "heading": "Overdue, and linked",
  "story": "One Northwind invoice is past its due date, while the company is negotiating a bigger deal with them.",
  "pictures": [
    {
      "img": "app-record-invoice",
      "w": 1600,
      "h": 1000,
      "title": "An invoice"
    }
  ],
  "see": [
    "The label reads “Overdue” and the button “Paid” records the payment.",
    "The invoice names the account and the sales order it came from."
  ],
  "why": "Sales can see an unpaid bill before they walk into a meeting."
};

export default function CrmInvoice() {
  return <Showcase of={crm} {...page} />;
}
