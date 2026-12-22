import Showcase from "../../showcase/Showcase";

const page = {
  "page": "chat-change",
  "heading": "Nothing is saved until a person says so",
  "story": "Vikram asks for a morning slot next time. Anil asks the assistant to note it.",
  "pictures": [
    {
      "img": "c-change",
      "w": 1600,
      "h": 1000,
      "title": "The proposed change"
    },
    {
      "img": "c-confirmed",
      "w": 1600,
      "h": 1000,
      "title": "Saved after Confirm"
    }
  ],
  "see": [
    "The assistant shows exactly what it will change, with “Confirm” and “Decline”.",
    "It says nothing has changed yet.",
    "After Confirm the card reads “Saved”."
  ],
  "why": "The assistant proposes; a person decides."
};

export default function ChatChange() {
  return <Showcase {...page} />;
}
