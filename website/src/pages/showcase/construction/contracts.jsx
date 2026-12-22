import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "contracts",
  "heading": "What has been agreed",
  "story": "Contracts with clients and specialists are listed with their value and dates.",
  "pictures": [
    {
      "img": "app-list-contract",
      "w": 1600,
      "h": 1000,
      "title": "The list of contracts"
    }
  ],
  "see": [
    "Account, contract number, type, project, dates and value.",
    "Columns sort to find the largest or the ones ending soonest."
  ],
  "why": "Commitments are visible to everyone who has to honour them."
};

export default function ConContracts() {
  return <Showcase of={con} {...page} />;
}
