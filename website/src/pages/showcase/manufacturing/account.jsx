import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "account",
  "heading": "Everything about Northwind",
  "story": "Before a visit, Kavita in sales opens the account.",
  "pictures": [
    {
      "img": "app-record-account",
      "w": 1600,
      "h": 1000,
      "title": "An account record"
    }
  ],
  "see": [
    "Account number, type, currency and country.",
    "Forecasts and other related records sit underneath.",
    "The same account is used by sales, service and finance."
  ],
  "why": "A visit starts from what the company knows, not from what one person remembers."
};

export default function MfgAccount() {
  return <Showcase of={mfg} {...page} />;
}
