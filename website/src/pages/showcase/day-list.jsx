import Showcase from "../../showcase/Showcase";

const page = {
  "page": "day-list",
  "heading": "Who is expected today",
  "story": "Anil and Dr Neha Gupta look at the same list, from their own desks.",
  "pictures": [
    {
      "img": "app-list-appointment",
      "w": 1600,
      "h": 1000,
      "title": "The appointment list"
    }
  ],
  "see": [
    "Each row names the patient, doctor, hospital, department and time: names, not codes.",
    "A-1262 is Vikram Menon with Dr Gupta in Orthopaedics.",
    "The three sites (a hospital, a clinic and a diagnostic centre) share one system.",
    "“Waiting for me” narrows the list to visits that need the person signed in."
  ],
  "why": "One list that everyone trusts replaces the paper diary and the phone calls about it."
};

export default function DayList() {
  return <Showcase {...page} />;
}
