import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "mobile-case",
  "heading": "Taking the next step",
  "story": "The alert problem comes up. He checks it.",
  "pictures": [
    {
      "img": "m-cases",
      "w": 600,
      "h": 1022,
      "title": "The case found by number"
    },
    {
      "img": "m-record",
      "w": 600,
      "h": 1022,
      "title": "The next steps"
    }
  ],
  "see": [
    "The case names the customer, contact and number.",
    "“Edit” corrects a detail.",
    "“What you can do next” offers only the steps that fit: waiting customer, escalated, resolved."
  ],
  "why": "The same order of steps applies on the phone as on the desktop."
};

export default function CrmMobileCase() {
  return <Showcase of={crm} {...page} />;
}
