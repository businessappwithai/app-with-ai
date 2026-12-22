import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "mobile-account",
  "heading": "The client, on one card",
  "story": "She is five minutes from a meeting with the council.",
  "pictures": [
    {
      "img": "m-account",
      "w": 600,
      "h": 1022,
      "title": "The client account"
    }
  ],
  "see": [
    "The card shows name, role, type and tax registration.",
    "“Open” shows everything about the client; “New Account” starts another."
  ],
  "why": "The facts are in her pocket before she walks in."
};

export default function ConMobileAccount() {
  return <Showcase of={con} {...page} />;
}
