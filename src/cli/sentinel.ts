// npm run sentinel: Purser Sentinel's posture (docs/security/sentinel.md). The layer registry evaluated from the
// repository's committed records and configuration, two scores (design: built and tested; operation: switched on and
// verified live), the findings posture of the sensors (npm run purser-security) and the drift alarms. Offline by
// default; it holds no key, approves, pays, rotates and switches on nothing.
//
//   npm run sentinel                     the posture for today (UTC)
//   npm run sentinel -- --json           as JSON
//   npm run sentinel -- --record         writes security/record/sentinel/<day>.json and security/record/sentinel.json
//                                        (the command centre's), and the findings records (security/record/
//                                        purser-security.json, public-summary.json): deterministic for the day
//   npm run sentinel -- --check          exits 1 when the newest dated record is not what its day gives now
//   npm run sentinel -- --advise         asks the advisor (Claude, advisory only) to explain the weakest layers and
//                                        propose three actions; needs KIT11_ANTHROPIC_API_KEY; with --record, writes
//                                        security/record/sentinel-advice.json
//   npm run sentinel -- --live           also GETs each layer's public endpoint (read-only, no credential); never with
//                                        --record: a committed record holds only what the repository shows
//   --as-of YYYY-MM-DD                   compute for another day
//   --quiet                              the scores and counts only

import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type Anthropic from "@anthropic-ai/sdk";
import { runAgent } from "../agents/loop.js";
import { claudeClient } from "../claude/reader.js";
import { openDb, type DB } from "../db/open.js";
import { formatAdvice, writeAdvice, type Advice } from "../sentinel/advisor.js";
import { buildPosture, formatPosture, POSTURE_DIR, type PostureRecord } from "../sentinel/posture.js";
import { publicSummary } from "../sentinel/publish.js";
import { fsTree, REGISTRY, type ProbeResult, type RegistryLayer } from "../sentinel/registry.js";
import { asOf } from "./cryptoSteward.js";
import { RECORD, recordText, sentinelReport, SUMMARY_RECORD } from "./purserSecurity.js";

export const LATEST_RECORD = "security/record/sentinel.json";
export const ADVICE_RECORD = "security/record/sentinel-advice.json";
const ROOT = resolve(import.meta.dirname, "../..");

const opt = (argv: string[], name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
export const datedRecord = (day: string) => `${POSTURE_DIR}/${day}.json`;

/** The posture for a day, from the repository at `root`, with endpoint answers when given. */
export function sentinelPosture(day: string, root = ROOT, probes: ReadonlyMap<string, ProbeResult> = new Map()): PostureRecord {
  const findings = sentinelReport(["--as-of", day]);
  return buildPosture({ tree: fsTree(root), asOf: day, findings, probes });
}

/** Recent changes for the advisor: commit subjects only (no author, no address, no diff); none when git cannot answer. */
export function recentChanges(root = ROOT, n = 30): string[] {
  try {
    return execFileSync("git", ["log", `-n${n}`, "--no-merges", "--date=short", "--format=%h %ad %s"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 20, stdio: ["ignore", "pipe", "ignore"] })
      .split("\n").filter(Boolean);
  } catch { return []; }
}

/** GET each layer's public endpoint: no credential, no body, no redirect, ten seconds; the answer checked, never stored. */
export async function probeEndpoints(registry: readonly RegistryLayer[] = REGISTRY, get: typeof fetch = fetch): Promise<Map<string, ProbeResult>> {
  const out = new Map<string, ProbeResult>();
  for (const l of registry) {
    if (!l.probe) continue;
    const p = l.probe;
    try {
      const res = await get(p.url, { method: "GET", redirect: "error", headers: { accept: "application/json", "user-agent": "purser-sentinel" }, signal: AbortSignal.timeout(10_000) });
      const body = (await res.text()).slice(0, 64_000);
      const ok = res.status === p.status && (!p.contains || body.replace(/\s+/g, "").includes(p.contains.replace(/\s+/g, "")));
      out.set(l.id, { url: p.url, ok, detail: ok ? `${res.status}, as expected` : `${res.status}${p.contains && !body.includes(p.contains) ? `, without ${p.contains}` : ""}` });
    } catch (e) {
      out.set(l.id, { url: p.url, ok: false, detail: `no answer (${(e as Error).name})` });
    }
  }
  return out;
}

/** The advisor through the repository's agent loop, on this ledger; none without a client (no API key). */
export function adviseWithClaude(db: DB, r: PostureRecord, changes: readonly string[], client: Anthropic | null = claudeClient()): Promise<Advice> {
  return writeAdvice(r, changes, client ? (spec) => runAgent(db, spec, client) : null);
}

const write = (rel: string, text: string) => { const p = resolve(ROOT, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); };

/** Whether the newest dated record is what its own day gives now; the problem, or null. */
export function checkPosture(): string | null {
  const latest = readFileSync(resolve(ROOT, LATEST_RECORD), "utf8");
  const day = (JSON.parse(latest) as { as_of: string }).as_of;
  const now = recordText(sentinelPosture(day));
  let dated: string;
  try { dated = readFileSync(resolve(ROOT, datedRecord(day)), "utf8"); } catch { return `${datedRecord(day)} is missing; run npm run sentinel -- --record --as-of ${day}`; }
  if (now !== dated) return `${datedRecord(day)} is not what its day (${day}) gives now; run npm run sentinel -- --record --as-of ${day}`;
  if (now !== latest) return `${LATEST_RECORD} is not the record of ${day}; run npm run sentinel -- --record --as-of ${day}`;
  return null;
}

async function main(argv: string[]): Promise<void> {
  if (argv.includes("--check")) {
    const problem = checkPosture();
    if (problem) { console.error(`sentinel: ${problem}`); process.exit(1); }
    console.log(`sentinel: ${LATEST_RECORD} is up to date for its day`);
    return;
  }
  if (argv.includes("--record") && argv.includes("--live")) {
    console.error("sentinel: a committed record holds only what the repository shows; drop --live with --record");
    process.exit(1);
  }
  const day = asOf(opt(argv, "--as-of"), new Date()).toISOString().slice(0, 10);
  const probes = argv.includes("--live") ? await probeEndpoints() : new Map<string, ProbeResult>();
  const posture = sentinelPosture(day, ROOT, probes);
  if (argv.includes("--quiet")) console.log(`sentinel ${posture.as_of}: design ${posture.scores.design}, operation ${posture.scores.operation}, findings ${posture.scores.findings.score ?? "-"}; ${posture.alarms.length} alarm(s)`);
  else console.log(argv.includes("--json") ? recordText(posture).trimEnd() : formatPosture(posture));

  let advice: Advice | null = null;
  if (argv.includes("--advise")) {
    advice = await adviseWithClaude(openDb(), posture, recentChanges());
    console.log(`\n${formatAdvice(advice)}`);
  }
  if (argv.includes("--record")) {
    const findings = sentinelReport(["--as-of", day]);
    write(datedRecord(day), recordText(posture));
    write(LATEST_RECORD, recordText(posture));
    write(RECORD, recordText(findings));
    write(SUMMARY_RECORD, recordText(publicSummary(findings)));
    if (advice) write(ADVICE_RECORD, recordText(advice));
    console.log(`\nwrote ${datedRecord(day)}, ${LATEST_RECORD}, ${RECORD} and ${SUMMARY_RECORD}${advice ? ` and ${ADVICE_RECORD}` : ""}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));
