// The public /try walked as a visitor, recorded (scripts/try-live-record.ts, then scripts/try-live-summary.ts): every
// folder under docs/runs whose summary.json has that shape (an aggregate with a run count, and the runs), read and added
// up. 19 Nov: docs/runs/2026-11-19-live-try (8 walks); a later, bigger recording in the same shape is picked up the same
// way, with no change here. Percentiles are recomputed over every run's own step times (nearest rank, as the summary
// script does), never averaged from the records' own p50s. Test money only: the /try simulated bank, payouts to the
// Airwallex sandbox, PAID by the sandbox's simulation.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";

const ROOT = new URL("../../", import.meta.url);
const RUNS_DIR = "docs/runs";

type J = Record<string, unknown>;
const isRec = (v: unknown): v is J => typeof v === "object" && v !== null && !Array.isArray(v);
const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** One recorded series of /try walks: its folder, its run log (when there is one), and its summary as written. */
export interface LiveTryRecord { dir: string; summary: string; log: string | null; first: string; last: string; aggregate: J; runs: J[] }

/** Is this summary.json one of try-live-summary.ts's: an aggregate with runs counted, and the runs themselves? */
const isLiveTry = (s: unknown): s is { aggregate: J; runs: J[] } =>
  isRec(s) && isRec(s.aggregate) && typeof s.aggregate.runs === "number" && Array.isArray(s.runs) && s.runs.every((r) => isRec(r) && typeof r.run === "number" && isRec(r.steps_ms));

/**
 * Folders and files whose files the band does not count. 19 Nov: the 8 walks of the public /try
 * (docs/runs/2026-11-19-live-try/), the Airwallex soak (docs/runs/2026-11-19-airwallex-soak.json and .md) and the /try
 * mega run (docs/runs/2026-11-19-mega-run/), and the partner re-runs (the Alta testnet series with its three refusals
 * on chain, docs/runs/2026-11-19-alta-series.*, and the fresh anchor, docs/runs/2026-11-19-anchor.*) were each left out
 * at first, newer than the pages as deployed; since the owner's call the same day they go on the site: each is a live
 * run on /runs (src/redesign/runs.ts) and counted here like any run. The one folder still left out is
 * docs/runs/2026-11-19-webkit-try/, the same walk in WebKit with the software passkey
 * (docs/runs/2026-11-19-webkit-try.md): a browser-compatibility check, not a run of record. src/cli/verifyAll.ts
 * recounts the band with the same list, and /runs (liveTryRecords below) shows no row for them. 20 Nov: the second
 * Airwallex soak (docs/runs/2026-11-20-airwallex-soak.json and .md) is counted from the start, like the first: a row on
 * /runs, its calls in the API trail, its figures summed with the first on the evidence wall (src/airwallex/soakRecords.ts).
 */
export const NOT_IN_BAND: readonly string[] = ["docs/runs/2026-11-19-webkit-try"];

/** Every recorded series of /try walks under docs/runs, oldest first (NOT_IN_BAND left out). */
export function liveTryRecords(): LiveTryRecord[] {
  let names: string[];
  try { names = readdirSync(new URL(`${RUNS_DIR}/`, ROOT)); } catch { return []; }
  const out: LiveTryRecord[] = [];
  for (const name of names.sort()) {
    const dir = `${RUNS_DIR}/${name}`;
    if (NOT_IN_BAND.includes(dir)) continue;
    if (!statSync(new URL(dir, ROOT)).isDirectory()) continue;
    const summary = `${dir}/summary.json`;
    if (!existsSync(new URL(summary, ROOT))) continue;
    let s: unknown;
    try { s = JSON.parse(readFileSync(new URL(summary, ROOT), "utf8")); } catch { continue; }
    if (!isLiveTry(s)) continue;
    const log = existsSync(new URL(`${dir}.md`, ROOT)) ? `${dir}.md` : null;
    const starts = s.runs.map((r) => String(r.started_at ?? "")).filter(Boolean).sort();
    const ends = s.runs.map((r) => String(r.finished_at ?? r.started_at ?? "")).filter(Boolean).sort();
    out.push({ dir, summary, log, first: String(s.aggregate.first_start ?? starts[0] ?? ""), last: String(s.aggregate.last_finish ?? ends.at(-1) ?? ""), aggregate: s.aggregate, runs: s.runs });
  }
  return out.sort((a, b) => a.first.localeCompare(b.first));
}

/** p50 and p95 by nearest rank, as scripts/try-live-summary.ts computes them. */
export const nearestRank = (xs: number[], q: number): number | null => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]! : null;
};
export interface Pct { n: number; p50: number | null; p95: number | null }
const pctOf = (xs: number[]): Pct => ({ n: xs.length, p50: nearestRank(xs, 0.5), p95: nearestRank(xs, 0.95) });

/** Every series added up: counts summed, request ids made distinct, percentiles over every run's own times. */
export interface LiveTryTotals {
  records: string[];
  days: string[];
  runs: number; ok: number;
  /** Walks in which every step the site was asked to do passed (the record's every_site_step_passed; else its ok). */
  siteStepsPassed: number;
  transfers: number; paid: number; scheduledToPaid: Pct;
  approvalsMatching: number; refused: number; held: number;
  /**
   * The walks that reached each step (review, 21 Nov: "66 of 67 refused" read as if one changed cent got through, when
   * walk 2 of docs/runs/2026-11-21-phone-try timed out before the cent step). signed: an approval signed; centTried: the
   * one-cent change tried; holdTried: the cash check's invoice filed. Each from the run's own record of that step.
   */
  signed: number; centTried: number; holdTried: number;
  proofs: number; proofsValid: number;
  /** readerNoId: the reader's calls logged with no Anthropic request id (before the fix of 19 Nov was deployed). */
  claude: { entries: number; requests: number; distinctIds: number; fallbacks: number; costMicros: number; models: string[]; readerNoId: number };
  consoleErrors: number; outsideRequests: number;
  steps: Record<string, Pct>;
}

export function liveTryTotals(records: LiveTryRecord[] = liveTryRecords()): LiveTryTotals | null {
  if (!records.length) return null;
  const sum = (k: string) => records.reduce((a, r) => a + n(r.aggregate[k]), 0);
  const claude = (k: string) => records.reduce((a, r) => a + n(isRec(r.aggregate.claude) ? r.aggregate.claude[k] : 0), 0);
  const awx = (k: string) => records.reduce((a, r) => a + n(isRec(r.aggregate.airwallex) ? r.aggregate.airwallex[k] : 0), 0);
  const runs = records.flatMap((r) => r.runs);
  const ids = new Set(runs.flatMap((r) => (isRec(r.claude) ? arr(r.claude.request_ids) : []).filter((x): x is string => typeof x === "string")));
  const models = [...new Set(records.flatMap((r) => (isRec(r.aggregate.claude) ? arr(r.aggregate.claude.models) : []).map(String)))].sort();
  const stepKeys = [...new Set(runs.flatMap((r) => Object.keys(r.steps_ms as J)))];
  const steps = Object.fromEntries(stepKeys.map((k) => [k, pctOf(runs.map((r) => (r.steps_ms as J)[k]).filter((x): x is number => typeof x === "number"))]));
  const s2p = runs.flatMap((r) => arr(r.airwallex).map((t) => (isRec(t) ? t.scheduled_to_paid_ms : null))).filter((x): x is number => typeof x === "number");
  const proofs = runs.reduce((a, r) => a + (isRec(r.bundle) ? (isRec(r.bundle.downloaded) ? 1 : 0) + (isRec(r.bundle.paid) ? 1 : 0) : 0), 0);
  const valid = runs.reduce((a, r) => {
    if (!isRec(r.bundle)) return a;
    // /verify's verdict: "VALID …", or since its redeploy of 19 Nov "Proof valid · payment refused …" for a refusal's
    // proof; either way every check passed (since 24 Dec of a signed file: every one but whose keys signed it, which
    // that page cannot know), and the repository's verifier agrees.
    const ok = (b: unknown) => isRec(b) && /^(VALID\b|Proof valid\b)/.test(String(b.verify_page ?? "")) && /every check passes|whose keys signed this file is NOT checked here/.test(String(b.verify_page ?? "")) && isRec(b.repo_verifier) && b.repo_verifier.ok === true;
    return a + (ok(r.bundle.downloaded) ? 1 : 0) + (ok(r.bundle.paid) ? 1 : 0);
  }, 0);
  const stepped = (k: string) => (r: J) => isRec(r.steps_ms) && typeof r.steps_ms[k] === "number";
  const signed = runs.filter((r) => (isRec(r.approval) && typeof r.approval.approval_sha256 === "string") || stepped("sign_ms")(r)).length;
  const centTried = runs.filter((r) => isRec(r.refusal) || stepped("refusal_ms")(r)).length;
  const holdTried = runs.filter((r) => (isRec(r.held) && r.held.outcome != null) || stepped("hold_ms")(r)).length;
  return {
    records: records.map((r) => r.summary),
    days: [...new Set(records.map((r) => r.first.slice(0, 10)))],
    runs: sum("runs"), ok: sum("ok"),
    siteStepsPassed: records.reduce((a, r) => a + n(typeof r.aggregate.every_site_step_passed === "number" ? r.aggregate.every_site_step_passed : r.aggregate.ok), 0),
    transfers: awx("transfers"), paid: awx("paid"), scheduledToPaid: pctOf(s2p),
    approvalsMatching: sum("approvals_matching_transfer"), refused: sum("refused"), held: sum("held"),
    signed, centTried, holdTried,
    proofs, proofsValid: valid,
    claude: { entries: claude("entries"), requests: claude("api_requests"), distinctIds: ids.size, fallbacks: claude("fallbacks"), costMicros: claude("cost_usd_micros"), models, readerNoId: claude("reader_calls_without_request_id") },
    consoleErrors: sum("console_errors"), outsideRequests: sum("outside_requests"),
    steps,
  };
}
