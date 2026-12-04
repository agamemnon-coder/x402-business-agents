// The Repository screen's data: Purser's GitHub repository, read-only, through the fetch proxy with the owner's
// fine-grained read-only token (sealed to the TPM; purser-fetchd gets it as a systemd credential and nothing else
// does). Every answer is parsed with zod and kept only in the fields the screen shows: names, numbers, states, times.
// Nothing here can write: GET only, and the token is read-only by construction (a fine-grained token with read access).
//
//   CI           the latest workflow runs on main (ci.yml first), and each open pull request's head
//   PRs          open pull requests, each with the AI security review's verdict (the claude-security-review workflow's
//                run on the PR's head: success, failure, skipped while the key is not set, or not run)
//   alerts       open code-scanning and Dependabot alerts, counted by severity; "no access" when the token lacks it
//   release      the latest release, and whether this appliance runs it
import { z } from "zod";
import type { Get, GetOptions } from "./net.js";
import { API_HOST, REPO } from "./updates.js";

const Run = z.object({ name: z.string().max(200).nullable(), head_branch: z.string().max(200).nullable(), head_sha: z.string().max(64), status: z.string().max(40).nullable(), conclusion: z.string().max(40).nullable(), html_url: z.string().url(), updated_at: z.string(), path: z.string().max(200).optional() }).passthrough();
const Runs = z.object({ workflow_runs: z.array(Run).max(100) }).passthrough();
const Pull = z.object({ number: z.number().int(), title: z.string().max(400), user: z.object({ login: z.string().max(80) }).nullable(), draft: z.boolean().optional(), head: z.object({ sha: z.string().max(64), ref: z.string().max(200) }), html_url: z.string().url(), updated_at: z.string() }).passthrough();
const Alert = z.object({ state: z.string().max(40), rule: z.object({ security_severity_level: z.string().nullable().optional(), severity: z.string().nullable().optional() }).passthrough().optional(), security_advisory: z.object({ severity: z.string().max(20) }).passthrough().optional() }).passthrough();
const Latest = z.object({ tag_name: z.string().max(100), published_at: z.string().nullable(), html_url: z.string().url() }).passthrough();

export const REVIEW_WORKFLOW = "claude-security-review";
export type Verdict = "passed" | "findings" | "not run" | "running" | "unknown";
export interface RepoSnapshot {
  checked_at: string; ok: boolean; detail: string; repo: string;
  main: { workflow: string; conclusion: string; status: string; updated_at: string; url: string }[];
  pulls: { number: number; title: string; author: string; draft: boolean; ci: string; review: Verdict; updated_at: string; url: string }[];
  code_scanning: { access: boolean; open: number; by_severity: Record<string, number> };
  dependabot: { access: boolean; open: number; by_severity: Record<string, number> };
  release: { tag: string; published_at: string; url: string; running: string; current: boolean } | null;
}

export const verdictOf = (runs: z.infer<typeof Run>[]): Verdict => {
  const r = runs.find((x) => x.name === REVIEW_WORKFLOW || (x.path ?? "").endsWith(`${REVIEW_WORKFLOW}.yml`));
  if (!r) return "not run";
  if (r.status !== "completed") return "running";
  return r.conclusion === "success" ? "passed" : r.conclusion === "failure" ? "findings" : r.conclusion === "skipped" ? "not run" : "unknown";
};
const ciOf = (runs: z.infer<typeof Run>[]) => {
  const done = runs.filter((r) => r.name !== REVIEW_WORKFLOW);
  if (!done.length) return "none";
  if (done.some((r) => r.status !== "completed")) return "running";
  return done.every((r) => r.conclusion === "success" || r.conclusion === "skipped" || r.conclusion === "neutral") ? "success" : "failure";
};
const count = (alerts: z.infer<typeof Alert>[]) => {
  const by: Record<string, number> = {};
  for (const a of alerts) { const s = (a.security_advisory?.severity ?? a.rule?.security_severity_level ?? a.rule?.severity ?? "unknown").toLowerCase(); by[s] = (by[s] ?? 0) + 1; }
  return by;
};

export async function repoSnapshot(get: Get, net: Omit<GetOptions, "headers">, o: { token: string; running: string; now: () => Date }): Promise<RepoSnapshot> {
  const checked_at = o.now().toISOString();
  const headers = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", Authorization: `Bearer ${o.token}` };
  const api = async (path: string) => { const r = await get(`https://${API_HOST}/repos/${REPO}${path}`, { ...net, headers }); return { status: r.status, json: r.status === 200 ? JSON.parse(r.body.toString("utf8")) as unknown : null }; };
  const empty: RepoSnapshot = { checked_at, ok: false, detail: "", repo: REPO, main: [], pulls: [], code_scanning: { access: false, open: 0, by_severity: {} }, dependabot: { access: false, open: 0, by_severity: {} }, release: null };
  try {
    const main = await api("/actions/runs?branch=main&per_page=30");
    if (main.status === 401 || main.status === 403) return { ...empty, detail: `GitHub refused the token (HTTP ${main.status}): it needs read access to Actions, pull requests and metadata` };
    if (main.status !== 200) return { ...empty, detail: `GitHub answered HTTP ${main.status}` };
    const runs = Runs.parse(main.json).workflow_runs;
    const seen = new Set<string>();
    const latest = runs.filter((r) => { const k = r.name ?? ""; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 8);
    const pullsR = await api("/pulls?state=open&per_page=20");
    const pulls = pullsR.status === 200 ? z.array(Pull).max(100).parse(pullsR.json) : [];
    const prs: RepoSnapshot["pulls"] = [];
    for (const p of pulls.slice(0, 12)) {
      const r = await api(`/actions/runs?head_sha=${p.head.sha}&per_page=30`);
      const prRuns = r.status === 200 ? Runs.parse(r.json).workflow_runs : [];
      prs.push({ number: p.number, title: p.title.slice(0, 160), author: p.user?.login ?? "", draft: !!p.draft, ci: ciOf(prRuns), review: verdictOf(prRuns), updated_at: p.updated_at, url: p.html_url });
    }
    const cs = await api("/code-scanning/alerts?state=open&per_page=100");
    const csAlerts = cs.status === 200 ? z.array(Alert).max(100).parse(cs.json) : [];
    const db = await api("/dependabot/alerts?state=open&per_page=100");
    const dbAlerts = db.status === 200 ? z.array(Alert).max(100).parse(db.json) : [];
    const rel = await api("/releases/latest");
    const latestRel = rel.status === 200 ? Latest.parse(rel.json) : null;
    return {
      checked_at, ok: true, detail: "", repo: REPO,
      main: latest.map((r) => ({ workflow: r.name ?? "", conclusion: r.conclusion ?? "", status: r.status ?? "", updated_at: r.updated_at, url: r.html_url })),
      pulls: prs,
      code_scanning: { access: cs.status === 200, open: csAlerts.length, by_severity: count(csAlerts) },
      dependabot: { access: db.status === 200, open: dbAlerts.length, by_severity: count(dbAlerts) },
      release: latestRel ? { tag: latestRel.tag_name, published_at: latestRel.published_at ?? "", url: latestRel.html_url, running: o.running, current: latestRel.tag_name.replace(/^(purser-os-)?v/, "") === o.running } : null,
    };
  } catch (e) {
    return { ...empty, detail: `the repository could not be read: ${(e as Error).message.slice(0, 160)}` };
  }
}
