/**
 * The Logic step's help, one Markdown file per editor.
 *
 * Kept as `.md` beside the application rather than as JSX so the words can be
 * read, reviewed and changed without touching a component — and so a reviewer
 * can hold them against the editors they describe. `?raw` inlines each file at
 * build time; nothing is fetched at run time, so the help works offline and in
 * the same bundle as the screen it explains.
 *
 * `help-content.test.ts` holds each page to the editor it documents: every
 * event, step type and outcome the editor offers must appear on its page, so a
 * control added to an editor without a word of help fails a test.
 */

import businessRules from "./business-rules.md?raw";
import lifecycle from "./lifecycle.md?raw";
import overview from "./overview.md?raw";
import processSteps from "./process.md?raw";
import status from "./status.md?raw";
import { tr } from "../../i18n/translate";

export type HelpTopicId = "overview" | "rules" | "lifecycle" | "status" | "process";

export interface HelpTopic {
  id: HelpTopicId;
  /** The tab label. */
  label: string;
  markdown: string;
}

export const HELP_TOPICS: readonly HelpTopic[] = [
  {
    id: "overview",
    get label() {
      return tr("index.overview");
    },
    markdown: overview,
  },
  {
    id: "rules",
    get label() {
      return tr("index.businessRules");
    },
    markdown: businessRules,
  },
  {
    id: "lifecycle",
    get label() {
      return tr("index.lifecycle");
    },
    markdown: lifecycle,
  },
  {
    id: "status",
    get label() {
      return tr("index.status");
    },
    markdown: status,
  },
  {
    id: "process",
    get label() {
      return tr("index.process");
    },
    markdown: processSteps,
  },
];

export function helpTopic(id: HelpTopicId): HelpTopic {
  return HELP_TOPICS.find((topic) => topic.id === id) ?? (HELP_TOPICS[0] as HelpTopic);
}
