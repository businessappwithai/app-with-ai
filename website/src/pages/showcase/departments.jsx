import Showcase from "../../showcase/Showcase";

const page = {
  "page": "departments",
  "heading": "Which departments admit the most?",
  "story": "Meera wants to know where staff are needed.",
  "pictures": [
    {
      "img": "rep-chart-dept",
      "w": 1600,
      "h": 1000,
      "title": "Admissions per department"
    }
  ],
  "see": [
    "General Medicine and Emergency Medicine carry most admissions.",
    "Then Paediatrics, Orthopaedics and Cardiology.",
    "The empty columns are departments that do not admit patients, such as Finance."
  ],
  "why": "Staffing and space discussions can start from the figures."
};

export default function Departments() {
  return <Showcase {...page} />;
}
