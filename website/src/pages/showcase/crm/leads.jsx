import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "leads",
  "heading": "“Who asked about us?”",
  "story": "Every enquiry from an event, a campaign or a phone call lands in one list, not in someone’s notebook.",
  "pictures": [
    {
      "img": "app-list-lead",
      "w": 1600,
      "h": 1000,
      "title": "The list of leads"
    }
  ],
  "see": [
    "160 leads, each with the person, the company, how to reach them, where they came from and how warm they are.",
    "“CSV” downloads the list, and “Waiting for me” narrows it to what needs the person signed in."
  ],
  "why": "An enquiry that is written down once, in a shared place, is much harder to forget."
};

export default function CrmLeads() {
  return <Showcase of={crm} {...page} />;
}
