import Showcase from "../../showcase/Showcase";

const page = {
  "page": "chat-new",
  "heading": "“I want to add a new appointment”",
  "story": "The assistant does not guess the details.",
  "pictures": [
    {
      "img": "c-new",
      "w": 1600,
      "h": 1000,
      "title": "An empty appointment form in the chat"
    }
  ],
  "see": [
    "It opens the empty form for the person to fill in.",
    "It lists what will be required: patient, facility, department, date, reason and the rest."
  ],
  "why": "Information is entered by the person who has it."
};

export default function ChatNew() {
  return <Showcase {...page} />;
}
