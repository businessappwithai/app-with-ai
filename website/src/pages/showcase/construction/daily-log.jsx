import Showcase from "../../../showcase/Showcase";
import con from "../../../showcase/construction.jsx";

const page = {
  "page": "daily-log",
  "heading": "What happened today",
  "story": "The site manager writes the day down: people on site, weather, work done and delays.",
  "pictures": [
    {
      "img": "app-list-daily_log",
      "w": 1600,
      "h": 1000,
      "title": "Daily logs across sites"
    },
    {
      "img": "app-record-dailylog",
      "w": 1600,
      "h": 1000,
      "title": "Today at Riverside"
    }
  ],
  "see": [
    "64 people on site, clear weather, level 3 slab poured and half a day lost to the crane.",
    "The log is tied to the project and the site."
  ],
  "why": "What happened on a given day can be found months later."
};

export default function ConDailyLog() {
  return <Showcase of={con} {...page} />;
}
