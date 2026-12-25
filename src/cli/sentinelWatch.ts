// npm run sentinel:watch: Purser Sentinel on watch (src/sentinel/watch.ts; docs/security/sentinel.md, "On watch"). One
// round reads the repository's own security records, and asks Claude only when something is new or worse since the last
// round; what it proposes, and what the owner says of it, is kept in this runner's audit log. It approves and changes
// nothing: a person decides on each proposal.
//
//   npm run sentinel:watch                                  one round
//   npm run sentinel:watch -- --every 60                    a round every 60 minutes (at least 15) until it is stopped
//   npm run sentinel:watch -- --list                        what it proposed, and what was said of it
//   npm run sentinel:watch -- --useful <finding id>         your word on its last proposal for that finding
//   npm run sentinel:watch -- --not-useful <finding id> --why "<why>"   the same: it does not come back while it is no worse
//   npm run sentinel:watch -- --code-only                   no model, code's own ranking (also what happens with no API key)
import type Anthropic from "@anthropic-ai/sdk";
import { pathToFileURL } from "node:url";
import { runAgent } from "../agents/loop.js";
import { audit } from "../audit/log.js";
import { claudeClient } from "../claude/reader.js";
import { openDb, type DB } from "../db/open.js";
import { formatRound, watchRound, type PastProposal, type Seen, type WatchRound } from "../sentinel/watch.js";
import type { PostureRecord } from "../sentinel/posture.js";
import type { SentinelReport } from "../sentinel/report.js";
import { sentinelReport } from "./purserSecurity.js";
import { recentChanges, sentinelPosture } from "./sentinel.js";

export const WATCHED = "sentinel.watched", PROPOSED = "sentinel.proposed", SAID = "sentinel.feedback";
const rows = (db: DB, event: string) => (db.prepare("SELECT ts, subject, payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(event) as { ts: string; subject: string | null; payload_json: string }[])
  .map((r) => ({ at: r.ts, subject: r.subject ?? "", p: JSON.parse(r.payload_json) as Record<string, unknown> }));

/** What the last round saw, or null before the first. */
export const lastSeen = (db: DB): Seen | null => (rows(db, WATCHED).at(-1)?.p.seen as Seen | undefined) ?? null;
/** Every proposal so far, oldest first, each with the owner's last word on it. */
export function pastProposals(db: DB): PastProposal[] {
  const said = rows(db, SAID);
  return rows(db, PROPOSED).map((r, n, all) => {
    const next = all.slice(n + 1).find((x) => x.subject === r.subject)?.at;
    const word = said.filter((s) => s.subject === r.subject && s.at >= r.at && (!next || s.at < next)).at(-1);
    return { finding_id: r.subject, severity: r.p.severity as PastProposal["severity"], at: r.at, useful: word ? word.p.useful === true : null, said: typeof word?.p.why === "string" && word.p.why ? word.p.why : null };
  });
}
/** What the rounds since midnight UTC have cost, in micro-USD. */
export const spentToday = (db: DB, now: Date): number => rows(db, WATCHED).filter((r) => r.at.slice(0, 10) === now.toISOString().slice(0, 10)).reduce((n, r) => n + Number(r.p.cost_usd_micros ?? 0), 0);

/** The owner's word on the last proposal for a finding: only a proposal that was made can have one, and "not useful" says why. */
export function saidOf(db: DB, findingId: string, useful: boolean, why: string, now = new Date()): void {
  if (!pastProposals(db).some((p) => p.finding_id === findingId)) throw new Error(`nothing was proposed for ${findingId.slice(0, 120)}; --list shows what was`);
  if (!useful && !why.trim()) throw new Error('say why it was not useful: --why "<why>"');
  audit(db, "human", SAID, findingId, { useful, why: why.trim().slice(0, 300) }, now);
}

/** One round on this ledger: what it saw is kept whatever comes of it, and each proposal is a row of its own. */
export async function oneRound(db: DB, x: { report: SentinelReport; posture: Pick<PostureRecord, "alarms">; changes: readonly string[] }, client: Anthropic | null, now = new Date()): Promise<WatchRound> {
  const r = await watchRound({ report: x.report, alarms: x.posture.alarms, changes: x.changes, last: lastSeen(db), past: pastProposals(db), spentTodayMicros: spentToday(db, now) }, client ? (spec) => runAgent(db, spec, client) : null);
  db.transaction(() => {
    audit(db, "purser-sentinel", WATCHED, r.as_of, { state: r.state, source: r.source, model: r.model, proposals: r.proposals.length, opened: r.opened.length, cost_usd_micros: r.cost_usd_micros, note: r.note, seen: r.seen }, now);
    for (const p of r.proposals) audit(db, "purser-sentinel", PROPOSED, p.finding_id, { severity: p.severity, title: p.title.slice(0, 300), why_now: p.why_now, action: p.action.slice(0, 300), approved_by: p.approved_by.slice(0, 200), from: p.from }, now);
  })();
  return r;
}

async function main(argv: string[]): Promise<void> {
  const opt = (n: string) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] ?? "" : undefined; };
  const db = openDb();
  const word = opt("--useful") ?? opt("--not-useful");
  if (word !== undefined) { saidOf(db, word, argv.includes("--useful"), opt("--why") ?? ""); console.log(`kept: ${argv.includes("--useful") ? "useful" : "not useful, so it does not come back while it is no worse"}`); return; }
  if (argv.includes("--list")) { for (const p of pastProposals(db)) console.log(`${p.at.slice(0, 16)} [${p.severity}] ${p.finding_id}: ${p.useful === null ? "no word yet" : p.useful ? "useful" : `not useful (${p.said})`}`); return; }
  const round = async () => {
    const now = new Date(), day = now.toISOString().slice(0, 10);
    console.log(formatRound(await oneRound(db, { report: sentinelReport(["--as-of", day]), posture: sentinelPosture(day), changes: recentChanges() }, argv.includes("--code-only") ? null : claudeClient(), now)));
  };
  const every = opt("--every");
  if (every === undefined) { await round(); return; }
  const minutes = Number(every);
  if (!Number.isInteger(minutes) || minutes < 15 || minutes > 1440) { console.error("--every takes minutes, from 15 to 1440"); process.exit(2); }
  for (;;) {
    // A round that fails is said and the next one still comes: a watch that stops at its first trouble watches nothing.
    try { await round(); } catch (e) { console.error(`sentinel: this round failed: ${(e as Error).message.slice(0, 200)}`); }
    await new Promise((r) => setTimeout(r, minutes * 60_000));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));
