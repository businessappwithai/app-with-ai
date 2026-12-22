import Showcase from "../../showcase/Showcase";

const page = {
  "page": "filter",
  "heading": "When a name is not enough",
  "story": "A caller remembers little. Anil filters by the details they can give.",
  "pictures": [
    {
      "img": "app-searchpanel",
      "w": 1600,
      "h": 1000,
      "title": "The filter panel above the patient list"
    }
  ],
  "see": [
    "He chooses a detail (here, gender), how to match it, and the value.",
    "“Add Filter” combines several conditions; “Apply” runs them.",
    "“Clear All” goes back to the full list of 180 patients."
  ],
  "why": "Staff can answer “do we have someone who…” themselves, without asking anyone to run a query."
};

export default function Filter() {
  return <Showcase {...page} />;
}
