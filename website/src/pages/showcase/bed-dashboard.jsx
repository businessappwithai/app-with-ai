import Showcase from "../../showcase/Showcase";

const page = {
  "page": "bed-dashboard",
  "heading": "What is coming and going",
  "story": "Ravi’s own dashboard looks past today’s count to the flow of admissions.",
  "pictures": [
    {
      "img": "rep-dash-bed",
      "w": 1600,
      "h": 1000,
      "title": "The bed manager’s dashboard"
    }
  ],
  "see": [
    "Admissions by status: requested, authorised, admitted, waiting for transfer or discharge.",
    "Admissions by type, with emergencies the largest group here.",
    "How patients leave, and how many wards of each type there are."
  ],
  "why": "Pressure shows up early: a queue of requests is visible before the beds run out."
};

export default function BedDashboard() {
  return <Showcase {...page} />;
}
