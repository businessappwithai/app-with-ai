import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "contract",
  "heading": "The terms on the page",
  "story": "The Riverside contract carries the retention and payment terms.",
  "pictures": [
    {
      "img": "app-record-contract",
      "w": 1600,
      "h": 1000,
      "title": "A contract"
    }
  ],
  "see": [
    "Contract value, start and end dates, 5% retention and “30 days from certification”.",
    "The project it belongs to is named."
  ],
  "why": "An argument about terms ends with opening the record."
};

export default function ConContract() {
  return <Showcase of={con} {...page} />;
}
