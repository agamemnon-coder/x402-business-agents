// A scheduled check's result into the owner's alerting (5 Dec): one open issue per label while the check fails, opened
// with one notice to the owner's channels (src/ops/uptime.ts: the e-mail webhook, ntfy, Slack-compatible), its body
// rewritten while it keeps failing (no notification), commented, closed and told once when it passes again. Used by the
// nightly DAST job (dast-zap-nightly.yml, its report job); the same issue logic as the uptime probe (./uptime-probe.ts).
// With no channel set the issue is still kept and the run fails with the reason: closed and visible.
//
//   npx tsx scripts/ops-alert.ts --label <label> --what "<what failed>" --state failing|passing [--body-file <md>]
//   (GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_RUN_ID; the UPTIME_* secrets)
// Exit: 0 passing and alerting ok; 1 failing, alerting not ok or a notice not delivered; 2 usage.

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import type { FetchLike } from "../src/ops/syntheticChecks.js";
import { alertingFrom, deliver, type Delivery, type Notice } from "../src/ops/uptime.js";
import { planIssue, restGitHub, type GitHub, type IssueAction } from "./uptime-probe.js";

export interface OpsAlertInput { label: string; what: string; failing: boolean; body: string; at: string; runUrl: string | null }

export async function opsAlert(i: OpsAlertInput, gh: GitHub, env: Record<string, string | undefined>, fetchFn: FetchLike, log: (l: string) => void): Promise<{ action: IssueAction; deliveries: Delivery[]; code: number }> {
  const alerting = alertingFrom(env);
  const action = planIssue(i.failing ? 1 : 0, await gh.openIssue());
  const run = i.runUrl ? `\n\nRun: ${i.runUrl}` : "";
  let notice: Notice | null = null;
  if (action.kind === "open") {
    const n = await gh.create(`${i.what}: failing (${i.at.slice(0, 10)})`, `${i.body}${run}\n\nThis issue closes itself on the first passing run. What to do: docs/runbook.md, section "Nightly DAST findings".`);
    notice = { id: `${i.label}:issue-${n}:alert`, key: i.label, kind: "alert", at: i.at, subject: `Purser: ${i.what} failing`, text: `${i.what} failed at ${i.at}. Issue #${n}.${run}` };
  } else if (action.kind === "update") {
    await gh.edit(action.number, `${i.body}${run}`);
  } else if (action.kind === "close") {
    await gh.closeWith(action.number, `Passing again at ${i.at}.${run}`);
    notice = { id: `${i.label}:issue-${action.number}:recovery`, key: i.label, kind: "recovery", at: i.at, subject: `Purser: ${i.what} passing again`, text: `${i.what} passed at ${i.at}; issue #${action.number} closed.${run}` };
  }
  const deliveries = notice && alerting.ok ? await deliver(notice, alerting.list, fetchFn) : [];
  if (!alerting.ok) log(`::error title=alerting not set::${alerting.problems.join("; ")}`);
  for (const d of deliveries.filter((x) => !x.ok)) log(`::error title=alert not delivered::${d.channel}: ${d.error}`);
  return { action, deliveries, code: i.failing || !alerting.ok || deliveries.some((d) => !d.ok) ? 1 : 0 };
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const opt = (n: string) => { const k = args.indexOf(n); return k >= 0 ? args[k + 1] : undefined; };
  const label = opt("--label"), what = opt("--what"), state = opt("--state"), bodyFile = opt("--body-file");
  if (!label || !/^[a-z0-9-]{1,40}$/.test(label) || !what || (state !== "failing" && state !== "passing")) { console.error("usage: --label <label> --what <words> --state failing|passing [--body-file <md>]"); return 2; }
  const env = process.env;
  if (!env.GITHUB_TOKEN || !env.GITHUB_REPOSITORY) { console.error("GITHUB_TOKEN and GITHUB_REPOSITORY are needed"); return 2; }
  const runUrl = env.GITHUB_RUN_ID ? `${env.GITHUB_SERVER_URL ?? "https://github.com"}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}` : null;
  const body = bodyFile ? readFileSync(bodyFile, "utf8").slice(0, 60_000) : `${what}: ${state}.`;
  const r = await opsAlert({ label, what, failing: state === "failing", body, at: new Date().toISOString(), runUrl }, restGitHub(env.GITHUB_REPOSITORY, env.GITHUB_TOKEN, undefined, label, `${what} is failing (ops-alert.ts)`), env, (u, i) => fetch(u, i), (l) => console.log(l));
  console.log(`${label}: ${r.action.kind}${r.deliveries.length ? `; told ${r.deliveries.filter((d) => d.ok).map((d) => d.channel).join(", ") || "no channel"}` : ""}`);
  return r.code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(await main());
