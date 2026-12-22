import Showcase from "../../showcase/Showcase";

const page = {
  "page": "chat-list",
  "heading": "“Show me the appointments list”",
  "story": "Anil asks in ordinary words.",
  "pictures": [
    {
      "img": "c-appts",
      "w": 1600,
      "h": 1000,
      "title": "The appointment list inside the chat"
    }
  ],
  "see": [
    "The real list opens in the conversation, not a copy of it.",
    "He can search it, add to it or enlarge it there.",
    "The assistant says what it did."
  ],
  "why": "The answer is something he can work with, not just text."
};

export default function ChatList() {
  return <Showcase {...page} />;
}
