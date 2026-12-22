import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "chat-figures",
  "heading": "Reports and charts in the conversation",
  "story": "Meera asks for the change order report, then the defect chart.",
  "pictures": [
    {
      "img": "c-report",
      "w": 1600,
      "h": 1000,
      "title": "Change orders by status"
    },
    {
      "img": "c-chart",
      "w": 1600,
      "h": 1000,
      "title": "Nonconformances by status"
    }
  ],
  "see": [
    "Both open from the reporting tool, inside the conversation.",
    "They show the same figures as the reporting tool itself."
  ],
  "why": "A question in a meeting can be answered while the meeting is still going."
};

export default function ConChatFigures() {
  return <Showcase of={con} {...page} />;
}
