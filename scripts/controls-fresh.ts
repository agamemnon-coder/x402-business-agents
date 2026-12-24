// npm run controls:fresh: each control's proof, its age and its limit (src/compliance/fresh.ts), written to
// docs/evidence/controls-fresh.json, the owner's page (docs/compliance/this-month.md) and the table of the page for a
// customer's auditor. `-- --check` writes nothing and fails when a proof is too old today, or a page flatters.
import { readFileSync, writeFileSync } from "node:fs";
import { HONEST_LINE, replaceBlock } from "../src/compliance/controls.js";
import { flattery, readControls, threeThings, type ControlRead, type State } from "../src/compliance/fresh.js";
import type { Deadline } from "../src/company/api.js";
import { dayWords } from "../src/company/when.js";
import { companyDeadlines, REPO } from "./company-deadlines.js";

export const FRESH_FILE = "docs/evidence/controls-fresh.json", OWNER_PAGE = "docs/compliance/this-month.md", AUDITOR_PAGE = "docs/compliance/for-your-auditor.md";
export interface Fresh { format: string; note: string; as_of: string; counts: Record<State, number>; three: { title: string; why: string; where: string | null }[]; more: number; sanctions_due: string | null; controls: ControlRead[] }

export function freshAt(now: number, list: readonly Deadline[] = companyDeadlines()): Fresh {
  const controls = readControls(REPO, list, now), counts: Record<State, number> = { proven: 0, tested: 0, paper: 0, old: 0, none: 0 }, t = threeThings(list, now);
  for (const c of controls) counts[c.state]++;
  return { format: "purser-controls-fresh/v1", note: "Made by npm run controls:fresh from the committed records. Never edit it: renew the record.", as_of: new Date(now).toISOString().slice(0, 10), counts,
    three: t.items.map((i) => ({ title: i.title.en, why: i.why.en, where: i.act.do === "open" ? i.act.url.replace(/^.*?\/blob\/main\//, "") : null })), more: t.more,
    sanctions_due: list.find((d) => d.kind === "sanctions")?.due?.slice(0, 10) ?? null, controls };
}

export const STATE_WORDS: Record<State, string> = { proven: "proven", tested: "tested only", paper: "on paper only", old: "TOO OLD", none: "not proven" };
/** A state that ends names its last day, so that the page stays true when nobody writes it again. */
const stateWords = (c: ControlRead): string => c.state === "old" ? "**TOO OLD**" : c.good_until ? `${STATE_WORDS[c.state]} until ${day(c.good_until)}` : STATE_WORDS[c.state];
/** Read these pages with today's date beside them. */
const PAST = "A state with a day in it ends on that day: after it, read the row as too old, whatever it says.";
const link = (file: string): string => `[${file.split("/").at(-1)!}](${file.startsWith("docs/compliance/") ? file.slice("docs/compliance/".length) : file.startsWith("docs/") ? `../${file.slice(5)}` : `../../${file}`})`;
const day = (d: string): string => dayWords(d).en;

export function ownerPage(f: Fresh): string {
  const month = new Date(`${f.as_of}T12:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }), old = f.controls.filter((c) => c.state === "old"), L: string[] = [];
  L.push("# This month", "", `<!-- Made by npm run controls:fresh (src/compliance/fresh.ts). Never edit it: do the thing, then run it again. -->`, "");
  L.push(`**${f.three.length ? `${month}: this month you must do ${f.three.length === 1 ? "this one thing" : `these ${f.three.length === 2 ? "two" : "three"} things`}.` : `${month}: nothing has to be done this month.`}** Written on ${day(f.as_of)}.`, "");
  f.three.forEach((t, i) => L.push(`${i + 1}. **${t.title}.** ${t.why}${t.where ? ` Start here: ${link(t.where.split("#")[0]!)}.` : ""}`));
  L.push("");
  if (f.more) L.push(`${f.more === 1 ? "One more thing waits" : `${f.more} more things wait`}; ${f.more === 1 ? "it comes" : "they come"} up here when one of these is done.`, "");
  if (f.sanctions_due) L.push(`Beside these, every week: the sanctions list. The one in use is good until ${day(f.sanctions_due)}; after that Purser holds payments above the limit. Run \`npm run sanctions:update\`, merge, deploy.`, "");
  L.push("## Is each protection still shown to work?", "");
  L.push(old.length ? `**${old.length} ${old.length === 1 ? "is" : "are"} too old.** Run what the last column says.` : `No proof was too old on ${day(f.as_of)}. ${PAST}`, "");
  L.push(`Of ${f.controls.length} controls: ${f.counts.proven} have a dated record within its limit, ${f.counts.tested} only a test on made-up data, ${f.counts.paper} only a page, ${f.counts.none} nothing that shows it happened, ${f.counts.old} a proof that is too old.`, "");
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
    `| Tested only | ${f.counts.tested} | a test on every change; no dated record of use |`,
    `| On paper only | ${f.counts.paper} | a page, with a day to read it again |`,
    `| Too old | ${f.counts.old} | the proof is past its limit |`,
    `| Not proven | ${f.counts.none} | nothing shows it happened |`, "",
    "| Control | State | Proof | What it shows | Not shown |", "|---|---|---|---|---|"];
  for (const c of f.controls) L.push(`| ${c.id} ${c.name} | ${stateWords(c)} | ${c.proofs.map((p) => `${link(p.file)}${p.date ? `, ${p.date}` : ""}`).join("<br>") || "none"} | ${c.proofs.map((p) => p.says).join("; ") || "-"} | ${c.open} |`);
  L.push("", "<!-- fresh:end -->");
  return L.join("\n");
}

if (process.argv[1]?.endsWith("controls-fresh.ts")) {
  const now = freshAt(Date.now());
  if (process.argv.includes("--check")) {
    const page = JSON.parse(readFileSync(FRESH_FILE, "utf8")) as Fresh, bad = flattery(page.controls, now.controls), old = now.controls.filter((c) => c.state === "old");
    for (const c of old) console.error(`TOO OLD  ${c.id} ${c.name}: good until ${c.proofs.map((p) => `${p.good_until ?? "each change"}${p.ok ? "" : " (did not pass)"} ${p.file}`).join("; ")}`);
    for (const b of bad) console.error(`FLATTERS ${b}`);
    if (old.length || bad.length) process.exit(1);
    console.log(`${now.controls.length} controls, no proof too old: ${JSON.stringify(now.counts)}`);
  } else {
    writeFileSync(FRESH_FILE, `${JSON.stringify(now, null, 2)}\n`);
    writeFileSync(OWNER_PAGE, ownerPage(now));
    writeFileSync(AUDITOR_PAGE, replaceBlock(readFileSync(AUDITOR_PAGE, "utf8"), "fresh", auditorBlock(now)));
    console.log(`${OWNER_PAGE} written: ${now.three.map((t) => t.title).join("; ")}. Too old: ${now.counts.old}.`);
  }
}
