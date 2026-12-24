// npm run controls:fresh: each control's proof, its age and its limit (src/compliance/fresh.ts), written to
// docs/evidence/controls-fresh.json, the table of docs/compliance/this-month.md and the table of the page for a
// customer's auditor. What the owner must do this month (at most three things) is printed here and stands on the private
// company desk, on no page: a list of what is not done yet helps a stranger more than a reader. `-- --check` writes nothing and fails when a proof is too old today, or a page flatters.
import { readFileSync, writeFileSync } from "node:fs";
import { HONEST_LINE, replaceBlock } from "../src/compliance/controls.js";
import { flattery, FUTURE, readControls, threeThings, type ControlRead, type State } from "../src/compliance/fresh.js";
import type { Deadline } from "../src/company/api.js";
import { dayWords } from "../src/company/when.js";
import { companyDeadlines, REPO } from "./company-deadlines.js";

export const FRESH_FILE = "docs/evidence/controls-fresh.json", OWNER_PAGE = "docs/compliance/this-month.md", AUDITOR_PAGE = "docs/compliance/for-your-auditor.md";
export interface Fresh { format: string; note: string; as_of: string; counts: Record<State, number>; controls: ControlRead[] }

export function freshAt(now: number, list: readonly Deadline[] = companyDeadlines()): Fresh {
  const controls = readControls(REPO, list, now), counts: Record<State, number> = { proven: 0, part: 0, tested: 0, paper: 0, old: 0, failed: 0, none: 0 };
  for (const c of controls) counts[c.state]++;
  return { format: "purser-controls-fresh/v1", note: "Made by npm run controls:fresh from the committed records. Never edit it: renew the record.", as_of: new Date(now).toISOString().slice(0, 10), counts,
    controls };
}

export const STATE_WORDS: Record<State, string> = { proven: "proven", part: "proven in part", tested: "tested only", paper: "on paper only", old: "TOO OLD", failed: "LAST RUN DID NOT PASS", none: "not proven" };
/** A state that ends names its last day, so that the page stays true when nobody writes it again. */
const stateWords = (c: ControlRead): string => c.state === "failed" ? (c.proofs.some((p) => p.says === FUTURE) ? "**DATED IN THE FUTURE**" : `**${STATE_WORDS.failed}**`) : c.state === "old" ? "**TOO OLD**" : c.good_until ? `${STATE_WORDS[c.state]} until ${day(c.good_until)}` : STATE_WORDS[c.state];
/** Read these pages with today's date beside them. */
const PAST = "A state with a day in it ends on that day: after it, read the row as too old, whatever it says.";
const link = (file: string): string => `[${file.split("/").at(-1)!}](${file.startsWith("docs/compliance/") ? file.slice("docs/compliance/".length) : file.startsWith("docs/") ? `../${file.slice(5)}` : `../../${file}`})`;
const day = (d: string): string => dayWords(d).en;

export function ownerPage(f: Fresh): string {
  const old = f.controls.filter((c) => c.state === "old"), failed = f.controls.filter((c) => c.state === "failed"), L: string[] = [];
  L.push("# Is each protection still shown to work?", "", `<!-- Made by npm run controls:fresh (src/compliance/fresh.ts). Never edit it: renew the record, then run it again. -->`, "");
  if (failed.length) L.push(`**Of ${failed.length} ${failed.length === 1 ? "control" : "controls"} the last run did not pass:** ${failed.map((c) => c.id).join(", ")}.`, "");
  L.push(old.length ? `**${old.length} ${old.length === 1 ? "is" : "are"} too old.** Run what the last column says.` : `No proof was too old on ${day(f.as_of)}. ${PAST}`, "");
  L.push(`Of ${f.controls.length} controls: ${f.counts.proven} have a dated record within its limit, ${f.counts.part} such a record of only a part (their rows name the rest), ${f.counts.tested} only a test on made-up data, ${f.counts.paper} only a page, ${f.counts.none} nothing that shows it happened, ${f.counts.old} a proof that is too old, ${f.counts.failed} a last run that did not pass.`, "");
  L.push("| Control | State | Last shown | Good until | Still open |", "|---|---|---|---|---|");
  for (const c of f.controls) {
    const last = c.proofs.map((p) => p.date ? `${p.date} (${link(p.file)})` : link(p.file)).join("<br>");
    L.push(`| ${c.id} ${c.name} | ${stateWords(c)} | ${last || "never"} | ${c.good_until ?? (c.state === "tested" ? "each change" : "-")} | ${c.open} |`);
  }
  L.push("", "How long each proof is good for, and how to make it again: [src/compliance/fresh.ts](../../src/compliance/fresh.ts). All dates in one list: [company-deadlines.json](../evidence/company-deadlines.json). What each control does: [controls.md](controls.md).", "");
  return L.join("\n");
}

export function auditorBlock(f: Fresh): string {
  const L = ["<!-- fresh:start: made by npm run controls:fresh; do not edit by hand -->", "", `As read on ${day(f.as_of)}. ${PAST} **${HONEST_LINE}**`, "",
    "| What stands behind it | Controls | How to read it |", "|---|---|---|",
    `| Proven, until the day named | ${f.counts.proven} | a dated record of it working, within its limit on the day above; on test money and made-up companies |`,
    `| Proven in part, until the day named | ${f.counts.part} | such a record, but of only a part of what the control promises: the last column names the rest |`,
    `| Tested only | ${f.counts.tested} | a test on every change; no dated record of use |`,
    `| On paper only | ${f.counts.paper} | a page, with a day to read it again |`,
    `| Too old | ${f.counts.old} | the proof is past its limit |`,
    `| Last run did not pass | ${f.counts.failed} | the newest record is of a run that failed, or carries a day still to come |`,
    `| Not proven | ${f.counts.none} | nothing shows it happened |`, "",
    "| Control | State | Proof | What it shows | Not shown |", "|---|---|---|---|---|"];
  for (const c of f.controls) L.push(`| ${c.id} ${c.name} | ${stateWords(c)} | ${c.proofs.map((p) => `${link(p.file)}${p.date ? `, ${p.date}` : ""}`).join("<br>") || "none"} | ${c.proofs.map((p) => p.says).join("; ") || "-"} | ${c.open} |`);
  L.push("", "<!-- fresh:end -->");
  return L.join("\n");
}

if (process.argv[1]?.endsWith("controls-fresh.ts")) {
  const now = freshAt(Date.now());
  if (process.argv.includes("--check")) {
    const page = JSON.parse(readFileSync(FRESH_FILE, "utf8")) as Fresh, bad = flattery(page.controls, now.controls), old = now.controls.filter((c) => c.state === "old"), failed = now.controls.filter((c) => c.state === "failed");
    for (const c of failed) console.error(`FAILED   ${c.id} ${c.name}: ${c.proofs.filter((p) => !p.ok).map((p) => `${p.file}: ${p.says}`).join("; ")}`);
    for (const c of old) console.error(`TOO OLD  ${c.id} ${c.name}: good until ${c.proofs.map((p) => `${p.good_until ?? "each change"} ${p.file}`).join("; ")}`);
    for (const b of bad) console.error(`FLATTERS ${b}`);
    if (old.length || failed.length || bad.length) process.exit(1);
    console.log(`${now.controls.length} controls, no proof too old or failed: ${JSON.stringify(now.counts)}`);
  } else {
    writeFileSync(FRESH_FILE, `${JSON.stringify(now, null, 2)}\n`);
    writeFileSync(OWNER_PAGE, ownerPage(now));
    writeFileSync(AUDITOR_PAGE, replaceBlock(readFileSync(AUDITOR_PAGE, "utf8"), "fresh", auditorBlock(now)));
    const t = threeThings(companyDeadlines(), Date.now());
    console.log(`${OWNER_PAGE} written. Too old: ${now.counts.old}, last run did not pass: ${now.counts.failed}. This month: ${t.items.map((i) => i.title.en).join("; ") || "nothing"}${t.more ? ` (${t.more} more after these)` : ""}.`);
  }
}
