// The tiles' logos, read from the same files the rest of the site uses (web/public/logos), so
// the figure shows exactly the marks the page shows elsewhere. Each becomes { box, body }: its
// viewBox size and its inner markup, with any gradient flattened to one color (ids would clash
// once every logo sits in one SVG). Trademarks belong to their owners.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "../../public/logos");

function read(name, gradientColor) {
  const svg = readFileSync(join(DIR, `${name}.svg`), "utf8");
  const [, , w, h] = /viewBox="([\d.\s-]+)"/.exec(svg)[1].trim().split(/\s+/).map(Number);
  const inner = svg
    .replace(/^[\s\S]*?<svg[^>]*>/, "")
    .replace(/<\/svg>\s*$/, "")
    .replace(/<defs>[\s\S]*?<\/defs>/g, "")
    .replace(/fill="url\(#[^)]+\)"/g, `fill="${gradientColor ?? "#000"}"`)
    .replace(/\s+/g, " ")
    .trim();
  return { box: [w, h], body: inner };
}

export const LOGOS = {
  discord: read("discord"),
  telegram: read("telegram", "#26A5E4"),
  slack: read("slack"),
  linear: read("linear"),
  github: read("github"),
  chrome: read("chrome"),
  jira: read("jira"),
};
