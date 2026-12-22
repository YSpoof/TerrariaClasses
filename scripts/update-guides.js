import { existsSync } from "node:fs";
import { mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import desfetch from "desfetch";
import { fetchBadges } from "./guides/badges.js";
import { mods } from "./guides/mods.js";
import { itemCategories, parseGuide } from "./guides/parse.js";

const headers = { "User-Agent": "terraria-classes-guide-updater" };
const publicDir = new URL("../public/", import.meta.url);
const downloadLimit = 5;

function iconPath(directory, imageUrl) {
  const segment = new URL(imageUrl).pathname.split("/").at(-1);
  const file = decodeURIComponent(segment).replace(/[^A-Za-z0-9._()-]/g, "_");

  return `${directory}/${file}`;
}

async function fetchPage(host, page) {
  const query = new URLSearchParams({
    action: "parse",
    page,
    prop: "text",
    format: "json",
    formatversion: "2",
  });
  const { data, error } = await desfetch(`https://${host}/api.php?${query}`, {
    headers,
    parse: (response) => response.json(),
  });
  const reason = error?.message ?? data.error?.info;

  if (reason) throw new Error(`Cannot fetch ${host} ${page}: ${reason}`);

  return data.parse.text;
}

function countItems(entry) {
  return itemCategories.reduce(
    (total, category) => total + (entry?.[category].length ?? 0),
    0,
  );
}

function findProblems(mod, stages, warnings) {
  const problems = [...warnings];

  for (const id of Object.keys(mod.stages)) {
    const stage = stages.find((candidate) => candidate.id === id);

    if (!stage) {
      problems.push(`Missing stage ${id}`);
      continue;
    }

    if (!mod.stages[id].icon && !stage.image) {
      problems.push(`No image for stage ${id}`);
    }

    for (const name of Object.values(mod.classes)) {
      const entry = stage.classes.find((candidate) => candidate.class === name);
      if (!countItems(entry)) {
        problems.push(`No items for class ${name} in stage ${id}`);
      }
    }
  }

  return problems;
}

function weaponLinks(stages) {
  return stages.flatMap((stage) =>
    stage.classes.flatMap((entry) => entry.weapons.map((item) => item.link)),
  );
}

function buildOutput(mod, stages, badges) {
  const icons = new Map();

  const addIcon = (directory, imageUrl) => {
    const path = iconPath(directory, imageUrl);
    const taken = icons.get(path) ?? imageUrl;

    if (taken !== imageUrl) {
      throw new Error(`Icons ${taken} and ${imageUrl} share the path ${path}`);
    }

    icons.set(path, imageUrl);

    return path;
  };

  const buildItem = (category, { name, link, image }) => {
    const item = { name, icon: addIcon("items", image), link };
    const attributes = badges.get(link);

    if (category === "weapons" && attributes?.length) {
      item.attributes = attributes;
    }

    return item;
  };

  const data = stages.map((stage) => ({
    title: stage.title,
    icon: mod.stages[stage.id].icon ?? addIcon("game-stages", stage.image),
    color: mod.stages[stage.id].color,
    classes: stage.classes.map((entry) => {
      const output = { class: entry.class };

      for (const category of itemCategories) {
        output[category] = entry[category].map((item) =>
          buildItem(category, item),
        );
      }

      return output;
    }),
  }));

  return { data, icons };
}

async function downloadIcon(imageUrl, target) {
  const { data, error } = await desfetch(imageUrl, {
    headers,
    parse: (response) => {
      const type = response.headers.get("content-type") ?? "";
      if (!type.startsWith("image/")) throw new Error(`not an image: ${type}`);

      return response.bytes();
    },
  });

  if (error) return `Cannot download ${imageUrl}: ${error.message}`;

  const partial = new URL(`${target.href}.part`);
  await mkdir(new URL(".", target), { recursive: true });
  await writeFile(partial, data);
  await rename(partial, target);
}

async function downloadIcons(assetsDir, icons) {
  const missing = [...icons]
    .map(([path, imageUrl]) => ({
      imageUrl,
      target: new URL(`${assetsDir}/${path}`, publicDir),
    }))
    .filter(({ target }) => !existsSync(target));
  const queue = missing.values();
  const failures = [];

  const worker = async () => {
    for (const { imageUrl, target } of queue) {
      const failure = await downloadIcon(imageUrl, target);
      if (failure) failures.push(failure);
    }
  };

  await Promise.all(Array.from({ length: downloadLimit }, worker));

  return { downloaded: missing.length - failures.length, failures };
}

async function removeUnusedItemIcons(assetsDir, icons) {
  const directory = new URL(`${assetsDir}/items/`, publicDir);
  const unused = (await readdir(directory)).filter(
    (file) => !icons.has(`items/${file}`),
  );

  await Promise.all(unused.map((file) => rm(new URL(file, directory))));
}

async function updateMod(name, mod) {
  const stages = [];
  const warnings = [];

  for (const page of mod.pages) {
    const guide = parseGuide(await fetchPage(mod.host, page), mod);
    stages.push(...guide.stages);
    warnings.push(...guide.warnings);
  }

  const problems = findProblems(mod, stages, warnings);
  if (problems.length) return problems.map((problem) => `${name}: ${problem}`);

  const badges = await fetchBadges(weaponLinks(stages));
  const { data, icons } = buildOutput(mod, stages, badges);
  const { downloaded, failures } = await downloadIcons(mod.assetsDir, icons);
  if (failures.length) return failures.map((failure) => `${name}: ${failure}`);

  await writeFile(
    new URL(mod.output, publicDir),
    `${JSON.stringify(data, null, 2)}\n`,
  );
  await removeUnusedItemIcons(mod.assetsDir, icons);

  const classes = data.flatMap((stage) => stage.classes);
  const items = classes.reduce((total, entry) => total + countItems(entry), 0);
  console.log(
    `${name}: ${data.length} stages, ${classes.length} classes, ${items} items, ${downloaded} icons downloaded`,
  );

  return [];
}

const names = process.argv.slice(2);
const selected = names.length ? names : Object.keys(mods);
const unknown = selected.filter((name) => !Object.hasOwn(mods, name));

if (unknown.length) {
  console.error(
    `Unknown mod: ${unknown.join(", ")}. Known: ${Object.keys(mods).join(", ")}`,
  );
  process.exit(1);
}

const failures = [];

for (const name of selected) {
  const problems = await updateMod(name, mods[name]).catch((error) => [
    `${name}: ${error.message}`,
  ]);
  failures.push(...problems);
}

if (failures.length) {
  console.error(failures.join("\n"));
  process.exitCode = 1;
}
