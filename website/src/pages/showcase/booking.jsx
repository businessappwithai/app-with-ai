import Showcase from "../../showcase/Showcase";

const page = {
  "page": "booking",
  "heading": "Making the next appointment",
  "story": "Before Vikram leaves, Anil books his follow-up.",
  "pictures": [
    {
      "img": "app-new-appointment",
      "w": 1600,
      "h": 1000,
      "title": "The new appointment form"
    }
  ],
  "see": [
    "Ten of the 28 fields are required.",
    "Patient and hospital are picked from the records that already exist.",
    "Department and doctor wait for the earlier choices, so the lists stay short.",
    "Date and time use a calendar, and the type of visit is a list."
  ],
  "why": "Choosing from what exists keeps bookings tied to real patients, doctors and departments."
};

export default function Booking() {
  return <Showcase {...page} />;
}
