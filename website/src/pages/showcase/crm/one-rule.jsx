import Showcase from "../../../showcase/Showcase";
import crm from "../../../showcase/crm.jsx";

const page = {
  "page": "one-rule",
  "heading": "A rule you can see",
  "story": "She opens the rule for accounts.",
  "pictures": [
    {
      "img": "app-rule-top",
      "w": 1600,
      "h": 840,
      "title": "One rule, drawn as a diagram"
    }
  ],
  "see": [
    "The record goes in on the left, passes through a table of decisions, and an answer comes out on the right.",
    "A switch at the top turns the rule on or off.",
    "The table can be edited, and a sample record tried against it before saving."
  ],
  "why": "Changing how the company checks something need not mean a software project."
};

export default function CrmOneRule() {
  return <Showcase of={crm} {...page} />;
}
