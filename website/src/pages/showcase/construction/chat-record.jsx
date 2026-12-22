import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "chat-record",
  "heading": "“Open the slab opening request”",
  "story": "A request is named and the record opens.",
  "pictures": [
    {
      "img": "c-record",
      "w": 1600,
      "h": 1000,
      "title": "A request inside the chat"
    }
  ],
  "see": [
    "The real record appears, ready to read or edit, with its next-step button."
  ],
  "why": "Finding a record is one sentence."
};

export default function ConChatRecord() {
  return <Showcase of={con} {...page} />;
}
