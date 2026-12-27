// npm run pages: everything on the repository's pages that is written from a record or a generator, in one command, after
// a new record such as docs/assets/test-summary.json. In order: the test count's line, the README's strip, demo and
// pictures (its blocks with them), the pictures of the other pages, the docs' pictures, last night's card, and the
// badges' two colours (src/ui/badgeLook.ts) on every page that is not history or CLAUDE.md, whose words only people change.
// The pictures of the product are not in it: `npm run readme:shots -- --product` takes those in a browser.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { restyleBadges } from "../src/ui/badgeLook.js";
import { shieldsForm } from "../src/ui/ownBadges.js";
import { badgesOwned } from "./own-badges.js";
import { nightCards } from "./agents-night-card.js";

const ROOT = resolve(import.meta.dirname, "..");
/** Pages whose badges stay as they were: old releases and archives, Claude's instructions, and tests' notes. */
const KEPT = /^(?:CLAUDE\.md|docs\/(?:releases|archive)\/|test\/)/;

/** Every tracked Markdown page whose badges follow the site's look. */
export const badgePages = (): string[] =>
  execFileSync("git", ["ls-files", "*.md"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter((f) => f && !KEPT.test(f));

const run = (script: string) => {
  process.stdout.write(`${script}\n`);
  execFileSync(process.execPath, ["--import", "tsx", script], { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"] });
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const s of ["test-count", "readme-proof-strip", "readme-demo-svg", "readme-visuals"]) run(`scripts/${s}.ts`);
  for (const f of readdirSync(resolve(ROOT, "scripts/page-heroes")).filter((x) => x.endsWith(".ts")).sort()) run(`scripts/page-heroes/${f}`);
  run("scripts/docs-hero-svg.ts");
  const night = JSON.parse(readFileSync(resolve(ROOT, "docs/runs/agents-nightly/latest.json"), "utf8")) as Parameters<typeof nightCards>[0];
  for (const [f, svg] of Object.entries(nightCards(night))) writeFileSync(resolve(ROOT, f), svg);
  let changed = 0;
  for (const f of badgePages()) {
    const was = readFileSync(resolve(ROOT, f), "utf8"), now = restyleBadges(shieldsForm(was));
    if (now !== shieldsForm(was)) { writeFileSync(resolve(ROOT, f), now); changed++; }
  }
  const own = badgesOwned(true);
  console.log(`badges: ${changed} pages changed, ${own.missing.length} drawn`);
}
