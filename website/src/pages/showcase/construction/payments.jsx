import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "payments",
  "heading": "Asking to be paid",
  "story": "Applications for payment are kept against contracts.",
  "pictures": [
    {
      "img": "app-list-payment_application",
      "w": 1600,
      "h": 1000,
      "title": "The list of payment applications"
    }
  ],
  "see": [
    "50 applications with period end, completed value, retention and amount due.",
    "“Waiting for me” finds those awaiting a decision."
  ],
  "why": "Cash flow is read from the records, not reassembled at month end."
};

export default function ConPayments() {
  return <Showcase of={con} {...page} />;
}
