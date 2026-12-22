import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "chat-figures",
  "heading": "Reports and charts in the conversation",
  "story": "Arjun asks for the case report, then the work chart.",
  "pictures": [
    {
      "img": "c-report",
      "w": 1600,
      "h": 1000,
      "title": "Cases by status"
    },
    {
      "img": "c-chart",
      "w": 1600,
      "h": 1000,
      "title": "Work orders by status"
    }
  ],
  "see": [
    "Both open from the reporting tool, inside the conversation.",
    "They show the same figures as the reporting tool itself."
  ],
  "why": "A question in a meeting can be answered while the meeting is still going."
};

export default function MfgChatFigures() {
  return <Showcase of={mfg} {...page} />;
}
