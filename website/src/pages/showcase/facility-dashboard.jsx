import Showcase from "../../showcase/Showcase";

const page = {
  "page": "facility-dashboard",
  "heading": "Three sites side by side",
  "story": "The hospital group has a hospital, a clinic and a diagnostic centre.",
  "pictures": [
    {
      "img": "rep-dash-facility",
      "w": 1600,
      "h": 1000,
      "title": "The facility manager’s dashboard"
    }
  ],
  "see": [
    "Sites by type and by state.",
    "Departments by type across the group.",
    "“Edit Layout” lets the manager rearrange the tiles."
  ],
  "why": "Group-level questions are answered without collecting returns from each site."
};

export default function FacilityDashboard() {
  return <Showcase {...page} />;
}
