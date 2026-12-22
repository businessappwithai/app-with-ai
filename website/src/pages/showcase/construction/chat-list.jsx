import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "chat-list",
  "heading": "“Show me the RFIs list”",
  "story": "Meera asks in ordinary words.",
  "pictures": [
    {
      "img": "c-list",
      "w": 1600,
      "h": 1000,
      "title": "The list inside the chat"
    }
  ],
  "see": [
    "The real list opens in the conversation, not a copy of it.",
    "She can search it, add to it or enlarge it there.",
    "The assistant says what it did."
  ],
  "why": "The answer is something she can work with, not just text."
};

export default function ConChatList() {
  return <Showcase of={con} {...page} />;
}
