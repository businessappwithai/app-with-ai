import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "support",
  "heading": "What customers are waiting for",
  "story": "Grace looks after support. Requests arrive by phone, e-mail, chat and the web.",
  "pictures": [
    {
      "img": "app-list-case",
      "w": 1600,
      "h": 1000,
      "title": "The list of support cases"
    }
  ],
  "see": [
    "150 cases with the customer, contact, subject, priority and where each came from.",
    "The most urgent ones can be filtered or sorted to the top."
  ],
  "why": "Nothing sits unseen in one person’s inbox."
};

export default function CrmSupport() {
  return <Showcase of={crm} {...page} />;
}
