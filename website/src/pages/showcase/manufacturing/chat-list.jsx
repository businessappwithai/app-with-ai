import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "chat-list",
  "heading": "“Show me the service cases list”",
  "story": "Arjun asks in ordinary words.",
  "pictures": [
    {
      "img": "c-list",
      "w": 1600,
      "h": 1000,
      "title": "The case list inside the chat"
    }
  ],
  "see": [
    "The real list opens in the conversation, not a copy of it.",
    "He can search it, add to it or enlarge it there.",
    "The assistant says what it did."
  ],
  "why": "The answer is something he can work with, not just text."
};

export default function MfgChatList() {
  return <Showcase of={mfg} {...page} />;
}
