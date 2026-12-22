import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "cases",
  "heading": "What customers are waiting for",
  "story": "Customers ring about noise, leaks and lost pressure. Every request lands in one list.",
  "pictures": [
    {
      "img": "app-list-service_case",
      "w": 1600,
      "h": 1000,
      "title": "The list of service cases"
    }
  ],
  "see": [
    "150 cases with the customer, the machine, the state, the priority and the problem in a line.",
    "“Waiting for me” narrows it to what needs the person signed in.",
    "“CSV” downloads the list."
  ],
  "why": "Nothing sits unseen in one person’s inbox."
};

export default function MfgCases() {
  return <Showcase of={mfg} {...page} />;
}
