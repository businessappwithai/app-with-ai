import Showcase from "../../showcase/Showcase";

const page = {
  "page": "mobile-lists",
  "heading": "Appointments, admissions and beds",
  "story": "Three quick questions while walking.",
  "pictures": [
    {
      "img": "m-appointments",
      "w": 600,
      "h": 1022,
      "title": "Appointments"
    },
    {
      "img": "m-admissions",
      "w": 600,
      "h": 1022,
      "title": "Admissions"
    },
    {
      "img": "m-beds",
      "w": 600,
      "h": 1022,
      "title": "Beds"
    }
  ],
  "see": [
    "Each answer says how many there are and shows the first ten.",
    "Every item carries its state, such as checked in, discharge pending or cleaning.",
    "Cards below open a single record."
  ],
  "why": "A state beside each name answers most corridor questions without opening anything."
};

export default function MobileLists() {
  return <Showcase {...page} />;
}
