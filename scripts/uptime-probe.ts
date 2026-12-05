// The independent probe (5 Dec; controls L4 and L5): the uptime monitor's targets (src/ops/uptime.ts) asked from
// outside Cloudflare, by GitHub Actions on a schedule (.github/workflows/uptime-probe.yml), so an outage of Cloudflare
// as a whole, which would stop the kit11 Worker's own five-minute cron too, is still seen. It also asks the Worker's
// monitor itself (/status/uptime.json): a monitor that has stopped, or cannot alert, is an outage of the monitor.
//
// A target fails when it fails twice, 30 seconds apart (one failure is a blip). GitHub holds the state between runs:
// one open issue labelled uptime-down while anything is down. Opening it is the alert (to the owner's channels too,
// once); while it stays open later runs only rewrite its body (no notification); the first run with everything up
// comments, closes it and sends the recovery, once. With no alert channel set (or one set wrongly) the run still
// probes, records and keeps the issue, then fails with the reason: closed and visible, never silently green.
//
//   npx tsx scripts/uptime-probe.ts [--out <record.json>] [--md <record.md>] [--github] [--record]
//     --github   the issue and the channels (GITHUB_TOKEN, GITHUB_REPOSITORY; the UPTIME_* secrets)
//     --record   writes docs/evidence/uptime-probe-<date>.json and .md (a run from wherever it ran, labelled so)
// Exit: 0 all up and alerting ok; 1 something down, or alerting not ok; 2 usage.

import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { STATUS_SITE, type CheckRow, type FetchLike } from "../src/ops/syntheticChecks.js";
import { alertingFrom, deliver, probeOnce, RECORD_FORMAT, UPTIME_TARGETS, type Alerting, type Delivery, type Notice, type UptimeTarget } from "../src/ops/uptime.js";

export const LABEL = "uptime-down";
export const RETRY_AFTER_MS = 30_000;
/** The Worker's monitor counts as running when its last round is at most this old (it runs every 5 minutes). */
export const MONITOR_FRESH_MS = 15 * 60_000;

const MonitorStatus = z.object({ last_run_at: z.string().nullable(), alerting: z.object({ ok: z.boolean(), problems: z.array(z.string()) }), log_shipping: z.object({ ok: z.boolean() }).passthrough().optional() }).passthrough();

/** The Worker's monitor as a target: it answers, it ran in the last 15 minutes, it can alert, and its security log ships. */
export function monitorTarget(nowMs: () => number): UptimeTarget {
  return {
    key: "kit11_monitor", host: "kit11", label: "kit11 uptime monitor (/status/uptime.json)", method: "GET", url: `${STATUS_SITE}/status/uptime.json`, p95_ms: 5_000,
    expect: "200, the monitor's JSON: a round within 15 minutes, alerting.ok true and the security log shipping (log_shipping.ok not false)",
    pass: (status, _type, body) => {
      if (status !== 200) return false;
      let j: unknown;
      try { j = JSON.parse(body); } catch { return false; }
      const m = MonitorStatus.safeParse(j);
      if (!m.success || !m.data.alerting.ok || !m.data.last_run_at || m.data.log_shipping?.ok === false) return false;
      const at = Date.parse(m.data.last_run_at);
      return Number.isFinite(at) && nowMs() - at <= MONITOR_FRESH_MS;
    },
  };
}

export interface ProbeResult { first: CheckRow[]; retried: CheckRow[]; down: CheckRow[] }

/** One round; each failed target asked again after the wait. Down: failed both times. */
export async function probe(fetchFn: FetchLike, now: () => number, sleep: (ms: number) => Promise<void>, targets: readonly UptimeTarget[]): Promise<ProbeResult> {
  const first = await probeOnce(fetchFn, now, targets);
  const failed = targets.filter((t) => first.some((r) => r.target === t.key && !r.ok));
  if (!failed.length) return { first, retried: [], down: [] };
  await sleep(RETRY_AFTER_MS);
  const retried = await probeOnce(fetchFn, now, failed);
  return { first, retried, down: retried.filter((r) => !r.ok) };
}

export type IssueAction = { kind: "open" } | { kind: "update"; number: number } | { kind: "close"; number: number } | { kind: "none" };
/** What to do with the uptime-down issue: open on a new outage, rewrite while it lasts, close on recovery. */
export function planIssue(downCount: number, open: number | null): IssueAction {
  if (downCount && open === null) return { kind: "open" };
  if (downCount && open !== null) return { kind: "update", number: open };
  if (!downCount && open !== null) return { kind: "close", number: open };
  return { kind: "none" };
}

export interface GitHub {
  openIssue(): Promise<number | null>;
  create(title: string, body: string): Promise<number>;
  edit(n: number, body: string): Promise<void>;
  closeWith(n: number, comment: string): Promise<void>;
}

/** GitHub's REST API with the workflow's token (issues: write only). */
export function restGitHub(repo: string, token: string, fetchFn: FetchLike = (u, i) => fetch(u, i), label = LABEL, labelWords = "An address is down (uptime-probe.yml)"): GitHub {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error("GITHUB_REPOSITORY is not owner/name");
  const api = async (method: string, path: string, body?: unknown): Promise<unknown> => {
    const res = await fetchFn(`https://api.github.com/repos/${repo}${path}`, { method, headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "purser-uptime-probe", ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    if (!res.ok && !(method === "GET" && res.status === 404)) throw new Error(`GitHub ${method} ${path}: HTTP ${res.status}`);
    return res.status === 204 ? null : res.json();
  };
  return {
    openIssue: async () => {
      const list = z.array(z.object({ number: z.number().int(), pull_request: z.unknown().optional() })).parse(await api("GET", `/issues?labels=${encodeURIComponent(label)}&state=open&per_page=5`));
      return list.find((i) => i.pull_request === undefined)?.number ?? null;
    },
    create: async (title, body) => {
      try { await api("POST", "/labels", { name: label, color: "b60205", description: labelWords }); } catch { /* exists */ }
      return z.object({ number: z.number().int() }).parse(await api("POST", "/issues", { title, body, labels: [label] })).number;
    },
    edit: async (n, body) => { await api("PATCH", `/issues/${n}`, { body }); },
    closeWith: async (n, comment) => { await api("POST", `/issues/${n}/comments`, { body: comment }); await api("PATCH", `/issues/${n}`, { state: "closed", state_reason: "completed" }); },
  };
}

export interface ProbeRecord {
  format: typeof RECORD_FORMAT;
  kind: "independent-probe";
  from: string;
  at: string;
  commit: string | null;
  targets: { key: string; label: string; url: string; expect: string }[];
  rows: CheckRow[];
  retried: CheckRow[];
  down: string[];
  alerting: { ok: boolean; channels: string[]; problems: string[] };
  issue: IssueAction & { notices?: string[] };
  deliveries: Delivery[];
}

const lines = (rows: CheckRow[], targets: readonly UptimeTarget[]) => rows.map((r) => `| ${targets.find((t) => t.key === r.target)?.label ?? r.target} | ${r.ok ? "pass" : "FAIL"} | ${r.status || "no answer"} | ${r.ms} ms | ${r.error ?? ""} |`).join("\n");

export function recordMarkdown(rec: ProbeRecord, targets: readonly UptimeTarget[]): string {
  return `# Uptime probe: ${rec.at.slice(0, 10)}

Written by \`scripts/uptime-probe.ts\` (record format \`${rec.format}\`), from ${rec.from}, at ${rec.at}${rec.commit ? `, code \`${rec.commit.slice(0, 12)}\`` : ""}. The machine-readable record is beside this file. A probe asks each address once and asks a failed one again 30 s later; an address is down when it fails both times.

**${rec.down.length ? `DOWN: ${rec.down.join(", ")}` : "All addresses answered as expected."}** Alerting: ${rec.alerting.ok ? `ok (${rec.alerting.channels.join(", ")})` : `not ok: ${rec.alerting.problems.join("; ")}`}.

| Address | Result | HTTP | Time | Note |
|---|---|---|---|---|
${lines(rec.rows, targets)}
${rec.retried.length ? `\nAsked again after 30 s:\n\n| Address | Result | HTTP | Time | Note |\n|---|---|---|---|---|\n${lines(rec.retried, targets)}\n` : ""}
What each address must answer: ${targets.map((t) => `${t.label}: ${t.expect}`).join("; ")}.
`;
}

function issueBody(rec: ProbeRecord, targets: readonly UptimeTarget[], runUrl: string | null): string {
  return `${recordMarkdown(rec, targets)}\n${runUrl ? `Run: ${runUrl}\n` : ""}\nWhat to do: docs/runbook.md, section "Uptime and SLO alerts". This issue closes itself on the first run with every address up.`;
}

export interface RunDeps {
  fetch: FetchLike;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  env: Record<string, string | undefined>;
  github: GitHub | null;
  log: (line: string) => void;
}

/** The whole probe: probe, then the issue and the channels when asked. Returns the record and the exit code. */
export async function runProbe(deps: RunDeps): Promise<{ record: ProbeRecord; code: number }> {
  const targets = [...UPTIME_TARGETS, monitorTarget(deps.now)];
  const p = await probe(deps.fetch, deps.now, deps.sleep, targets);
  const alerting: Alerting = alertingFrom(deps.env);
  const down = p.down.map((r) => r.target);
  const record: ProbeRecord = {
    format: RECORD_FORMAT, kind: "independent-probe", from: deps.env.UPTIME_PROBE_FROM ?? "this machine", at: new Date(deps.now()).toISOString(), commit: deps.env.GITHUB_SHA ?? null,
    targets: targets.map((t) => ({ key: t.key, label: t.label, url: t.url, expect: t.expect })), rows: p.first, retried: p.retried, down,
    alerting: { ok: alerting.ok, channels: alerting.channels, problems: alerting.problems }, issue: { kind: "none" }, deliveries: [],
  };
  if (deps.github) {
    const open = await deps.github.openIssue();
    const action = planIssue(down.length, open);
    const runUrl = deps.env.GITHUB_RUN_URL ?? null;
    const labels = down.map((k) => targets.find((t) => t.key === k)!.label);
    let notice: Notice | null = null;
    if (action.kind === "open") {
      const n = await deps.github.create(`Down: ${labels.join(", ")} (${record.at.slice(0, 16)}Z)`, issueBody(record, targets, runUrl));
      notice = { id: `github-probe:issue-${n}:alert`, key: "github-probe", kind: "alert", at: record.at, subject: `Purser DOWN (seen from GitHub Actions): ${labels.join(", ")}`, text: `${labels.join(", ")} failed twice, 30 s apart, at ${record.at}.\nIssue #${n}${runUrl ? `; run ${runUrl}` : ""}. Runbook: docs/runbook.md#uptime-and-slo-alerts-added-5-december` };
    } else if (action.kind === "update") {
      await deps.github.edit(action.number, issueBody(record, targets, runUrl));
    } else if (action.kind === "close") {
      await deps.github.closeWith(action.number, `Recovered: every address answered at ${record.at}${runUrl ? ` (${runUrl})` : ""}.`);
      notice = { id: `github-probe:issue-${action.number}:recovery`, key: "github-probe", kind: "recovery", at: record.at, subject: "Purser RECOVERED (seen from GitHub Actions)", text: `Every address answered at ${record.at}; issue #${action.number} closed.` };
    }
    record.issue = { ...action, ...(notice ? { notices: [notice.id] } : {}) };
    // Sent once: a notice exists only on the run that opens or closes the issue. Without a channel the issue is the alert.
    if (notice && alerting.ok) record.deliveries = await deliver(notice, alerting.list, deps.fetch);
  }
  if (!alerting.ok) deps.log(`::error title=uptime alerting not set::${alerting.problems.join("; ")}`);
  for (const d of record.deliveries.filter((x) => !x.ok)) deps.log(`::error title=uptime alert not delivered::${d.channel}: ${d.error}`);
  for (const r of p.down) deps.log(`::error title=down::${targets.find((t) => t.key === r.target)!.label}: ${r.status || "no answer"} ${r.error ?? ""}`);
  const undelivered = record.deliveries.some((d) => !d.ok);
  return { record, code: down.length || !alerting.ok || undelivered ? 1 : 0 };
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const opt = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
  const known = new Set(["--out", "--md", "--github", "--record"]);
  for (const a of args) if (a.startsWith("--") && !known.has(a)) { console.error(`unknown option ${a}`); return 2; }
  const env = { ...process.env };
  let github: GitHub | null = null;
  if (args.includes("--github")) {
    if (!env.GITHUB_TOKEN || !env.GITHUB_REPOSITORY) { console.error("--github needs GITHUB_TOKEN and GITHUB_REPOSITORY"); return 2; }
    github = restGitHub(env.GITHUB_REPOSITORY, env.GITHUB_TOKEN);
    env.GITHUB_RUN_URL = env.GITHUB_RUN_ID ? `${env.GITHUB_SERVER_URL ?? "https://github.com"}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}` : undefined;
  }
  if (!env.GITHUB_SHA) { try { env.GITHUB_SHA = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(); } catch { /* not a checkout */ } }
  const { record, code } = await runProbe({ fetch: (u, i) => fetch(u, i), now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)), env, github, log: (l) => console.log(l) });
  const targets = [...UPTIME_TARGETS, monitorTarget(() => Date.now())];
  let out = opt("--out"), md = opt("--md");
  if (args.includes("--record")) {
    const base = resolve(import.meta.dirname, `../docs/evidence/uptime-probe-${record.at.slice(0, 10)}`);
    out = `${base}.json`; md = `${base}.md`;
  }
  if (out) { mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, `${JSON.stringify(record, null, 2)}\n`); console.log(`WROTE ${out}`); }
  if (md) { mkdirSync(dirname(md), { recursive: true }); writeFileSync(md, recordMarkdown(record, targets)); console.log(`WROTE ${md}`); }
  if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, recordMarkdown(record, targets), { flag: "a" });
  console.log(record.down.length ? `DOWN: ${record.down.join(", ")}` : `all ${record.rows.length} addresses up`);
  return code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(await main());
