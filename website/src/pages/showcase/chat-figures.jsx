import Showcase from "../../showcase/Showcase";

const page = {
  "page": "chat-figures",
  "heading": "Reports and charts in the conversation",
  "story": "Meera asks for the bed report, then for admissions by department.",
  "pictures": [
    {
      "img": "c-report",
      "w": 1600,
      "h": 1000,
      "title": "The beds report in the chat"
    },
    {
      "img": "c-dept",
      "w": 1600,
      "h": 1000,
      "title": "A chart in the chat"
    }
  ],
  "see": [
    "The reporting tool’s own report and chart open inside the chat.",
    "They can be refreshed, searched or exported there."
  ],
  "why": "A question in a meeting can be answered in the meeting."
};

export default function ChatFigures() {
  return <Showcase {...page} />;
}
