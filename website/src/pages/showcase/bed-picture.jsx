import Showcase from "../../showcase/Showcase";

const page = {
  "page": "bed-picture",
  "heading": "The whole hospital in one picture",
  "story": "At the morning meeting the question is how much room there is.",
  "pictures": [
    {
      "img": "rep-chart-beds",
      "w": 1600,
      "h": 1000,
      "title": "Beds by status"
    }
  ],
  "see": [
    "Of 96 beds: 41 occupied, 26 available, 13 reserved, 11 under maintenance and 5 being cleaned.",
    "The chart is drawn from the same records the wards update; nobody counts.",
    "“Export” saves it and “Share” sends it on."
  ],
  "why": "Capacity is discussed from one set of figures."
};

export default function BedPicture() {
  return <Showcase {...page} />;
}
