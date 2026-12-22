import Showcase from "../../showcase/Showcase";

const page = {
  "page": "register",
  "heading": "From a total to the individual visits",
  "story": "A total raises the question of which visits are in it.",
  "pictures": [
    {
      "img": "rep-report-appt",
      "w": 1600,
      "h": 1000,
      "title": "The appointment register"
    }
  ],
  "see": [
    "One row per appointment with its status and triage priority.",
    "A search box looks across all columns, and headings sort.",
    "“Columns” chooses what is shown."
  ],
  "why": "Every number can be followed down to the records it came from."
};

export default function Register() {
  return <Showcase {...page} />;
}
