import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "chat-record",
  "heading": "“Open the Northwind fleet rollout”",
  "story": "A deal is named and the record opens.",
  "pictures": [
    {
      "img": "c-record",
      "w": 1600,
      "h": 1000,
      "title": "A deal inside the chat"
    }
  ],
  "see": [
    "The deal’s real record appears, ready to read or edit, with its next-step button."
  ],
  "why": "Finding a record is one sentence."
};

export default function CrmChatRecord() {
  return <Showcase of={crm} {...page} />;
}
