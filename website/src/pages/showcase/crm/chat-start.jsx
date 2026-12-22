import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "chat-start",
  "heading": "Asking instead of hunting through menus",
  "story": "Imran has a second way in: a chat assistant. It needs a language model to be set up.",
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

export default function CrmChatStart() {
  return <Showcase of={crm} {...page} />;
}
