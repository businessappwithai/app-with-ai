import Showcase from "../../showcase/Showcase";

const page = {
  "page": "new-patient",
  "heading": "A first visit",
  "story": "Someone new arrives. The registration form tells Anil what it must have before it will save.",
  "pictures": [
    {
      "img": "app-new-patient",
      "w": 1600,
      "h": 1000,
      "title": "The new patient form"
    }
  ],
  "see": [
    "Eight of the 21 fields are required and marked with a red star.",
    "Gender and blood group are chosen from lists; date of birth uses a calendar.",
    "The small question mark beside each field explains what belongs there."
  ],
  "why": "Records start complete, and the same thing is not typed five different ways."
};

export default function NewPatient() {
  return <Showcase {...page} />;
}
