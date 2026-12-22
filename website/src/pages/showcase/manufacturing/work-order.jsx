import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "work-order",
  "heading": "Tomorrow morning at Northwind",
  "story": "The pump job is booked, critical, and given to a technician.",
  "pictures": [
    {
      "img": "app-record-workorder",
      "w": 1600,
      "h": 1000,
      "title": "A work order"
    }
  ],
  "see": [
    "The state reads “Scheduled”, with “Move to…” for dispatch and beyond.",
    "The case, the machine, the time, the technician and the estimated cost are together."
  ],
  "why": "Anyone covering can pick the job up where it is."
};

export default function MfgWorkOrder() {
  return <Showcase of={mfg} {...page} />;
}
