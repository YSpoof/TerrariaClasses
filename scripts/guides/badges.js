import desfetch from "desfetch";

const headers = { "User-Agent": "terraria-classes-guide-updater" };
const batchSize = 50;
const vanillaHost = "terraria.wiki.gg";
const vanillaPrefix = "tgc";

const COMMENT = /<!--[\s\S]*?-->/g;
const SELF_CLOSING_REFERENCE = /<ref[^>]*\/>/g;
const REFERENCE = /<ref[\s\S]*?<\/ref>/g;
// Infoboxes and boilerplate whose words do not describe the weapon itself.
const DROPPED_TEMPLATE =
  /^\{\{\s*(history|master template[^|}]*|drop infobox|item drops infobox|recipes|language info|exclusive)\b/i;
const TEMPLATE_BRACES = /\{\{|\}\}/g;
const HEADING = /^(==+)\s*(.*?)\s*=+\s*$/;
const DROPPED_SECTION =
  /^(notes?|tips?|trivia|history|crafting|recipes?|used in|see also|gallery|references|achievements?|footnotes)\b/i;
const FILE_LINK = /\[\[(?:File|Image):(?:[^\[\]]|\[\[[^\]]*\]\])*\]\]/gi;
const MEDIA_PARAMETER =
  /^\s*\|\s*(sound\d*(text)?|image\d*(caption)?|proj\d*(caption|size)?|listcat|tags)\s*=.*$/gim;
const LINK = /\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g;
const BOLD_OR_ITALIC = /'''?/g;
const SENTENCE_BREAK = /(?<=[.!?])\s+|\n|<br\s*\/?>/;

const PIERCING =
  /\b(pierc(e|es|ed|ing)|penetrat(e|es|ed|ing|ion))\b|\b(pass(es|ing)?|go(es|ing)?|travels?|flies|fly|cuts?|slic(e|es|ing))\s+through\s+(multiple |several |all )?(enemies|enemy|foes|targets)\b/i;
// Negations, and mentions about tiles or armor instead of enemies.
const NOT_PIERCING =
  /\b(non-?pierc\w*|(do|does|can|will)( not|n't|not)\s+(\w+\s+){0,2}?(pierce|penetrate)|cannot\s+(\w+\s+){0,2}?(pierce|penetrate)|neither\b[^.,;]*?pierc\w*[^.,;]*|no(t)? pierc\w*|unable to pierce|without piercing|wall[- ]pierc\w*|armor[- ]pierc\w*|pierc\w* (through )?(tiles|blocks|walls|armor|defense)|armor penetration)\b/gi;
const HOMING =
  /\bhoming\b|\bhom(es|ed)\b|\bhome\s+(in|on|onto|into|towards?)\b|\b(will|can|then|occasionally|always|weakly|slightly|aggressively|which)\s+home\b|\bseek(s|ing|er)?\b|\bchas(e|es|ing)\s+(after\s+)?(down\s+)?(enemies|foes|targets?|them|their target)\b/i;
// Negations, and "home" as a place.
const NOT_HOMING =
  /\b((do|does|can|will)( not|n't|not)|cannot|no(t)?|non-?|without|lacks?( of)?|never)\s*(\w+\s+){0,2}?(hom\w*|seek\w*)|\ba home\b|\bto home\b(?! in)/gi;
// Following the player's cursor is not homing.
const FOLLOWS_CURSOR =
  /\b(hom(e|es|ing)|seek(s|ing)?|chas(e|es|ing))\s+(\w+\s+){0,3}?(cursor|mouse)\b/gi;

function findTemplateEnd(text, start) {
  let depth = 0;
  TEMPLATE_BRACES.lastIndex = start;

  for (const { 0: braces, index } of text.matchAll(TEMPLATE_BRACES)) {
    depth += braces === "{{" ? 1 : -1;
    if (!depth) return index + braces.length;
  }

  return text.length;
}

function removeTemplates(text) {
  let output = "";
  let index = 0;

  while (index < text.length) {
    if (DROPPED_TEMPLATE.test(text.slice(index, index + 80))) {
      index = findTemplateEnd(text, index);
    } else {
      output += text[index];
      index += 1;
    }
  }

  return output;
}

function removeSections(text) {
  // Heading level of the section being dropped, 0 while keeping lines.
  let droppedLevel = 0;

  const isKept = (line) => {
    const heading = line.match(HEADING);

    if (heading) {
      const level = heading[1].length;
      if (droppedLevel && level > droppedLevel) return false;
      droppedLevel = DROPPED_SECTION.test(heading[2]) ? level : 0;
    }

    return !droppedLevel;
  };

  return text.split("\n").filter(isKept).join("\n");
}

function cleanWikitext(wikitext) {
  const withoutHidden = wikitext
    .replace(COMMENT, " ")
    .replace(SELF_CLOSING_REFERENCE, " ")
    .replace(REFERENCE, " ");

  return removeSections(removeTemplates(withoutHidden))
    .replace(FILE_LINK, " ")
    .replace(MEDIA_PARAMETER, " ")
    .replace(LINK, "$1")
    .replace(BOLD_OR_ITALIC, "");
}

function mentionsHoming(sentence) {
  return HOMING.test(
    sentence.replace(NOT_HOMING, " ").replace(FOLLOWS_CURSOR, " "),
  );
}

function mentionsPiercing(sentence) {
  return PIERCING.test(sentence.replace(NOT_PIERCING, " "));
}

export function detectBadges(wikitext) {
  const sentences = cleanWikitext(wikitext)
    .split(SENTENCE_BREAK)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
  const badges = [];

  if (sentences.some(mentionsHoming)) badges.push("homing");
  if (sentences.some(mentionsPiercing)) badges.push("piercing");

  return badges;
}

async function queryWiki(host, parameters) {
  const query = new URLSearchParams(parameters);
  const { data, error } = await desfetch(`https://${host}/api.php?${query}`, {
    headers,
    parse: (response) => response.json(),
  });
  const reason = error?.message ?? data.error?.info;

  if (reason) {
    throw new Error(`Cannot fetch item pages from ${host}: ${reason}`);
  }

  return data;
}

async function fetchBatch(host, titles) {
  const normalized = new Map();
  const redirects = new Map();
  const interwiki = new Map();
  const contents = new Map();
  let continuation;

  do {
    const data = await queryWiki(host, {
      action: "query",
      prop: "revisions",
      rvprop: "content",
      rvslots: "main",
      redirects: "1",
      titles: titles.join("|"),
      format: "json",
      formatversion: "2",
      ...continuation,
    });

    for (const { from, to } of data.query.normalized ?? []) {
      normalized.set(from, to);
    }
    for (const { from, to } of data.query.redirects ?? []) {
      redirects.set(from, to);
    }
    for (const { title, iw } of data.query.interwiki ?? []) {
      interwiki.set(title, iw);
    }
    for (const { title, revisions } of data.query.pages ?? []) {
      const content = revisions?.[0]?.slots?.main?.content;
      if (content) contents.set(title, content);
    }

    continuation = data.continue;
  } while (continuation);

  return { normalized, redirects, interwiki, contents };
}

// Resolves a requested title to its page text or its vanilla wiki title.
function findPage(title, { normalized, redirects, interwiki, contents }) {
  const visited = new Set();
  let target = normalized.get(title) ?? title;

  while (redirects.has(target) && !visited.has(target)) {
    visited.add(target);
    target = redirects.get(target);
  }

  const isVanilla = interwiki.get(target) === vanillaPrefix;

  return {
    text: contents.get(target) ?? "",
    vanillaTitle: isVanilla
      ? target.slice(target.indexOf(":") + 1)
      : undefined,
  };
}

async function fetchPages(host, titles) {
  const distinct = [...new Set(titles)];
  const pages = new Map();

  for (let start = 0; start < distinct.length; start += batchSize) {
    const batch = distinct.slice(start, start + batchSize);
    const response = await fetchBatch(host, batch);

    for (const title of batch) {
      pages.set(title, findPage(title, response));
    }
  }

  return pages;
}

function parseLink(link) {
  const { host, pathname } = new URL(link);
  const path = pathname.replace(/^\/wiki\//, "");
  const title = decodeURIComponent(path).replaceAll("_", " ");

  return { link, host, title };
}

export async function fetchBadges(links) {
  const items = [...new Set(links)].map(parseLink);
  const badges = new Map();
  const vanillaItems = [];
  const withoutPage = [];

  const setBadges = (link, text) => {
    if (!text) withoutPage.push(link);
    badges.set(link, detectBadges(text));
  };

  for (const [host, hostItems] of Map.groupBy(items, (item) => item.host)) {
    const titles = hostItems.map((item) => item.title);
    const pages = await fetchPages(host, titles);

    for (const { link, title } of hostItems) {
      const { text, vanillaTitle } = pages.get(title);

      if (vanillaTitle) {
        vanillaItems.push({ link, title: vanillaTitle });
      } else {
        setBadges(link, text);
      }
    }
  }

  const vanillaTitles = vanillaItems.map((item) => item.title);
  const vanillaPages = await fetchPages(vanillaHost, vanillaTitles);

  for (const { link, title } of vanillaItems) {
    setBadges(link, vanillaPages.get(title).text);
  }

  if (withoutPage.length) {
    console.warn(`No wiki page text, so no badges, for:\n${withoutPage.join("\n")}`);
  }

  return badges;
}
