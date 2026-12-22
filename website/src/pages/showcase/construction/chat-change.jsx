import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "chat-change",
  "heading": "Propose, then confirm",
  "story": "She asks the assistant to change the question on a request.",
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
      "title": "Saved after she pressed Confirm"
    }
  ],
  "see": [
    "The card says exactly which record and what will change.",
    "Nothing is saved until she presses “Confirm”; “Decline” drops it."
  ],
  "why": "A person approves what the assistant changes."
};

export default function ConChatChange() {
  return <Showcase of={con} {...page} />;
}
