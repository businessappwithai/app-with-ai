import Showcase from "../../showcase/Showcase";

const page = {
  "page": "chat-patient",
  "heading": "“Find patient Priya Nair”",
  "story": "A name is given and the record opens.",
  "pictures": [
    {
      "img": "c-patient",
      "w": 1600,
      "h": 1000,
      "title": "A patient record inside the chat"
    }
  ],
  "see": [
    "The patient’s record appears, ready to read or edit.",
    "The assistant notes that a doctor and an employee have the same name, in case one of them was meant."
  ],
  "why": "Saying when a name is ambiguous helps avoid acting on the wrong person."
};

export default function ChatPatient() {
  return <Showcase {...page} />;
}
