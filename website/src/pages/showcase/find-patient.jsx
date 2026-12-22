import Showcase from "../../showcase/Showcase";

const page = {
  "page": "find-patient",
  "heading": "“I’m Aarav, I have an appointment”",
  "story": "Anil types the first name and the list narrows while the patient is still talking.",
  "pictures": [
    {
      "img": "app-quicksearch",
      "w": 1600,
      "h": 1000,
      "title": "Searching the patient list for “Aarav”"
    }
  ],
  "see": [
    "The search box holds “Aarav”; six patients match on this page.",
    "Each row shows the medical record number, date of birth, gender, blood group, phone and email, so two people with the same first name can be told apart.",
    "The national health ID (Abha number) is partly hidden.",
    "“CSV” downloads the list, and the arrows at the bottom turn the page."
  ],
  "why": "Picking the wrong patient is a serious mistake. The details needed to tell people apart are on the same line."
};

export default function FindPatient() {
  return <Showcase {...page} />;
}
