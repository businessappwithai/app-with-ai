import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "search",
  "heading": "“What are we selling in cold chain?”",
  "story": "His manager, Nadia, asks in the corridor. Imran types two words.",
  "pictures": [
    {
      "img": "app-search-opportunity",
      "w": 1600,
      "h": 1000,
      "title": "Searching the deals for “cold chain”"
    }
  ],
  "see": [
    "The list narrows as he types: the company, the deal, its stage, its value and when it is expected to close.",
    "The same box is on every list."
  ],
  "why": "Answers come from the records, not from memory."
};

export default function CrmSearch() {
  return <Showcase of={crm} {...page} />;
}
