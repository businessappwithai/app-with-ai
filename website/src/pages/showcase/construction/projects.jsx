import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "projects",
  "heading": "Every job in one list",
  "story": "Twelve projects are on the books, from a civic centre to a data hall.",
  "pictures": [
    {
      "img": "app-list-project",
      "w": 1600,
      "h": 1000,
      "title": "The list of projects"
    }
  ],
  "see": [
    "Each project has its number, client, type, status and dates.",
    "Columns sort, and “CSV” downloads the list.",
    "“Waiting for me” narrows lists to what needs the person signed in."
  ],
  "why": "Nobody keeps their own private spreadsheet of what is live."
};

export default function ConProjects() {
  return <Showcase of={con} {...page} />;
}
