// Reads a page of the site as translatable segments, and writes it back in another
// language. The English document is never reformatted: a translation only replaces
// the slices that hold words, so everything else stays byte for byte.
//
// A segment is a run of inline content ("Read the <g1>guide</g1> first"). Inline
// elements become <gN>…</gN>, and anything with no words in it (code, pictures,
// icons, line breaks) becomes <xN/>, so a translator can move them but not edit them.

const INLINE = new Set(
  "a abbr b bdi bdo br cite code data dfn em i img input kbd label mark q s samp small span strong sub sup svg time u var wbr".split(" ")
);
const VOID = new Set("area base br col embed hr img input link meta source track wbr".split(" "));
const OPAQUE = new Set("code pre script style svg textarea".split(" "));
export const TEXT_ATTRS = ["alt", "title", "aria-label", "placeholder"];

const TOKEN = /<!--[\s\S]*?-->|<![^>]*>|<\/?[A-Za-z][^\s/>]*(?:"[^"]*"|'[^']*'|[^'">])*>/g;
const HAS_WORDS = /\p{L}{2}/u;
const words = (s) => HAS_WORDS.test(s.replace(/&[#\w]+;/g, " "));

export function parse(source) {
  const root = { type: "el", name: "#root", start: 0, openEnd: 0, closeStart: source.length, end: source.length, children: [] };
  const stack = [root];
  const add = (node) => stack[stack.length - 1].children.push(node);
  let at = 0;
  TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(source); m; m = TOKEN.exec(source)) {
    if (m.index > at) add({ type: "text", start: at, end: m.index });
    const token = m[0];
    const end = m.index + token.length;
    at = end;
    if (token.startsWith("<!")) {
      add({ type: "comment", start: m.index, end });
      continue;
    }
    const closing = token[1] === "/";
    const name = token.slice(closing ? 2 : 1).match(/^[^\s/>]+/)[0].toLowerCase();
    if (closing) {
      const i = stack.map((n) => n.name).lastIndexOf(name);
      if (i > 0) {
        for (const node of stack.splice(i)) {
          node.closeStart = node.closeStart ?? m.index;
          node.end = node.end ?? m.index;
        }
        stack[stack.length - 1].children.at(-1).end = end;
      }
      continue;
    }
    if (OPAQUE.has(name)) {
      const close = new RegExp(`</${name}\\s*>`, "ig");
      close.lastIndex = end;
      const c = token.endsWith("/>") ? null : close.exec(source);
      const stop = c ? close.lastIndex : end;
      add({ type: "opaque", name, start: m.index, openEnd: end, end: stop });
      at = TOKEN.lastIndex = stop;
      continue;
    }
    const node = { type: "el", name, start: m.index, openEnd: end, children: [] };
    add(node);
    if (VOID.has(name) || token.endsWith("/>")) {
      node.closeStart = node.end = end;
    } else {
      stack.push(node);
    }
  }
  if (at < source.length) add({ type: "text", start: at, end: source.length });
  for (const node of stack.slice(1)) node.closeStart = node.end = source.length;
  return root;
}

function isInline(node) {
  if (node.type === "text" || node.type === "comment") return true;
  if (node.name === "script" || node.name === "style" || node.name === "pre" || node.name === "textarea") return false;
  return INLINE.has(node.name) && (node.children ?? []).every(isInline);
}

const textOf = (source, node) =>
  node.type === "text" ? source.slice(node.start, node.end) : node.type === "el" ? node.children.map((c) => textOf(source, c)).join(" ") : "";

const isBlank = (source, node) =>
  node.type === "comment" || (node.type === "text" && !source.slice(node.start, node.end).trim());

function serialize(source, nodes) {
  const map = [];
  const walk = (node) => {
    if (node.type === "comment") return "";
    if (node.type === "text") return source.slice(node.start, node.end).replaceAll("<", "&lt;");
    const n = map.push(node);
    if (node.type === "el" && words(textOf(source, node))) return `<g${n}>${node.children.map(walk).join("")}</g${n}>`;
    return `<x${n}/>`;
  };
  const text = nodes.map(walk).join("").replace(/\s+/g, " ").trim();
  return { text, map };
}

export function segments(source) {
  const found = [];
  const run = (nodes) => {
    let list = [...nodes];
    const drop = (n) => isBlank(source, n) || n.type === "opaque" || (n.type === "el" && !words(textOf(source, n)));
    while (list.length && drop(list[0])) list.shift();
    while (list.length && drop(list.at(-1))) list.pop();
    if (!list.length || !words(list.map((n) => textOf(source, n)).join(" "))) return;
    if (list.length === 1 && list[0].type === "el") return container(list[0]);
    let start = list[0].start;
    let end = list.at(-1).end;
    while (/\s/.test(source[start])) start++;
    while (/\s/.test(source[end - 1])) end--;
    found.push({ start, end, ...serialize(source, list) });
  };
  const container = (node) => {
    let pending = [];
    for (const child of node.children ?? []) {
      if (isInline(child)) pending.push(child);
      else {
        run(pending);
        pending = [];
        container(child);
      }
    }
    run(pending);
  };
  container(parse(source));
  return found;
}

const ENTITY_ATTR = (value) => value.replaceAll('"', "&quot;").replaceAll("<", "&lt;");

/** Every attribute value of an opening tag, rewritten by `change(tag, name, value)`. */
export function mapAttrs(tag, change) {
  const name = tag.match(/^<([^\s/>]+)/)?.[1]?.toLowerCase();
  if (!name) return tag;
  return tag.replace(/(\s)([^\s=/>"']+)(\s*=\s*)("([^"]*)"|'([^']*)')/g, (all, space, attr, eq, quoted, a, b) => {
    const value = a ?? b;
    const next = change(name, attr.toLowerCase(), value);
    return next === value ? all : `${space}${attr}${eq}"${ENTITY_ATTR(next)}"`;
  });
}

/** Attribute texts a translator has to see: what is on screen or read aloud. */
export function attributeTexts(source) {
  const out = [];
  for (const m of source.replace(/<!--[\s\S]*?-->|<(script|style|pre)\b[\s\S]*?<\/\1>/gi, "").matchAll(TOKEN)) {
    if (m[0][1] === "/" || m[0][1] === "!") continue;
    mapAttrs(m[0], (tag, attr, value) => {
      if ((TEXT_ATTRS.includes(attr) || (tag === "input" && attr === "value" && /type=["'](button|submit)/.test(m[0]))) && words(value)) out.push(value);
      return value;
    });
  }
  return out;
}

/** Whether a translation keeps exactly the placeholders of its source, properly nested. */
export function fits(sourceText, translated) {
  const tokens = (s) => s.match(/<\/?g\d+>|<x\d+\/>/g) ?? [];
  if (tokens(sourceText).sort().join() !== tokens(translated).sort().join()) return false;
  const open = [];
  for (const t of tokens(translated)) {
    if (t.startsWith("<g")) open.push(t.slice(2, -1));
    else if (t.startsWith("</g") && open.pop() !== t.slice(3, -1)) return false;
  }
  return !open.length && !translated.replace(/<\/?g\d+>|<x\d+\/>/g, "").includes("<");
}

/**
 * The document with `translate(text)` in place of each segment (undefined keeps the
 * English) and `tag(openingTag)` applied to every opening tag.
 */
export function rewrite(source, translate, tag = (t) => t) {
  const tags = (slice) =>
    slice.replace(/<!--[\s\S]*?-->|(<(script|style)\b(?:"[^"]*"|'[^']*'|[^'">])*>)([\s\S]*?<\/\2>)|<[A-Za-z][^\s/>]*(?:"[^"]*"|'[^']*'|[^'">])*>/gi, (m, open, _n, rest) =>
      m.startsWith("<!--") ? m : open ? tag(open) + rest : tag(m)
    );
  let out = "";
  let at = 0;
  for (const segment of segments(source)) {
    const translated = translate(segment.text);
    if (translated === undefined || !fits(segment.text, translated)) continue;
    const filled = translated.replace(/<(\/?)g(\d+)>|<x(\d+)\/>/g, (_m, close, g, x) => {
      const node = segment.map[Number(g ?? x) - 1];
      if (x) return tags(source.slice(node.start, node.end));
      return close ? source.slice(node.closeStart, node.end) : tags(source.slice(node.start, node.openEnd));
    });
    out += tags(source.slice(at, segment.start)) + filled;
    at = segment.end;
  }
  return out + tags(source.slice(at));
}
