// npm run cloud:drift [-- --secrets <file.json>] [-- --brief]: what Cloudflare runs now against what the repository says
// (src/ops/cloudDrift.ts, P10-005): each Worker's bindings and what they point to, variables, crons, logs and addresses, the
// queues' readers and the zone's settings. The configs are read at the commit the live Worker is stamped with, so a change
// that is merged and not deployed yet is no drift; a live Worker without a commit of main is. Then the code that runs
// against the signed manifest (src/codeTransparency/liveScript.ts, P10-020).
//
// Needs CLOUDFLARE_READ_TOKEN (read only: the permissions are listed in src/ops/cloudDrift.ts) and CLOUDFLARE_ACCOUNT_ID; the
// token goes to api.cloudflare.com only and is never printed. The deploy's CLOUDFLARE_API_TOKEN is not used: it can write. --secrets names, per Worker, the secrets it should hold
// ({ "purser-try": ["SESSION_SECRET", ...] }). --brief is for a log that anyone can read (.github/workflows/live-watch.yml):
// how many differences and of what kind, not which. Exits 1 on any drift, 2 when something could not be read. It changes
// nothing.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { briefly, cloudFindings, expectationOf, parseJsonc, type Finding, type WatchedWorker } from "../src/ops/cloudDrift.js";
import { ZONE } from "../src/ops/cloudSettings.js";
import { documentedSecrets } from "../src/ops/secretReconcile.js";
import { liveScriptProblems, recordedDeployment, type MainGit } from "../src/codeTransparency/liveScript.js";
import { CODE_MANIFEST_PATH } from "../src/codeTransparency/manifest.js";
import { committedTrust } from "../src/codeTransparency/sign.js";
import { GITHUB_REPO, TARGETS } from "./deploy.js";

export interface RepoGit extends MainGit { show(sha: string, file: string): string | null }

const git = (args: string[]) => spawnSync("git", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
export const repoGit: RepoGit = {
  onMain: (sha) => {
    if (!/^[0-9a-f]{7,40}$/.test(sha)) return null;
    const full = git(["rev-parse", "--verify", "--quiet", "--end-of-options", `${sha}^{commit}`]);
    const at = full.status === 0 ? full.stdout.trim() : "";
    return /^[0-9a-f]{40}$/.test(at) && git(["merge-base", "--is-ancestor", at, "origin/main"]).status === 0 ? at : null;
  },
  holds: (b, a) => a === b || git(["merge-base", "--is-ancestor", a, b]).status === 0,
  show: (sha, file) => { const r = git(["show", `${sha}:${file}`]); return r.status === 0 ? r.stdout : null; },
};

/** The running code of every Worker against its signed manifest; what cannot be read is said, never a pass. */
async function codeFindings(token: string, account: string): Promise<{ findings: Finding[]; unread: string[] }> {
  const findings: Finding[] = [], unread: string[] = [], trust = committedTrust(process.cwd());
  for (const t of TARGETS) {
    try {
      const res = await fetch(`${t.url}${CODE_MANIFEST_PATH}`, { headers: { "cache-control": "no-cache" }, redirect: "error" });
      if (!res.ok) throw new Error(`${CODE_MANIFEST_PATH} answered ${res.status}`);
      const recorded = await recordedDeployment(GITHUB_REPO, t.name, process.env.GITHUB_TOKEN);
      const problems = await liveScriptProblems({ target: t, record: await res.json(), trust, git: repoGit, recorded, token, account });
      findings.push(...problems.map((text) => ({ where: t.name, kind: "code", text })));
    } catch (e) { unread.push(`${t.name}: ${(e as Error).message}`); }
  }
  return { findings, unread };
}

/** The Workers the deploy ships, each with its config as it was at the commit the live one names. */
export const watchedWorkers = (g: RepoGit, secrets: Record<string, string[]> | null): WatchedWorker[] => TARGETS.map((t) => ({
  name: t.name,
  expect: (stamp) => {
    if (!stamp) return "the live version names no commit, so it was not put there by the deploy";
    const at = g.onMain(stamp);
    if (!at) return "the live version names a commit that is not on main";
    const text = g.show(at, t.config);
    if (text === null) return `the config ${t.config} is not in the commit the live version names`;
    return expectationOf(parseJsonc(text) as Record<string, unknown>, secrets ? (secrets[t.name] ?? []) : null);
  },
}));

async function main(): Promise<number> {
  const args = process.argv.slice(2).filter((a) => a !== "--");
  const brief = args.includes("--brief"), at = args.indexOf("--secrets");
  const secrets = at >= 0 ? z.record(z.string().regex(/^[a-z0-9-]{1,63}$/), z.array(z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/)).max(64)).parse(JSON.parse(readFileSync(args[at + 1] ?? "", "utf8"))) : null;
  const token = process.env.CLOUDFLARE_READ_TOKEN ?? "", account = process.env.CLOUDFLARE_ACCOUNT_ID ?? "";
  if (!token || !account) { console.error("cloud:drift needs CLOUDFLARE_READ_TOKEN (read only, see src/ops/cloudDrift.ts) and CLOUDFLARE_ACCOUNT_ID"); return 2; }
  const documented = documentedSecrets(readFileSync("docs/security/key-management.md", "utf8"));
  const settings = await cloudFindings({ token, account, workers: watchedWorkers(repoGit, secrets), zone: ZONE, documented });
  const code = await codeFindings(token, account);
  const findings = [...settings.findings, ...code.findings], unread = [...settings.unread, ...code.unread];
  for (const l of brief ? briefly(findings) : findings.map((f) => f.text)) console.log(`drift: ${l}`);
  if (brief && findings.length) console.log("which ones: npm run cloud:drift on your own computer, with the read token");
  for (const u of brief ? (unread.length ? [`${unread.length} answer(s)`] : []) : unread) console.error(`not read: ${u}`);
  if (findings.length) return 1;
  if (unread.length) return 2;
  console.log(`no drift: ${TARGETS.map((t) => t.name).join(", ")}, their queues and ${ZONE.name} are what the repository says, and the code that runs is the signed manifest's`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main().then((c) => process.exit(c), (e: unknown) => { console.error(`cloud:drift stopped: ${(e as Error).message}`); process.exit(2); });
