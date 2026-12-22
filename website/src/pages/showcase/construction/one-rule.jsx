import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "one-rule",
  "heading": "A rule you can see",
  "story": "She opens the rule for accounts.",
  "pictures": [
    {
      "img": "app-rule",
      "w": 1600,
      "h": 1000,
      "title": "One rule, drawn as a diagram"
    }
  ],
  "see": [
    "The record goes in on the left, passes through a table of decisions, and an answer comes out on the right.",
    "A switch at the top turns the rule on or off.",
    "A sample record can be tried against it before saving."
  ],
  "why": "Changing how the company checks something need not mean a software project."
};

export default function ConOneRule() {
  return <Showcase of={con} {...page} />;
}
