// npm run purser-security: Purser Sentinel, the agent of Purser Security (security/README.md). Offline by default: its
// sensors read the repository's committed records (the CBOM, the TLS measurements, the zero-trust report, the eval
// records, the transparency entries and anchors, the workflows, the crypto-agility switch) and whatever files a person
// hands over, place every finding in its defence layer and score each layer by one documented rule. It holds no key,
// reads no secret, approves, pays, rotates and changes nothing: each finding's proposal names the person who approves it.
//
//   npm run purser-security                          the report, for today (UTC)
//   npm run purser-security -- --json                the report as JSON
//   npm run purser-security -- --record              also writes security/record/ (the report, the public summary;
//                                                    with --brief, the briefing): deterministic for the day
//   npm run purser-security -- --check               exits 1 when the committed record is not what its own day gives now
//   npm run purser-security -- --brief               asks the analyst (Claude) for a plain-words briefing; needs
//                                                    KIT11_ANTHROPIC_API_KEY (the only option that uses the network)
//   --as-of YYYY-MM-DD                               compute for another day
//   --kev <file>  --epss <file>  CISA's KEV catalogue and FIRST's EPSS scores (npm run threat-intel): exploitation first
//   --osv <file>  --guards <file>  --signals <file>  an OSV-Scanner output, a vitest JSON report of the guards, a
//                                                    Purser Cloud runtime signals export (GET /v1/security/signals)
//   --checkpoints <file>  --checkpoint-keys <file>  --ledger <file>   key metadata, as npm run crypto-steward reads it
//   --sarif <file>                                   writes the findings as SARIF (code scanning, category purser-security)
//   --runs <file or directory>                       research runs (purser.research-run/v1) for the scope monitor
//   --runs-record                                    also writes their verdicts to security/record/research-runs.json
//   --fail-on-terminate                              exits 3 when a run's verdict is terminate (the appliance stops it)
//   --fail-on-new-critical                           exits 2 when a critical finding is not in the committed record
//   --brief-out <file>                               writes the briefing as JSON (the workflow's hand-over)
//   --quiet                                          prints counts only (a CI log is public: no finding's words in it)

import type Anthropic from "@anthropic-ai/sdk";
import Database from "better-sqlite3";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { oneNameOnly } from "../db/fileId.js";
import { runAgent } from "../agents/loop.js";
import { claudeClient } from "../claude/reader.js";
import type { IdentityKeyRow } from "../crypto/steward/facts.js";
import { openDb, type DB } from "../db/open.js";
import { formatBriefing, writeBriefing, type Briefing } from "../sentinel/briefing.js";
import { publicSummary, toSarif } from "../sentinel/publish.js";
import { buildSentinelReport, formatReport, newFindings, type GatherOptions, type SentinelReport } from "../sentinel/report.js";
import { SEVERITIES } from "../sentinel/types.js";
import { asOf } from "./cryptoSteward.js";

export const RECORD = "security/record/purser-security.json";
export const SUMMARY_RECORD = "security/record/public-summary.json";
export const BRIEFING_RECORD = "security/record/briefing.json";
export const RUNS_RECORD = "security/record/research-runs.json";
const ROOT = resolve(import.meta.dirname, "../..");

const opt = (argv: string[], name: string): string | undefined => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
/** Options that read a file the repository does not hold: never part of the committed record. */
const OUTSIDE = ["--osv", "--kev", "--epss", "--guards", "--signals", "--checkpoints", "--checkpoint-keys", "--ledger", "--runs"];

function identityKeys(path: string): { rows: IdentityKeyRow[]; source: string } {
  oneNameOnly(path);
  const db = new Database(path, { readonly: true, fileMustExist: true });
  try {
    const has = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'principal_identity_keys'").get();
    return { rows: has ? db.prepare("SELECT key_id, principal_id, status, created_at FROM principal_identity_keys ORDER BY created_at, key_id").all() as IdentityKeyRow[] : [], source: "the ledger's principal_identity_keys" };
  } finally { db.close(); }
}

export function sentinelReport(argv: string[], now = new Date()): SentinelReport {
  const o: GatherOptions = { root: ROOT };
  const pick = (flag: string, key: "osv" | "kev" | "epss" | "guards" | "signals" | "checkpoints" | "checkpointKeys" | "runs") => { const v = opt(argv, flag); if (v) o[key] = v; };
  pick("--runs", "runs"); pick("--osv", "osv"); pick("--kev", "kev"); pick("--epss", "epss"); pick("--guards", "guards"); pick("--signals", "signals"); pick("--checkpoints", "checkpoints"); pick("--checkpoint-keys", "checkpointKeys");
  const ledger = opt(argv, "--ledger");
  if (ledger) o.identityKeys = identityKeys(ledger);
  return buildSentinelReport(o, asOf(opt(argv, "--as-of"), now));
}

export const recordText = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

/** The research runs' record for the command centre: each run's verdict and its flags (already stripped and cut short). */
export const runsRecord = (r: Pick<SentinelReport, "as_of" | "research_runs">) => ({ schema: "purser.research-run-verdicts/v1", as_of: r.as_of, runs: r.research_runs });

/** The analyst's briefing through the repository's agent loop, on this ledger; none without a client (no API key). */
export function briefWithClaude(db: DB, r: SentinelReport, client: Anthropic | null = claudeClient()): Promise<Briefing> {
  return writeBriefing(r, client ? (spec) => runAgent(db, spec, client) : null);
}

const write = (rel: string, text: string) => { const p = resolve(ROOT, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); };
const exists = (rel: string) => existsSync(resolve(ROOT, rel));

/** Whether the committed record (and its public summary) is what its own day gives now; the problem, or null. */
export function checkRecord(): string | null {
  const committed = readFileSync(resolve(ROOT, RECORD), "utf8");
  const day = (JSON.parse(committed) as { as_of: string }).as_of;
  const now = sentinelReport(["--as-of", day]);
  if (recordText(now) !== committed) return `${RECORD} is not what its day (${day}) gives now; run npm run purser-security -- --record --as-of ${day}`;
  if (recordText(publicSummary(now)) !== readFileSync(resolve(ROOT, SUMMARY_RECORD), "utf8")) return `${SUMMARY_RECORD} is not the record's summary; run npm run purser-security -- --record --as-of ${day}`;
  return null;
}

async function main(argv: string[]): Promise<void> {
  if (argv.includes("--check")) {
    const problem = checkRecord();
    if (problem) { console.error(`purser-security: ${problem}`); process.exit(1); }
    console.log(`purser-security: ${RECORD} is up to date for its day`);
    return;
  }
  if (argv.includes("--record") && OUTSIDE.some((o) => argv.includes(o))) {
    console.error(`purser-security: the committed record is the repository's alone; drop ${OUTSIDE.filter((o) => argv.includes(o)).join(", ")} with --record`);
    process.exit(1);
  }
  const report = sentinelReport(argv);
  const quiet = argv.includes("--quiet");
  if (quiet) console.log(`purser-security ${report.as_of}: overall ${report.overall.score ?? "-"} (${report.overall.status}); ${SEVERITIES.map((s) => `${report.counts[s]} ${s}`).join(", ")}`);
  else console.log(argv.includes("--json") ? recordText(report).trimEnd() : formatReport(report));

  let briefing: Briefing | null = null;
  if (argv.includes("--brief")) {
    briefing = await briefWithClaude(openDb(), report);
    if (quiet) console.log(`briefing: ${briefing.source === "claude" ? `${briefing.priorities.length} priorities, ${briefing.proposals.length} proposals` : "none"}`);
    else console.log(`\n${formatBriefing(briefing)}`);
    const out = opt(argv, "--brief-out");
    if (out) writeFileSync(resolve(out), recordText(briefing));
  }
  const sarif = opt(argv, "--sarif");
  if (sarif) {
    const why = new Map((briefing?.priorities ?? []).map((p) => [p.finding_id, p.why]));
    mkdirSync(dirname(resolve(sarif)), { recursive: true });
    writeFileSync(resolve(sarif), recordText(toSarif(report, exists, briefing?.source === "claude" ? { model: briefing.model, summary: briefing.summary, why } : null)));
    console.log(`wrote SARIF: ${report.findings.length} result(s)`);
  }
  if (argv.includes("--record")) {
    write(RECORD, recordText(report));
    write(SUMMARY_RECORD, recordText(publicSummary(report)));
    if (briefing) write(BRIEFING_RECORD, recordText(briefing));
    console.log(`\nwrote ${RECORD} and ${SUMMARY_RECORD}${briefing ? ` and ${BRIEFING_RECORD}` : ""}`);
  }
  if (argv.includes("--runs-record")) {
    write(RUNS_RECORD, recordText(runsRecord(report)));
    console.log(`wrote ${RUNS_RECORD}: ${report.research_runs.length} run(s)`);
  }
  const stop = report.research_runs.filter((v) => v.verdict === "terminate");
  if (argv.includes("--fail-on-terminate") && stop.length) {
    console.error(`::error title=Purser Security scope monitor::terminate recommended for ${stop.length} research run(s): ${stop.map((v) => v.run_id).join(", ")}; escalated to ${stop[0]!.escalate_to}`);
    process.exit(3);
  }
  if (argv.includes("--fail-on-new-critical")) {
    const committed = JSON.parse(readFileSync(resolve(ROOT, RECORD), "utf8")) as SentinelReport;
    const fresh = newFindings(committed, report, "critical");
    if (fresh.length) {
      // A count, nothing more: the finding itself is in code scanning, which only people with write access read.
      console.error(`::error title=Purser Security::${fresh.length} new critical finding(s) since the committed record (${committed.as_of}); read them in code scanning (category purser-security)`);
      process.exit(2);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));
