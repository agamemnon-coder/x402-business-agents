// npm run deploy: the documented, repeatable deploy of both Workers (ASVS 4.0.3 V1.14.4, V14.1.1; docs/runbook.md,
// "Deploy"). Run by the owner on their own computer with their wrangler login; it holds no secret and prints none.
//
// 1. Refuses a tree with uncommitted changes, or a commit that is not on origin/main (after fetching it).
// 2. Builds, then deploys purser-try (cloud/wrangler.try.jsonc), then kit11 (worker/wrangler.jsonc, then its RELAY_TOKEN
//    secret, as npm run relay:deploy does), each with the commit's short sha and the build time stamped in as Worker
//    vars (GIT_SHA, BUILT_AT): never secrets.
// 3. Checks each live health answer (purser-try /v1/health, kit11 /health) until it reports that commit (a minute at
//    most), and that it carries the baseline security headers. Exits non-zero on any refusal or failed check.
// 4. With GITHUB_TOKEN (or GH_TOKEN) set, records each target as a GitHub Deployment of the full commit, with a success
//    status carrying the Worker's address (and the Actions run's log, in a workflow); without one, says in one line that
//    it was not recorded. The token is sent to api.github.com only and never printed.
//
// Since 30 November the build and the deploy are two steps: each Worker is built once into a bundle (wrangler deploy
// --dry-run --outdir: the bundled script and its modules, and purser-try's static assets beside it), and the deploy
// uploads exactly that bundle (wrangler deploy <entry> --no-bundle, with --assets for purser-try), nothing rebuilt. CI
// builds and attests the bundles in a job with no secrets, and each deploy job verifies the attestation before it
// deploys (.github/workflows/deploy.yml); run at home, the two steps run one after the other through a temporary folder.
//
// npm run deploy -- --check-only: only step 3, against the commit checked out (to check what is live).
// npm run deploy -- --only <purser-try|kit11>: that target alone (.github/workflows/deploy.yml runs one per environment).
// npm run deploy -- --build-only <dir>: only build the bundles into <dir>/<target>/ (no credentials, nothing deployed).
// npm run deploy -- --prebuilt <dir>: deploy the bundles already in <dir>/<target>/, as they are.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";

/**
 * A Worker the deploy ships: its config, its health path, its public address (the GitHub environment's URL), the
 * bundled script's file name (wrangler names it after the config's main) and, for purser-try, its static assets.
 */
export interface Target { name: string; config: string; health: string; url: string; entry: string; assets?: string }
export const TARGETS: Target[] = [
  { name: "purser-try", config: "cloud/wrangler.try.jsonc", health: "/v1/health", url: "https://purser-try.max-31b.workers.dev", entry: "entry.js", assets: "cloud/public" },
  { name: "kit11", config: "worker/wrangler.jsonc", health: "/health", url: "https://kit11.max-31b.workers.dev", entry: "index.js" },
];
/** wrangler, the copy pinned in worker/, started through node (node_modules/.bin/wrangler is a sh script Windows cannot start). */
export const WRANGLER = "worker/node_modules/wrangler/bin/wrangler.js";

/** One command of the build or the deploy; `input` goes to its stdin (the relay token), never into its arguments. */
export interface Step { cmd: string; args: string[]; input?: string; copy?: { from: string; to: string } }

/** Where a target's bundle lives in a bundle folder: the script and its modules, and the static assets. */
export const bundlePaths = (t: Target, dir: string) => ({ worker: join(dir, t.name, "worker"), assets: join(dir, t.name, "assets") });

/** The steps that build a target's bundle into dir/<target>/ without deploying anything (no credentials needed). */
export function buildSteps(t: Target, dir: string, node = process.execPath): Step[] {
  const out = bundlePaths(t, dir);
  const bundle: Step = { cmd: node, args: [WRANGLER, "deploy", "--dry-run", "--outdir", out.worker, "-c", t.config] };
  if (t.assets) return [{ cmd: "npm", args: ["run", "cloud:pdfjs"] }, bundle, { cmd: "copy", args: [], copy: { from: t.assets, to: out.assets } }];
  return [{ cmd: "npm", args: ["run", "relay:pages"] }, bundle];
}

/**
 * The steps that deploy a target's prebuilt bundle from dir/<target>/ as it is: `wrangler deploy <entry> --no-bundle`
 * with the target's config (bindings, migrations, triggers) and the commit stamp, purser-try with its bundled assets;
 * kit11 then gets its RELAY_TOKEN secret on stdin.
 */
export function deploySteps(t: Target, dir: string, stamp: string[], relayToken?: string, node = process.execPath): Step[] {
  const b = bundlePaths(t, dir);
  const deploy: Step = { cmd: node, args: [WRANGLER, "deploy", join(b.worker, t.entry), "--no-bundle", ...(t.assets ? ["--assets", b.assets] : []), "-c", t.config, ...stamp] };
  if (t.name !== "kit11") return [deploy];
  if (!relayToken) throw new Error("kit11 needs its relay token (KIT11_RELAY_TOKEN, or CLOUDFLARE_API_TOKEN to derive it)");
  return [deploy, { cmd: node, args: [WRANGLER, "secret", "put", "RELAY_TOKEN", "-c", t.config], input: relayToken }];
}

/** What is missing from a bundle folder for these targets; empty when each has its script (and its assets). */
export function bundleProblems(targets: Target[], dir: string, exists: (p: string) => boolean = existsSync): string[] {
  const out: string[] = [];
  for (const t of targets) {
    const b = bundlePaths(t, dir);
    if (!exists(join(b.worker, t.entry))) out.push(`${t.name}: no ${join(b.worker, t.entry)}`);
    if (t.assets && !exists(b.assets)) out.push(`${t.name}: no assets folder ${b.assets}`);
  }
  return out;
}

/** The folder after a flag (`--flag dir` or `--flag=dir`), or undefined when the flag is absent. */
export function flagValue(argv: string[], flag: string): string | undefined {
  const i = argv.findIndex((a) => a === flag || a.startsWith(`${flag}=`));
  if (i < 0) return undefined;
  const v = argv[i]!.startsWith(`${flag}=`) ? argv[i]!.slice(flag.length + 1) : argv[i + 1];
  if (!v || v.startsWith("--")) throw new Error(`${flag} takes a folder`);
  return v;
}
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

function runSteps(steps: Step[]): void {
  for (const st of steps) {
    if (st.copy) {
      rmSync(st.copy.to, { recursive: true, force: true });
      cpSync(st.copy.from, st.copy.to, { recursive: true });
      continue;
    }
    const viaNode = st.cmd === process.execPath;
    const r = spawnSync(st.cmd, st.args, {
      stdio: [st.input === undefined ? "inherit" : "pipe", "inherit", "inherit"], input: st.input,
      shell: st.cmd === "npm" && process.platform === "win32", env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
    });
    if (r.status !== 0) {
      console.error(`deploy stopped: ${viaNode ? "wrangler" : st.cmd} ${st.args.slice(viaNode ? 1 : 0, viaNode ? 3 : 2).join(" ")} failed (exit ${r.status})`);
      process.exit(1);
    }
  }
}

if (process.argv[1]?.endsWith("deploy.ts")) {
  const argv = process.argv.slice(2);
  const checkOnly = argv.includes("--check-only");
  let targets: Target[], buildOnly: string | undefined, prebuilt: string | undefined;
  try {
    targets = selectTargets(argv);
    buildOnly = flagValue(argv, "--build-only");
    prebuilt = flagValue(argv, "--prebuilt");
    if (buildOnly && prebuilt) throw new Error("--build-only and --prebuilt do not go together");
  } catch (e) { console.error(`deploy refused: ${(e as Error).message}`); process.exit(2); }
  const chosen = TARGETS.filter((t) => targets.some((x) => x.name === t.name));
  const sha = git(["rev-parse", "HEAD"]).stdout.trim();
  if (!checkOnly) {
    git(["fetch", "--quiet", "origin", "main"]);
    const refusal = deployRefusal({
      dirty: git(["status", "--porcelain"]).stdout.split("\n").filter(Boolean),
      sha,
      onOriginMain: git(["merge-base", "--is-ancestor", sha, "origin/main"]).status === 0,
    });
    if (refusal) { console.error(`deploy refused: ${refusal}`); process.exit(2); }
    // Build (unless the bundles were built, attested and verified before), then deploy exactly what was built.
    const dir = resolve(prebuilt ?? buildOnly ?? mkdtempSync(join(tmpdir(), "purser-bundle-")));
    if (!prebuilt) {
      runSteps(chosen.flatMap((t) => buildSteps(t, dir)));
      console.log(`built: ${chosen.map((t) => t.name).join(" and ")} in ${dir}`);
      if (buildOnly) process.exit(0);
    }
    const missing = bundleProblems(chosen, dir);
    if (missing.length) { for (const m of missing) console.error(`deploy refused: ${m}`); process.exit(2); }
    const { relayToken } = await import("../src/relay/config.js");
    const stamp = stampArgs(sha, new Date());
    try {
      runSteps(chosen.flatMap((t) => deploySteps(t, dir, stamp, t.name === "kit11" ? relayToken() ?? undefined : undefined)));
    } catch (e) { console.error(`deploy refused: ${(e as Error).message}`); process.exit(2); }
    if (!prebuilt) rmSync(dir, { recursive: true, force: true });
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
