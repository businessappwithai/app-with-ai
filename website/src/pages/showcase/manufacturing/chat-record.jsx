import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "chat-record",
  "heading": "“Open the pump losing pressure”",
  "story": "A case is named and the record opens.",
  "pictures": [
    {
      "img": "c-record",
      "w": 1600,
      "h": 1000,
      "title": "A service case inside the chat"
    }
  ],
  "see": [
    "The real record appears, ready to read or edit, with its next-step button."
  ],
  "why": "Finding a record is one sentence."
};

export default function MfgChatRecord() {
  return <Showcase of={mfg} {...page} />;
}
