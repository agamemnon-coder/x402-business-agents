// The evidence in one table for a buyer (25 Dec 2026, P24-045): what was tried, what came of it, on which day, and the
// record. Every number and day is read from a committed record when the page is built, never typed: a renewed record is a
// new row, and a record that did not pass says so in the same place. What a row does not show stands beside it. Shown on
// /trust, and on /trust.md as text to keep (src/lib/htmlMarkdown.ts makes that from the page).
import { readFileSync } from "node:fs";
import { z } from "zod";
import { newestRerun } from "./redTeamRecord.js";
import { esc } from "./ui.js";

const REPO = "https://github.com/agamemnon-coder/x402-business-agents/blob/main/";
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}/).transform((s) => s.slice(0, 10));
const n = z.number().int().min(0);
export interface EvidenceRow { what: string; result: string; ok: boolean; day: string; file: string; not: string }
interface Source { file: () => string; read: (json: unknown) => Omit<EvidenceRow, "file"> }
const num = (x: number) => x.toLocaleString("en-US");
/** A whole count is said as "All 53", never as a fraction (test/no-full-fractions.test.ts); a partial one as it is. */
const of = (x: number, all: number) => (x === all ? `All ${num(x)}` : `${num(x)} of ${num(all)}`);
const row = <S extends z.ZodType>(schema: S, make: (r: z.infer<S>) => Omit<EvidenceRow, "file">) => (json: unknown) => make(schema.parse(json));
const steps = z.array(z.object({ pass: z.boolean() }).passthrough()).min(1);
const drill = (what: string, not: string) => row(z.object({ date: day, pass: z.boolean(), steps }).passthrough(), (r) => ({ what, day: r.date, ok: r.pass && r.steps.every((s) => s.pass), result: `${of(r.steps.filter((s) => s.pass).length, r.steps.length)} steps passed`, not }));
const at = (file: string) => () => file;

/** What a buyer's security team asks for first, each with the one record that answers it. */
export const EVIDENCE: readonly Source[] = [
  { file: () => newestRerun(), read: row(z.object({ ran_at: day, attempts: n.min(1), blocked: n, not_blocked: n, inconclusive: n }).passthrough(), (r) => ({ what: "Attacks on the payment path, played again", day: r.ran_at, ok: r.not_blocked === 0 && r.inconclusive === 0, result: `${of(r.blocked, r.attempts)} stopped before anything moved`, not: "Purser's own attacks, not an outside tester's" })) },
  { file: at("docs/evidence/redteam-api.json"), read: row(z.object({ checked: day, totals: z.object({ attacks: n.min(1), pass: n, fail: n, error: n }) }).passthrough(), (r) => ({ what: "Attacks on the API", day: r.checked, ok: r.totals.pass === r.totals.attacks, result: `${of(r.totals.pass, r.totals.attacks)} refused`, not: "On a copy on one computer, not the live site" })) },
  { file: at("docs/evidence/chaos-money.json"), read: row(z.object({ checked: day, totals: z.object({ scenarios: n.min(1), passed: n, failed: n }).passthrough() }).passthrough(), (r) => ({ what: "Payments while the bank fails, answers late or not at all", day: r.checked, ok: r.totals.failed === 0 && r.totals.passed === r.totals.scenarios, result: `${of(r.totals.passed, r.totals.scenarios)} cases ended right${r.totals.failed === 0 && r.totals.passed === r.totals.scenarios ? ": nothing paid twice" : ""}`, not: "Against a simulated bank" })) },
  { file: at("docs/evidence/fuzzing.json"), read: row(z.object({ checked: day, totals: z.object({ properties: n.min(1), runs: n, passed: n, failed: n }).passthrough() }).passthrough(), (r) => ({ what: "Random input to the code that reads and checks", day: r.checked, ok: r.totals.failed === 0 && r.totals.passed === r.totals.properties, result: `${of(r.totals.passed, r.totals.properties)} rules held over ${num(r.totals.runs)} runs`, not: "Shows what was tried, not that no input breaks it" })) },
  { file: at("docs/evidence/formal-proofs.json"), read: row(z.object({ date: day, totals: z.object({ verified: n.min(1), errors: n }).passthrough() }).passthrough(), (r) => ({ what: "Mathematical proofs about the code that guards money", day: r.date, ok: r.totals.errors === 0, result: `${num(r.totals.verified)} checks verified, ${num(r.totals.errors)} errors`, not: "Of a model of that code, compared with the code by tests" })) },
  { file: at("docs/evidence/restore-drill.json"), read: row(z.object({ date: day, summary: z.object({ steps: n.min(1), passed: n, pass: z.boolean() }).passthrough() }).passthrough(), (r) => ({ what: "Putting a company back from a backup", day: r.date, ok: r.summary.pass && r.summary.passed === r.summary.steps, result: `${of(r.summary.passed, r.summary.steps)} steps passed`, not: "Practised on made-up data, not on the hosted service" })) },
  { file: at("docs/evidence/deletion-drill.json"), read: drill("Deleting a company that leaves", "Practised on made-up companies; what other services keep is asked of them") },
  { file: at("docs/evidence/key-drill.json"), read: drill("Replacing the keys", "Practised on made-up companies") },
  { file: at("docs/evidence/controls-fresh.json"), read: row(z.object({ as_of: day, controls: z.array(z.unknown()).min(1), counts: z.object({ proven: n, part: n, tested: n, paper: n, old: n, failed: n, none: n }) }).passthrough(), (r) => ({ what: "Every control, and whether its proof is recent", day: r.as_of, ok: r.counts.failed === 0 && r.counts.old === 0, result: `Of ${r.controls.length}: ${r.counts.proven} shown by a recent record, ${r.counts.part} in part, ${r.counts.tested} by tests alone, ${r.counts.paper} on paper, ${r.counts.old + r.counts.failed + r.counts.none} not shown`, not: "Nobody outside Purser has audited them" })) },
];

const root = new URL("../../", import.meta.url);
/** The rows, the newest first. A record that is gone or not in its form throws: no page is built on it. */
export function evidenceRows(read: (file: string) => unknown = (f) => JSON.parse(readFileSync(new URL(f, root), "utf8")), sources = EVIDENCE): EvidenceRow[] {
  return sources.map((s) => {
    const file = s.file();
    try { return { file, ...s.read(read(file)) }; } catch (e) { throw new Error(`the evidence summary cannot read ${file}: ${e instanceof Error ? e.message.slice(0, 200) : String(e)}`, { cause: e }); }
  }).sort((a, b) => b.day.localeCompare(a.day) || a.what.localeCompare(b.what));
}

const words = (d: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));

export const EVIDENCE_CSS = `.tr-ev { overflow-x: auto; border-radius: 18px; padding: 6px 22px; }
.tr-ev table { width: 100%; border-collapse: collapse; font-size: 16px; line-height: 1.5; } .tr-ev th, .tr-ev td { text-align: left; vertical-align: top; padding: 12px 14px 12px 0; } .tr-ev tr + tr td { border-top: 1px solid var(--line); } .tr-ev td { min-width: 150px; }
.tr-ev .bad { font-weight: 650; }
@media (max-width: 720px) { .tr-ev thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); } .tr-ev td { display: block; min-width: 0; padding: 2px 0; } .tr-ev td:first-child { padding-top: 14px; font-weight: 650; } .tr-ev td:last-child { padding-bottom: 14px; } .tr-ev td:last-child::before { content: "Limit: "; } .tr-ev tr + tr td + td { border-top: 0; } }`;

export function evidenceHtml(rows = evidenceRows()): string {
  const line = (r: EvidenceRow) => `<tr><td>${esc(r.what)}</td><td>${r.ok ? "" : `<span class="bad">Did not pass. </span>`}${esc(r.result)}</td><td>${esc(words(r.day))}<br><a href="${esc(`${REPO}${r.file}`)}">${esc(r.file.split("/").at(-1)!)}</a></td><td>${esc(r.not)}</td></tr>`;
  return `<p>${esc(`Read from the records in Purser's repository; the newest is of ${words(rows[0]!.day)}. All of it is Purser's own testing, on test money. `)}<a href="/trust.md">${esc("This page as text, to keep")}</a></p>
<div class="tr-ev sk-card" tabindex="0" role="region" aria-labelledby="tr-evidence"><table><thead><tr><th scope="col">What was tried</th><th scope="col">What came of it</th><th scope="col">Day, and the record</th><th scope="col">Its limit</th></tr></thead><tbody>${rows.map(line).join("")}</tbody></table></div>`;
}
