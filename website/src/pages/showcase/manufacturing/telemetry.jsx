import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "telemetry",
  "heading": "The machine speaks first",
  "story": "Connected machines send events such as high vibration, low pressure or service due.",
  "pictures": [
    {
      "img": "app-list-telemetry_event",
      "w": 1600,
      "h": 1000,
      "title": "Telemetry events"
    }
  ],
  "see": [
    "Each line has the machine, the severity, the kind of event, when it happened and the value.",
    "The model includes an automatic step for critical events.",
    "In this demonstration the events are made-up sample data."
  ],
  "why": "A problem can be on the list before the customer picks up the phone."
};

export default function MfgTelemetry() {
  return <Showcase of={mfg} {...page} />;
}
