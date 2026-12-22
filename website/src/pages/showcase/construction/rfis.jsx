import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "rfis",
  "heading": "Requests for information",
  "story": "Questions from site do not live in e-mail threads. They are numbered and dated.",
  "pictures": [
    {
      "img": "app-list-rfi",
      "w": 1600,
      "h": 1000,
      "title": "The list of RFIs"
    }
  ],
  "see": [
    "120 requests with project, subject, question, who raised them and who must answer.",
    "The list narrows to those waiting."
  ],
  "why": "A question that blocks a pour is not forgotten."
};

export default function ConRfis() {
  return <Showcase of={con} {...page} />;
}
