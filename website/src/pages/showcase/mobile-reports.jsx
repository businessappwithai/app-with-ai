import Showcase from "../../showcase/Showcase";

const page = {
  "page": "mobile-reports",
  "heading": "On the way to the meeting",
  "story": "He wants the bed position before he walks in.",
  "pictures": [
    {
      "img": "m-reports",
      "w": 600,
      "h": 1022,
      "title": "Reports offered"
    },
    {
      "img": "m-report-open",
      "w": 600,
      "h": 1022,
      "title": "Beds by status"
    }
  ],
  "see": [
    "Seven reports are switched on for phones here.",
    "The beds report reads 41 occupied, 26 available, 13 reserved, 11 maintenance, 5 cleaning.",
    "The label shows it is live from the reporting tool."
  ],
  "why": "A manager or doctor does not need to be at a desk to have the figures."
};

export default function MobileReports() {
  return <Showcase {...page} />;
}
