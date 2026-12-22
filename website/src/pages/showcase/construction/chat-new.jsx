import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "chat-new",
  "heading": "“I want to add a new RFI”",
  "story": "The assistant opens an empty form; she fills it in.",
  "pictures": [
    {
      "img": "c-new",
      "w": 1600,
      "h": 1000,
      "title": "An empty form inside the chat"
    }
  ],
  "see": [
    "It is the application’s own form, with its own checks.",
    "The assistant lists the fields that are required."
  ],
  "why": "The person stays the one who enters the information."
};

export default function ConChatNew() {
  return <Showcase of={con} {...page} />;
}
