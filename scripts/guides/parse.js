import { find, findAll, hasClass, parseHtml, text } from "./html.js";

export const itemCategories = [
  "weapons",
  "armor",
  "accessories",
  "buffsPotionsAmmo",
];

export function parseGuide(html, mod) {
  const stages = [];
  const warnings = [];
  let stage = null;
  let playerClass = null;

  function walk(node, context) {
    if (typeof node === "string" || isMention(node)) return;

    if (node.tag === "h2") {
      startStage(node);
      return;
    }

    if (mod.layout === "infocard") {
      context = enterInfocard(node, context);
    } else {
      context = enterTabber(node, context);
    }

    if (!context) return;

    if (node.tag === "details") context = { ...context, collapsed: true };
    if (node.tag === "summary") context = { ...context, collapsed: false };

    if (isItem(node, context)) addItem(node, context.category);

    let cell = 0;

    for (const child of node.children) {
      if (context.table && node.tag === "tr" && child.tag === "td") {
        walk(child, { ...context, category: itemCategories[cell++] });
      } else if (!(hasClass(node, "box") && hasClass(child, "title"))) {
        walk(child, context);
      }
    }
  }

  function startStage(heading) {
    const headline = find(heading, (node) => hasClass(node, "mw-headline"));
    const id = headline?.attrs.id;
    playerClass = null;

    if (!Object.hasOwn(mod.stages, id ?? "")) {
      stage = null;
      return;
    }

    const image = find(heading, (node) => node.tag === "img");

    stage = {
      id,
      title: mod.stages[id].title ?? text(headline),
      image: image && originalImage(image.attrs.src),
      classes: [],
    };
    stages.push(stage);
  }

  function startClass(name) {
    playerClass = null;
    if (!stage) return;

    if (!Object.hasOwn(mod.classes, name)) {
      warnings.push(`Unknown class "${name}" in stage ${stage.id}`);
      return;
    }

    const className = mod.classes[name];
    playerClass = stage.classes.find((entry) => entry.class === className);

    if (!playerClass) {
      playerClass = {
        class: className,
        ...Object.fromEntries(itemCategories.map((category) => [category, []])),
      };
      stage.classes.push(playerClass);
    }
  }

  function enterInfocard(node, context) {
    if (node.tag !== "div") return context;

    if (hasClass(node, "infocard")) {
      const group = find(node, (child) => hasClass(child, "hgroup"));
      const main = group && find(group, (child) => hasClass(child, "main"));
      startClass(main ? text(main) : "");

      return { ...context, card: true };
    }

    if (!hasClass(node, "box") || !context.card || context.category) {
      return context;
    }

    if (!playerClass) return context;

    const title = node.children.find((child) => hasClass(child, "title"));
    const label = title ? text(title) : "";
    const match = mod.categories.find(([pattern]) =>
      pattern.test(label.toLowerCase()),
    );

    if (!match) {
      warnings.push(
        `Unknown box "${label}" in stage ${stage.id}, class ${playerClass.class}`,
      );
      return null;
    }

    return { ...context, category: match[1] };
  }

  function enterTabber(node, context) {
    if (node.tag === "article" && hasClass(node, "tabber__panel")) {
      // A panel inside a class panel is a sub-tab of that class.
      if (context.panel) return context;

      startClass(node.attrs.id?.replace(/-\d+$/, "") ?? "");

      return { ...context, panel: true };
    }

    if (node.tag === "table" && hasClass(node, "terraria")) {
      return { ...context, table: true };
    }

    return context;
  }

  function isItem(node, context) {
    if (node.tag !== "span" || !hasClass(node, mod.itemClass)) return false;

    return !context.collapsed || hasClass(node, "break");
  }

  function addItem(node, category) {
    if (!playerClass || !category) return;

    const anchor = findAll(node, (child) => child.tag === "a").find(
      (link) => !find(link, (child) => child.tag === "img") && itemName(link),
    );
    const image = find(node, (child) => child.tag === "img");
    if (!anchor || !image?.attrs.src) return;
    if (mod.groupHeadings?.includes(anchor.attrs.href)) return;

    const name = itemName(anchor);
    const items = playerClass[category];
    if (items.some((item) => item.name === name)) return;

    items.push({
      name,
      link: absolute(anchor.attrs.href ?? ""),
      image: originalImage(image.attrs.src),
    });
  }

  function absolute(url) {
    return url.startsWith("/") ? `https://${mod.host}${url}` : url;
  }

  function originalImage(src) {
    return absolute(src)
      .replace(/\?.*$/, "")
      .replace(/\/images\/thumb\/([^/]+)\/\d+px-[^/]+$/, "/images/$1");
  }

  walk(parseHtml(html), {});

  const order = Object.values(mod.classes);

  for (const { classes } of stages) {
    classes.sort((a, b) => order.indexOf(a.class) - order.indexOf(b.class));
  }

  return { stages, warnings };
}

function isMention(node) {
  return (
    hasClass(node, "tooltip") ||
    (node.tag === "sup" && hasClass(node, "reference"))
  );
}

function itemName(anchor) {
  return text(anchor)
    .replace(/[\u200b\u200e\u200f]/g, "")
    .trim();
}
