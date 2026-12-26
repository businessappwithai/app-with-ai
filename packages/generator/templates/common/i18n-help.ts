/**
 * Help and description text in another language.
 *
 * A dictionary's help is composed: sentences the model wrote, and sentences the
 * seed builds from patterns ("Shows one {name} at a time."). Both are translated
 * sentence by sentence from `i18n/<language>/help.json`: an English sentence, or
 * a pattern of one, → the translation. No imports: it is pure.
 *
 * Placeholders: `{name}` one label, `{names}` a list of them, `{n}` a number.
 */

export type HelpMemory = Record<string, string>;

/** The translation of a label, or undefined when it has none. */
export type LabelLookup = (english: string) => string | undefined;

const BOUNDARY = /(?<=[.!?。])(?<!\b(?:e\.g|i\.e|vs|cf|approx)\.)\s+(?=[\p{Lu}\p{Lo}\p{Nd}"“(%])/u;

export function helpSentences(text: string): string[] {
  return text
    .split(/\n{2,}/)
    .flatMap((paragraph) => paragraph.trim().split(BOUNDARY))
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

interface Pattern {
  match: RegExp;
  holes: string[];
  text: string;
  weight: number;
}

function patternsOf(memory: HelpMemory): Pattern[] {
  return Object.entries(memory)
    .filter(([english]) => /\{(name|names|n)\d?\}/.test(english))
    .map(([english, text]) => {
      const holes: string[] = [];
      const source = english
        .split(/(\{(?:name|names|n)\d?\})/)
        .map((part) => {
          const hole = /^\{((?:name|names|n)\d?)\}$/.exec(part)?.[1];
          if (!hole) return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          holes.push(hole);
          return /^n\d?$/.test(hole) ? "(\\d+)" : "(.+?)";
        })
        .join("");
      const weight = english.replace(/\{\w+\}/g, "").length;
      return { match: new RegExp(`^${source}$`), holes, text, weight };
    })
    .sort((a, b) => b.weight - a.weight);
}

/** A translator for one language. */
export function helpTranslator(
  locale: string,
  memory: HelpMemory,
  label: LabelLookup
): (english: string) => string | undefined {
  const patterns = patternsOf(memory);
  const list = new Intl.ListFormat(locale, { type: "conjunction" });
  const word = (english: string) => label(english) ?? memory[english] ?? english;

  const sentence = (english: string): string | undefined => {
    const exact = memory[english];
    if (exact) return exact;
    for (const pattern of patterns) {
      const found = pattern.match.exec(english);
      if (!found) continue;
      const values = new Map(
        pattern.holes.map((hole, index) => {
          const value = found[index + 1]!;
          if (hole.startsWith("names")) {
            return [hole, list.format(value.split(/, | and /).map(word))];
          }
          return [hole, hole.startsWith("name") ? word(value) : value];
        })
      );
      return pattern.text.replace(/\{(\w+)\}/g, (whole, hole) => values.get(hole) ?? whole);
    }
    return undefined;
  };

  return (english) => {
    const whole = memory[english.trim()];
    if (whole) return whole;
    let found = false;
    const out = english
      .split(/\n{2,}/)
      .map((paragraph) =>
        helpSentences(paragraph)
          .map((each) => {
            const translated = sentence(each);
            if (translated) found = true;
            return translated ?? each;
          })
          .join(locale.startsWith("zh") ? "" : " ")
      )
      .join("\n\n");
    return found ? out : undefined;
  };
}
