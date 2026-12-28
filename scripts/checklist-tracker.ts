// The master checklist's page follows its record: the counts and the P1 tables of docs/security/master-checklist/TRACKER.md
// from tracker.json beside it (test/claims-true.test.ts holds the page to the record). The words round them stay a person's.
//
//   npm run checklist:tracker
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export interface Item { id: string; title: string; status: string; owner: string; priority: string; effort: string; gap?: string }
const STATUSES = ["done", "partial", "open_code", "open_owner", "open_partner", "not_applicable", "duplicate"] as const;
const OPEN = new Set(["partial", "open_code", "open_owner", "open_partner"]);

/** The page with its counts, its "who does it" line and its two P1 tables taken from the items. Pure. */
export function trackerPage(page: string, items: readonly Item[]): string {
  const strange = items.find((i) => !(STATUSES as readonly string[]).includes(i.status));
  if (strange) throw new Error(`${strange.id}: no status "${strange.status}"`);
  const open = items.filter((i) => OPEN.has(i.status)), n = (o: string, p?: string) => open.filter((i) => i.owner === o && (!p || i.priority === p)).length;
  const put = (s: string, re: RegExp, to: string) => { if (!re.test(s)) throw new Error(`the page has no ${re.source.slice(0, 40)}`); return s.replace(re, () => to); };
  let out = page;
  for (const s of STATUSES) out = put(out, new RegExp(`^\\| ${s} \\| \\d+ \\|$`, "m"), `| ${s} | ${items.filter((i) => i.status === s).length} |`);
  out = put(out, /^\| \*\*total\*\* \| \*\*\d+\*\* \|$/m, `| **total** | **${items.length}** |`);
  out = put(out, /Who does the open and partial ones: code[\s\S]*?later \(not before a pilot\) \d+\./, `Who does the open and partial ones: code (a pull request here) ${n("code")}, of which P1 ${n("code", "P1")},\nP2 ${n("code", "P2")}, P3 ${n("code", "P3")}; the owner ${n("owner")}, of which P1\n${n("owner", "P1")}; outside parties ${n("partner")};\nlater (not before a pilot) ${n("later")}.`);
  const isRow = (l: string) => /^\| [PX]\S*-\d+ \|/.test(l), lines = out.split("\n");
  for (const [head, o] of [["## P1 for code", "code"], ["## P1 for the owner", "owner"]] as const) {
    const at = lines.findIndex((l) => l.startsWith(head)), first = lines.findIndex((l, i) => i > at && /^\|[-| ]+\|$/.test(l)) + 1;
    if (at < 0 || first < 1) throw new Error(`the page has no table under "${head}"`);
    let end = first; while (end < lines.length && isRow(lines[end]!)) end++;
    lines.splice(first, end - first, ...open.filter((i) => i.priority === "P1" && i.owner === o).map((i) => `| ${i.id} | ${i.title} | ${i.status} | ${i.effort} | ${i.gap} |`));
  }
  return lines.join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = new URL("../docs/security/master-checklist/", import.meta.url), at = new URL("TRACKER.md", dir);
  const { items } = JSON.parse(readFileSync(new URL("tracker.json", dir), "utf8")) as { items: Item[] };
  const before = readFileSync(at, "utf8"), after = trackerPage(before, items);
  if (after !== before) writeFileSync(at, after);
  console.log(after === before ? "TRACKER.md is its record." : "TRACKER.md written from tracker.json.");
}
