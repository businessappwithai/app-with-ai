import Showcase from "../../../showcase/Showcase";
import mfg from "../../../showcase/manufacturing.jsx";

const page = {
  "page": "chat-safety",
  "heading": "An agent works inside your workflows",
  "story": "The first question about an assistant is what stops it doing something it should not.",
  "pictures": [
    {
      "img": "c-change",
      "w": 1600,
      "h": 1000,
      "title": "The assistant proposes a change and waits"
    },
    {
      "img": "app-rule",
      "w": 1600,
      "h": 1000,
      "title": "A rule drawn as a diagram, which applies to the agent too"
    }
  ],
  "see": [
    "The assistant has no private route into the database. It works through an MCP server (a standard way for AI agents to use software) that is part of the company system’s own web application.",
    "It signs in as the person using it, so it can see and do only what that person may.",
    "What it enters is checked like anything typed on a screen: required fields, the company’s rules, its workflows and the order of steps. A finished, locked record stays locked.",
    "Those rules and workflows are diagrams the company can read and change.",
    "This assistant waits for a person to press “Confirm” before saving a change it proposes. Another agent connected the same way meets the same sign-in and checks, but not that button.",
    "The system can run on the company’s own servers, with a language model hosted there too, so customer information need not leave the company."
  ],
  "why": "A mistaken or misbehaving agent cannot step around your workflows. It can still do what the signed-in person is allowed to do, so give access as carefully as you would to a colleague."
};

export default function MfgChatSafety() {
  return <Showcase of={mfg} {...page} />;
}
