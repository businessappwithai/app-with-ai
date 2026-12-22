import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "chat-start",
  "heading": "Asking instead of hunting through menus",
  "story": "There is a second way in: a chat assistant. It needs a language model to be set up.",
  "pictures": [
    {
      "img": "c-home",
      "w": 1600,
      "h": 1000,
      "title": "A new conversation"
    }
  ],
  "see": [
    "One box: “Ask anything” about the system and its reports.",
    "It signs in as the person using it, so it shows only what they may see.",
    "Past conversations are kept at the side."
  ],
  "why": "Staff who do not use the system every day can still get to the right place."
};

export default function ConChatStart() {
  return <Showcase of={con} {...page} />;
}
