const markupPattern =
  /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
const attributePattern =
  /([^\s=/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+)))?/g;
const voidTags = new Set([
  "img",
  "br",
  "hr",
  "input",
  "link",
  "meta",
  "wbr",
  "source",
  "col",
]);
const namedEntities = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
};

function decodeEntities(value) {
  return value.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
    if (!entity.startsWith("#")) return namedEntities[entity] ?? match;

    const hex = entity[1].toLowerCase() === "x";
    const code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);

    return code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

function parseAttributes(source) {
  const attrs = {};

  for (const [, name, double, single, bare] of source.matchAll(
    attributePattern,
  )) {
    attrs[name.toLowerCase()] = decodeEntities(double ?? single ?? bare ?? "");
  }

  return attrs;
}

export function parseHtml(html) {
  const root = { tag: "root", attrs: {}, children: [] };
  const stack = [root];
  let textStart = 0;

  const appendText = (end) => {
    if (end > textStart) {
      stack.at(-1).children.push(html.slice(textStart, end));
    }
  };

  for (const match of html.matchAll(markupPattern)) {
    const [markup, slash, name, rest] = match;
    appendText(match.index);
    textStart = match.index + markup.length;

    if (!name) continue;

    const tag = name.toLowerCase();

    if (slash) {
      const open = stack.findLastIndex((node) => node.tag === tag);
      if (open > 0) stack.length = open;
      continue;
    }

    const node = { tag, attrs: parseAttributes(rest), children: [] };
    stack.at(-1).children.push(node);

    if (!voidTags.has(tag) && !rest.endsWith("/")) stack.push(node);
  }

  appendText(html.length);

  return root;
}

export function hasClass(node, name) {
  return node.attrs?.class?.split(/\s+/).includes(name) ?? false;
}

function rawText(node) {
  if (typeof node === "string") return node;

  return node.children.map(rawText).join("");
}

export function text(node) {
  return decodeEntities(rawText(node)).replace(/\s+/g, " ").trim();
}

export function find(node, predicate) {
  for (const child of node.children) {
    if (typeof child === "string") continue;
    if (predicate(child)) return child;

    const found = find(child, predicate);
    if (found) return found;
  }
}

export function findAll(node, predicate) {
  return node.children.flatMap((child) => {
    if (typeof child === "string") return [];

    const nested = findAll(child, predicate);

    return predicate(child) ? [child, ...nested] : nested;
  });
}
