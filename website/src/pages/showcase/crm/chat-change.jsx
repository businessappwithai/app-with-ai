import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "chat-change",
  "heading": "Propose, then confirm",
  "story": "He asks the assistant to change a note on a lead.",
  "pictures": [
    {
      "img": "c-change",
      "w": 1600,
      "h": 1000,
      "title": "The proposal"
    },
    {
      "img": "c-confirmed",
      "w": 1600,
      "h": 1000,
      "title": "Saved after he pressed Confirm"
    }
  ],
  "see": [
    "The card says exactly which record and what will change.",
    "Nothing is saved until he presses “Confirm”; “Decline” drops it."
  ],
  "why": "A person approves what the assistant changes."
};

export default function CrmChatChange() {
  return <Showcase of={crm} {...page} />;
}
