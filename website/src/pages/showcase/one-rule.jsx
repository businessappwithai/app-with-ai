import Showcase from "../../showcase/Showcase";

const page = {
  "page": "one-rule",
  "heading": "A rule you can read",
  "story": "She opens the rule for appointments.",
  "pictures": [
    {
      "img": "admin-rule",
      "w": 1600,
      "h": 1000,
      "title": "One rule, drawn as a diagram"
    }
  ],
  "see": [
    "It says which record it applies to and that it runs on any change.",
    "The diagram runs from the record, through a table of decisions, to the answer.",
    "A switch turns the rule on or off."
  ],
  "why": "Changing how the hospital checks something need not mean a software project."
};

export default function OneRule() {
  return <Showcase {...page} />;
}
