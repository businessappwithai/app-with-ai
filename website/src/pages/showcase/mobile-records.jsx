import Showcase from "../../showcase/Showcase";

const page = {
  "page": "mobile-records",
  "heading": "Only what his work needs",
  "story": "He asks what is available to him.",
  "pictures": [
    {
      "img": "m-records",
      "w": 600,
      "h": 1022,
      "title": "The kinds of record on the phone"
    }
  ],
  "see": [
    "17 kinds of record are offered here, including admissions, appointments, beds, orders and diagnoses.",
    "The note “Live data from the application” says the answer is current.",
    "His role still decides what he may open."
  ],
  "why": "A small, relevant list is quicker on a small screen and exposes less."
};

export default function MobileRecords() {
  return <Showcase {...page} />;
}
