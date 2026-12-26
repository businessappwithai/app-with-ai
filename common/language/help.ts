/**
 * The help a model writes: for the application, each window, tab and field.
 *
 *   %%meta help: What the application is for and who works in it.
 *   %%entity Account help: What a record of this window is, and when one is made.
 *   %%entity Account help: How it is worked, and what depends on it.
 *   %%tab Account help: What a person does on this tab.
 *   %%field Account.name help: What is expected, and what reads it.
 *
 * A directive written more than once for the same subject is that many
 * paragraphs, in the order written. The checker, the generator and the
 * translation reader all read through this module. Pure: no node:fs.
 */

export interface ModelHelp {
  application: string | undefined;
  entities: Map<string, HelpText>;
  tabs: Map<string, HelpText>;
  /** Keyed `Entity.column`. */
  fields: Map<string, HelpText>;
}

export interface HelpText {
  text: string;
  /** The first line that writes it. */
  line: number;
}

const APPLICATION = /^\s*%%meta\s+help\s*:\s*(.+?)\s*$/;
const ENTITY = /^\s*%%entity\s+([A-Za-z_]\w*)\s+(?:help|description)\s*:\s*(.+?)\s*$/;
const TAB = /^\s*%%tab\s+([A-Za-z_]\w*)\s+help\s*:\s*(.+?)\s*$/;
const FIELD = /^\s*%%field\s+([A-Za-z_]\w*\.[A-Za-z_]\w*)\s+help\s*:\s*(.+?)\s*$/;

function add(map: Map<string, HelpText>, key: string, text: string, line: number): void {
  const known = map.get(key);
  if (known) known.text = `${known.text}\n\n${text}`;
  else map.set(key, { text, line });
}

export function readHelp(source: string): ModelHelp {
  const application: string[] = [];
  const entities = new Map<string, HelpText>();
  const tabs = new Map<string, HelpText>();
  const fields = new Map<string, HelpText>();

  for (const [index, text] of source.split("\n").entries()) {
    const line = index + 1;
    let found = APPLICATION.exec(text);
    if (found) {
      application.push(found[1]!);
      continue;
    }
    found = ENTITY.exec(text);
    if (found) {
      add(entities, found[1]!, found[2]!, line);
      continue;
    }
    found = TAB.exec(text);
    if (found) {
      add(tabs, found[1]!, found[2]!, line);
      continue;
    }
    found = FIELD.exec(text);
    if (found) add(fields, found[1]!, found[2]!, line);
  }

  return {
    application: application.length > 0 ? application.join("\n\n") : undefined,
    entities,
    tabs,
    fields,
  };
}
