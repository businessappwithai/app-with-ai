import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "mobile-account",
  "heading": "One customer, one card",
  "story": "He is five minutes from Northwind’s site.",
  "pictures": [
    {
      "img": "m-account",
      "w": 600,
      "h": 1022,
      "title": "The Northwind account"
    }
  ],
  "see": [
    "The card shows the name, account number and type.",
    "“Open” shows everything about the customer; “New Account” starts another."
  ],
  "why": "The facts are in his pocket before he walks in."
};

export default function MfgMobileAccount() {
  return <Showcase of={mfg} {...page} />;
}
