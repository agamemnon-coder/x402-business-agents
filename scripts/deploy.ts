// npm run deploy: the documented, repeatable deploy of both Workers (ASVS 4.0.3 V1.14.4, V14.1.1; docs/runbook.md,
// "Deploy"). Run by the owner on their own computer with their wrangler login; it holds no secret and prints none.
//
// 1. Refuses a tree with uncommitted changes, or a commit that is not on origin/main (after fetching it).
// 2. Deploys purser-try (cloud/wrangler.try.jsonc), then kit11 (npm run relay:deploy), each with the commit's short sha
//    and the build time stamped in as Worker vars (GIT_SHA, BUILT_AT): never secrets.
// 3. Checks each live health answer (purser-try /v1/health, kit11 /health) until it reports that commit (a minute at
//    most), and that it carries the baseline security headers. Exits non-zero on any refusal or failed check.
// 4. With GITHUB_TOKEN (or GH_TOKEN) set, records each target as a GitHub Deployment of the full commit, with a success
//    status carrying the Worker's address (and the Actions run's log, in a workflow); without one, says in one line that
//    it was not recorded. The token is sent to api.github.com only and never printed.
//
// npm run deploy -- --check-only: only step 3, against the commit checked out (to check what is live).
// npm run deploy -- --only <purser-try|kit11>: that target alone (.github/workflows/deploy.yml runs one per environment).
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import process from "node:process";

/** A Worker the deploy ships: its config, its health path and its public address (the GitHub environment's URL). */
export interface Target { name: string; config: string; health: string; url: string }
export const TARGETS: Target[] = [
  { name: "purser-try", config: "cloud/wrangler.try.jsonc", health: "/v1/health", url: "https://purser-try.max-31b.workers.dev" },
  { name: "kit11", config: "worker/wrangler.jsonc", health: "/health", url: "https://kit11.max-31b.workers.dev" },
];
/** The repository the deployments are recorded on. */
export const GITHUB_REPO = "agamemnon-coder/x402-business-agents";

/** The targets an argument list asks for: both, or the one named by --only. */
export function selectTargets(argv: string[]): Target[] {
  const i = argv.findIndex((a) => a === "--only" || a.startsWith("--only="));
  if (i < 0) return TARGETS;
  const name = argv[i]!.startsWith("--only=") ? argv[i]!.slice("--only=".length) : argv[i + 1];
  const t = TARGETS.find((x) => x.name === name);
  if (!t) throw new Error(`--only takes ${TARGETS.map((x) => x.name).join(" or ")}`);
  return [t];
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Records each target as a GitHub Deployment of `sha` (the full commit) with a success status: POST
 * /repos/{repo}/deployments, then /deployments/{id}/statuses with the Worker's address and, in a workflow, the run's log.
 * Without GITHUB_TOKEN or GH_TOKEN it calls nothing and returns one line that says so. The lines it returns never hold
 * the token; a refusal from GitHub throws, naming the target and GitHub's message.
 */
export async function recordDeployments(o: { sha: string; targets: Target[]; env?: Record<string, string | undefined>; fetch?: FetchLike }): Promise<{ recorded: { target: string; id: number }[]; lines: string[] }> {
  const env = o.env ?? process.env;
  const token = env.GITHUB_TOKEN || env.GH_TOKEN;
  if (!token) return { recorded: [], lines: ["deployment not recorded on GitHub: set GITHUB_TOKEN or GH_TOKEN (deployments: write) to record it"] };
  if (!/^[0-9a-f]{40}$/.test(o.sha)) throw new Error(`a GitHub deployment needs the full commit, not ${JSON.stringify(o.sha)}`);
  const doFetch: FetchLike = o.fetch ?? ((i, init) => fetch(i, init));
  const logUrl = env.GITHUB_SERVER_URL && env.GITHUB_REPOSITORY && env.GITHUB_RUN_ID ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}` : undefined;
  const api = `https://api.github.com/repos/${GITHUB_REPO}`;
  const post = async (target: string, path: string, body: Record<string, unknown>): Promise<{ id?: unknown }> => {
    const res = await doFetch(`${api}${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "content-type": "application/json", "user-agent": "purser-deploy" },
      body: JSON.stringify(body),
    });
    const answer = (await res.json().catch(() => ({}))) as { id?: unknown; message?: unknown };
    if (!res.ok) throw new Error(`GitHub refused to record ${target} (POST ${path.replace(/\/\d+\//, "/{id}/")}): HTTP ${res.status}${typeof answer.message === "string" ? ` ${answer.message}` : ""}`);
    return answer;
  };
  const recorded: { target: string; id: number }[] = [];
  const lines: string[] = [];
  for (const t of o.targets) {
    const { id } = await post(t.name, "/deployments", { ref: o.sha, environment: t.name, auto_merge: false, required_contexts: [], description: `npm run deploy of ${short(o.sha)}` });
    if (typeof id !== "number") throw new Error(`GitHub answered no deployment id for ${t.name}`);
    await post(t.name, `/deployments/${id}/statuses`, { state: "success", environment_url: t.url, ...(logUrl ? { log_url: logUrl } : {}), description: `live at ${short(o.sha)}`, auto_inactive: true });
    recorded.push({ target: t.name, id });
    lines.push(`recorded on GitHub: deployment ${id} of ${t.name} at ${short(o.sha)} (${t.url})`);
  }
  return { recorded, lines };
}
/** Headers every answer of both Workers carries (cloud/src/baseHeaders.ts, worker/src/core.ts COMMON_HEADERS). */
export const BASELINE_HEADERS = ["strict-transport-security", "x-content-type-options"];

const short = (sha: string) => sha.slice(0, 12);

/** Why this tree may not be deployed, or null. */
export function deployRefusal(a: { dirty: string[]; sha: string; onOriginMain: boolean }): string | null {
  if (!/^[0-9a-f]{40}$/.test(a.sha)) return "no commit checked out";
  if (a.dirty.length) return `the tree has uncommitted changes (${a.dirty.slice(0, 3).join("; ")}): commit them to main first`;
  if (!a.onOriginMain) return `commit ${short(a.sha)} is not on origin/main: deploy only what was merged`;
  return null;
}

/** The wrangler arguments that stamp the commit and the build time into a Worker. */
export function stampArgs(sha: string, now: Date): string[] {
  return ["--var", `GIT_SHA:${short(sha)}`, "--var", `BUILT_AT:${now.toISOString()}`];
}

/** What is wrong with a live health answer for this commit; empty when it is right. */
export function liveProblems(r: { status: number; headers: Headers; body: unknown }, sha: string): string[] {
  const out: string[] = [];
  const got = (r.body as { build?: { sha?: unknown } } | null)?.build?.sha;
  if (typeof got !== "string" || !got) out.push("the live health reports no commit (build.sha)");
  else if (got !== short(sha)) out.push(`the live health reports ${got}, not ${short(sha)}`);
  for (const h of BASELINE_HEADERS) if (!r.headers.get(h)) out.push(`the live answer lacks ${h}`);
  return out;
}

const git = (args: string[]) => spawnSync("git", args, { encoding: "utf8" });

/** The Worker's own address, from its config (ORIGIN) or, for kit11, its workers.dev address. */
async function originOf(t: Target): Promise<string> {
  if (t.name === "kit11") return (await import("../src/relay/config.js")).relayConfig().then((c) => c.url);
  const text = readFileSync(t.config, "utf8");
  const m = /"ORIGIN"\s*:\s*"(https:\/\/[^"]+)"/.exec(text);
  if (!m) throw new Error(`${t.config} names no ORIGIN`);
  return m[1]!;
}

async function checkLive(t: Target, sha: string): Promise<string[]> {
  const url = `${await originOf(t)}${t.health}`;
  let problems: string[] = ["not reached"];
  for (let i = 0; i < 12; i++) {
    try {
      const res = await fetch(url, { headers: { "cache-control": "no-cache" } });
      problems = liveProblems({ status: res.status, headers: res.headers, body: await res.json().catch(() => null) }, sha);
    } catch (e) { problems = [`${url}: ${e instanceof Error ? e.message : String(e)}`]; }
    if (!problems.length) return [];
    await new Promise((r) => setTimeout(r, 5000));
  }
  return problems.map((p) => `${t.name}: ${p}`);
}

if (process.argv[1]?.endsWith("deploy.ts")) {
  const checkOnly = process.argv.includes("--check-only");
  let targets: Target[];
  try { targets = selectTargets(process.argv.slice(2)); } catch (e) { console.error(`deploy refused: ${(e as Error).message}`); process.exit(2); }
  const only = (name: string) => targets.some((t) => t.name === name);
  const sha = git(["rev-parse", "HEAD"]).stdout.trim();
  if (!checkOnly) {
    git(["fetch", "--quiet", "origin", "main"]);
    const refusal = deployRefusal({
      dirty: git(["status", "--porcelain"]).stdout.split("\n").filter(Boolean),
      sha,
      onOriginMain: git(["merge-base", "--is-ancestor", sha, "origin/main"]).status === 0,
    });
    if (refusal) { console.error(`deploy refused: ${refusal}`); process.exit(2); }
    const stamp = stampArgs(sha, new Date());
    const steps: [string, string[]][] = [
      ...(only("purser-try") ? [
        ["npm", ["run", "cloud:pdfjs"]],
        [process.execPath, ["worker/node_modules/wrangler/bin/wrangler.js", "deploy", "-c", "cloud/wrangler.try.jsonc", ...stamp]],
      ] as [string, string[]][] : []),
      ...(only("kit11") ? [["npx", ["tsx", "src/cli/relay-deploy.ts", ...stamp]]] as [string, string[]][] : []),
    ];
    for (const [cmd, args] of steps) {
      const r = spawnSync(cmd, args, { stdio: "inherit", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
      if (r.status !== 0) { console.error(`deploy stopped: ${cmd} ${args.slice(0, 3).join(" ")} failed (exit ${r.status})`); process.exit(1); }
    }
  }
  const problems = (await Promise.all(targets.map((t) => checkLive(t, sha)))).flat();
  for (const p of problems) console.error(`post-deploy check: ${p}`);
  if (problems.length) process.exit(1);
  console.log(`live: ${targets.map((t) => t.name).join(" and ")} at ${short(sha)}, baseline headers served`);
  if (!checkOnly) {
    try {
      for (const line of (await recordDeployments({ sha, targets })).lines) console.log(line);
    } catch (e) {
      console.error(`live, but ${(e as Error).message}`);
      process.exit(1);
    }
  }
}
