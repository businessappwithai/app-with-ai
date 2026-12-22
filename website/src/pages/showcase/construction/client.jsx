import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "client",
  "heading": "Who the work is for",
  "story": "The client behind the job is a municipal council.",
  "pictures": [
    {
      "img": "app-record-account",
      "w": 1600,
      "h": 1000,
      "title": "An account record"
    }
  ],
  "see": [
    "Name, role, type, tax registration and billing address.",
    "The state reads “Final”: a record with no approval steps is simply kept."
  ],
  "why": "Sales, commercial and finance work from the same account."
};

export default function ConClient() {
  return <Showcase of={con} {...page} />;
}
