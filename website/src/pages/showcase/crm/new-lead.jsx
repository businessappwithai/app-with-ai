import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "new-lead",
  "heading": "A call comes in",
  "story": "A transport firm calls about temperature monitoring. Imran writes it down before the call ends.",
  "pictures": [
    {
      "img": "app-new-lead",
      "w": 1600,
      "h": 1000,
      "title": "The new lead form"
    }
  ],
  "see": [
    "Six fields are required and marked with a red star.",
    "Source and rating are chosen from lists, so everyone uses the same words.",
    "Owner and campaign are picked from records that already exist."
  ],
  "why": "The record starts complete, and the same thing is not spelled five ways."
};

export default function CrmNewLead() {
  return <Showcase of={crm} {...page} />;
}
