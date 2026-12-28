// npm run badges:own: every page's static badge as our own picture (src/ui/ownBadges.ts), drawn into docs/assets/badges/;
// a picture no page asks for any more goes. --check changes nothing and exits 1 when something would change.
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { BADGE_DIR, badgeOfFile, badgesAsked, badgeSvg, ownBadges } from "../src/ui/ownBadges.js";

const ROOT = resolve(import.meta.dirname, "..");
export interface Drift { pages: string[]; missing: string[]; unused: string[] }

/** Every tracked page, its badges and their pictures; `write` puts them right. */
export function badgesOwned(write: boolean): Drift {
  const out: Drift = { pages: [], missing: [], unused: [] }, asked = new Set<string>(), dir = resolve(ROOT, BADGE_DIR);
  mkdirSync(dir, { recursive: true });
  for (const page of execFileSync("git", ["ls-files", "-co", "--exclude-standard", "*.md"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean)) {
    let was: string; try { was = readFileSync(resolve(ROOT, page), "utf8"); } catch { continue; }
    const now = ownBadges(was, page);
    for (const f of badgesAsked(now)) asked.add(f);
    if (now !== was) { out.pages.push(page); if (write) writeFileSync(resolve(ROOT, page), now); }
  }
  for (const f of asked) {
    const b = badgeOfFile(f), svg = b ? badgeSvg(b) : null;
    let was: string | null = null; try { was = readFileSync(resolve(dir, f), "utf8"); } catch { /* not drawn yet */ }
    if (svg === null || was !== svg) { out.missing.push(f); if (write && svg) writeFileSync(resolve(dir, f), svg); }
  }
  for (const f of readdirSync(dir)) if (!asked.has(f)) { out.unused.push(f); if (write) rmSync(resolve(dir, f)); }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const check = process.argv.includes("--check"), d = badgesOwned(!check);
  console.log(`own badges: ${d.pages.length} pages, ${d.missing.length} drawn, ${d.unused.length} taken out${check ? " (nothing written)" : ""}`);
  if (check && d.pages.length + d.missing.length + d.unused.length) { console.error([...d.pages, ...d.missing, ...d.unused].slice(0, 20).join("\n")); process.exit(1); }
}
