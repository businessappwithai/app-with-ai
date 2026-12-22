import Showcase from "../../showcase/Showcase";

const page = {
  "page": "printing",
  "heading": "When paper is still needed",
  "story": "Some things must be handed to the patient or filed.",
  "pictures": [
    {
      "img": "admin-analysis",
      "w": 1600,
      "h": 1000,
      "title": "Report designs for printing"
    }
  ],
  "see": [
    "Each kind of record has its own document design.",
    "Where a design exists, staff get a “Print” button on the record.",
    "Designs can be changed by an administrator."
  ],
  "why": "Documents come from the record, so they match what the system holds."
};

export default function Printing() {
  return <Showcase {...page} />;
}
