import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "mobile-record",
  "heading": "Taking the next step",
  "story": "Standing by the opening, she opens the request.",
  "pictures": [
    {
      "img": "m-record",
      "w": 600,
      "h": 1022,
      "title": "The request and its next steps"
    }
  ],
  "see": [
    "The request shows its answers, cost impact and schedule impact.",
    "“Edit” corrects a detail.",
    "“What you can do next” offers only the steps that fit."
  ],
  "why": "The same order of steps applies on the phone as on the desktop."
};

export default function ConMobileRecord() {
  return <Showcase of={con} {...page} />;
}
