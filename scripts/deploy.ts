// npm run deploy: the documented, repeatable deploy of both Workers (ASVS 4.0.3 V1.14.4, V14.1.1; docs/runbook.md,
// "Deploy"). Run by the owner on their own computer with their wrangler login; it holds no secret and prints none.
//
// 1. Refuses a tree with uncommitted changes, or a commit that is not on origin/main (after fetching it).
//    And, for purser-try and purser-cloud, a commit that does not hold the one that is live (olderThanLive): they never go
//    back. A live version that cannot be read is refused too, until a person names it: --live-commit <commit>.
//    A live version whose health names no commit is read at Cloudflare (liveCommit): GitHub's list lacks a deploy that failed.
// 2. Builds, then deploys purser-try (cloud/wrangler.try.jsonc), then kit11 (worker/wrangler.jsonc, then its RELAY_TOKEN
//    secret; npm run relay:deploy is this for kit11 alone); purser-cloud (cloud/wrangler.jsonc) only when it is named (--only purser-cloud).
//    purser-try and purser-cloud get their D1's pending migrations first, after its bookmark is printed. Each with the commit's short sha and the build time stamped in as Worker
//    vars (GIT_SHA, BUILT_AT): never secrets.
// 3. Checks each live health answer (purser-try /v1/health, kit11 /health) until it reports that commit (a minute at
//    most), and that it carries the baseline security headers. Exits non-zero on any refusal or failed check. A kit11 that
//    fails goes back to the version that served before, by its id; purser-try and purser-cloud never go back (FORWARD_ONLY).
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
// Since 4 December the code people run is verifiable (docs/security/code-transparency.md): each bundle is built twice
// with a pinned toolchain and environment and the two builds compared file by file; each target's code manifest (every
// file with its route and SHA-384, the approval pages' scripts, the commit) is signed with the code transparency key
// (Ed25519 + ML-DSA-65) and published in Rekor; the deploy gate (src/codeTransparency/gate.ts) refuses a dirty tree, an
// unsigned commit, another toolchain, a build that is not reproducible, and a manifest that is not signed, not in the log
// or not the bundle's; the manifest is served at /.well-known/purser-code-manifest.json; and after the deploy every
// served file, page and script is fetched and held to it (src/codeTransparency/live.ts).
// STAGED until docs/transparency/code/purser-code-transparency.pub.json is committed (the owner has not made the key yet,
// 4 Dec): the clean tree on main, the signed commit, the pinned toolchain and the double build are still required; no
// manifest is signed, published, deployed or checked, and every run says so loudly (src/codeTransparency/gate.ts). Once
// the file is committed, the full gate is mandatory and nothing skips it.
//
// npm run deploy -- --check-only: only step 3, against the commit checked out (to check what is live), and the live
// code against the manifest the site serves.
// npm run deploy -- --check-first: the new version is checked at 0% before it serves anybody (checkFirstAsked, P10-021).
// npm run deploy -- --only <purser-try|kit11|purser-cloud>: that target alone (.github/workflows/deploy.yml runs one per environment).
// npm run deploy -- --only purser-gateway: the bank gateway in a Worker of its own, alone (GATEWAY below).
// npm run deploy -- --build-only <dir>: only build the bundles into <dir>/<target>/, twice, and compare (no credentials,
//   nothing deployed); writes <dir>/build-report.json and exits 1 when the two builds differ.
// npm run deploy -- --prebuilt <dir>: deploy the bundles already in <dir>/<target>/, as they are.
// npm run deploy -- --manifests <dir>: the published records <dir>/<target>.json (CI's code-manifest job); without it the
//   deploy signs and publishes them itself (PURSER_CODE_TRANSPARENCY_KEY and PURSER_TRANSPARENCY_KEY, or their _FILE).
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { BUILD_REPORT, buildEnv, buildInputs, bundleAgainstManifest, bundleFiles, compareBuilds, normaliseBundle, readBuildReport, toolchain, toolchainRefusal, type BuildReport } from "../src/codeTransparency/build.js";
import { codeCheckOutcome, codeGateRefusals, codeTransparencyMode, githubSignature, STAGED_WARNING, transparencyGuardEvents, type GateFacts } from "../src/codeTransparency/gate.js";
import { appendGuardRecord } from "../src/guard/records.js";
import { CODE_MANIFEST_PATH, type CodeLogRecord } from "../src/codeTransparency/manifest.js";
import type { CodeTrust } from "../src/codeTransparency/verify.js";

/**
 * A Worker the deploy ships: its config, its health path, its public address (the GitHub environment's URL), the
 * bundled script's file name (wrangler names it after the config's main) and, for purser-try, its static assets. `d1`: its
 * own D1 database, whose pending migrations go before its code (migrateSteps); every target with one names it
 * (test/deploy-migrations.test.ts holds this to the configurations). `forwardOnly`: never put back (FORWARD_ONLY). `named`:
 * deployed only with --only <name>.
 */
export interface Target { name: string; config: string; health: string; url: string; entry: string; assets?: string; d1?: string; forwardOnly?: true; named?: true }
export const TARGETS: Target[] = [
  { name: "purser-try", config: "cloud/wrangler.try.jsonc", health: "/v1/health", url: "https://purser-try.max-31b.workers.dev", entry: "entry.js", assets: "cloud/public", d1: "purser-try", forwardOnly: true },
  { name: "kit11", config: "worker/wrangler.jsonc", health: "/health", url: "https://kit11.max-31b.workers.dev", entry: "index.js" },
  // The product's Purser Cloud on app.purseragent.com (16 Dec 2026, the owner: "put it in the deploy button"), until then
  // deployed by hand. Third, because it binds kit11's AwxGateway service. Its D1 migrations are applied first (d1).
  { name: "purser-cloud", config: "cloud/wrangler.jsonc", health: "/v1/health", url: "https://app.purseragent.com", entry: "entry.js", assets: "cloud/public", d1: "purser-cloud", forwardOnly: true, named: true },
];
/**
 * Why purser-try and purser-cloud are not put back (22 Dec 2026): their version encrypts the companies' files, and one from
 * before cannot read them. Once every version a rollback could reach encrypts files, `forwardOnly` can go.
 */
export const FORWARD_ONLY = "a version from before file encryption hands out an encrypted invoice as if it were the file, stores new files in plain form, and does not know a stop a person set. Go forward: repair it on main and deploy again (docs/security/owner-actions.md, \"Deploying the version that encrypts files\"; docs/runbook.md, Deploy)";

/**
 * The bank gateway in a Worker of its own (25 Dec 2026, checklist P10-008; worker/src/gatewayWorker.ts). Apart from
 * TARGETS: no address, so no health, page or manifest to read; deployed with --only purser-gateway, after kit11 (whose
 * memory it asks) and before a Purser Cloud that binds to it. It is checked at Cloudflare (the commit of the version that
 * serves alone) and goes back to the version from before when that is another.
 */
export const GATEWAY: Target = { name: "purser-gateway", config: "worker/wrangler.gateway.jsonc", health: "", url: "", entry: "gatewayWorker.js", named: true };
/** The secrets the gateway needs before anything may bind to it. */
export const GATEWAY_SECRETS = ["AWX_ACT_CLIENT_ID", "AWX_ACT_API_KEY", "AWX_GATEWAY_WRITE"] as const;

/** Whether --only names the gateway. */
export const gatewayAsked = (argv: readonly string[]): boolean => argv.some((a, i) => a === `--only=${GATEWAY.name}` || (a === "--only" && argv[i + 1] === GATEWAY.name));
/** Whether a Worker's configuration binds the gateway's own Worker (one word in cloud/wrangler*.jsonc: "service"). */
export const bindsGateway = (config: string): boolean => new RegExp(`^[^/\\n]*"service"\\s*:\\s*"${GATEWAY.name}"`, "m").test(config);

/**
 * Why a Worker that binds the gateway may not go out yet, or null: the gateway must serve and hold its secrets first, or
 * the engine's payments would meet a gateway without a key. `secrets`: the names wrangler lists, null when it cannot say.
 */
export function gatewayNotReady(t: Target, o: { config: string; serving: string | null; secrets: readonly string[] | null }): string | null {
  if (!bindsGateway(o.config)) return null;
  const missing = o.secrets && GATEWAY_SECRETS.filter((s) => !o.secrets!.includes(s));
  if (o.serving && missing && !missing.length) return null;
  const why = !o.serving ? "does not serve yet, or not as one version" : missing ? `lacks ${missing.join(", ")}` : "could not be asked which secrets it holds";
  return `${t.name} binds ${GATEWAY.name}, which ${why}. First: npm run deploy -- --only ${GATEWAY.name}, then its secrets (docs/runbook.md, "The bank gateway in a Worker of its own")`;
}
/** The names in `wrangler secret list --format json`, or null when it is not that. */
export function secretNames(json: string | null): string[] | null {
  try {
    const v = JSON.parse(json ?? "") as { name?: unknown }[];
    return Array.isArray(v) ? v.flatMap((x) => (typeof x?.name === "string" ? [x.name] : [])) : null;
  } catch { return null; }
}

export interface GatewayDeployDeps { run(steps: Step[]): void; serving(): string | null; commit(): string | null; tries: number; wait(): Promise<void> }
/** Deploys the gateway's bundle and looks at Cloudflare which commit serves alone; another one: back to the version from before. */
export async function deployGateway(o: { dir: string; stamp: string[]; sha: string }, d: GatewayDeployDeps): Promise<{ ok: boolean; lines: string[] }> {
  const before = d.serving();
  d.run(deploySteps(GATEWAY, o.dir, o.stamp));
  let got: string | null = null;
  for (let i = 0; i < d.tries; i++) {
    got = d.commit();
    if (got && got === short(o.sha)) return { ok: true, lines: [`${GATEWAY.name}: ${got} serves alone. Way back: wrangler rollback ${before ?? "<version id>"} -c ${GATEWAY.config}, or the word kit11 again in cloud/wrangler*.jsonc`] };
    await d.wait();
  }
  const why = `${GATEWAY.name}: ${got ?? "no single version"} serves, not ${short(o.sha)}`;
  if (!before) return { ok: false, lines: [why, "nothing was rolled back: no version served before this one, and nothing binds to it yet"] };
  d.run(rollbackSteps(GATEWAY, o.sha, before));
  return { ok: false, lines: [why, d.serving() === before ? `rolled back to ${before}` : `the rollback to ${before} is not confirmed: wrangler deployments status -c ${GATEWAY.config}`] };
}

/** A commit as a health answer or a person names it: hexadecimal only, so nothing else ever reaches git. */
const COMMIT = /^[0-9a-f]{7,40}$/;

/** --live-commit <commit>: what a person says is live, for a live version this script cannot read. */
export function liveCommitFlag(argv: readonly string[]): string | undefined {
  const i = argv.findIndex((a) => a === "--live-commit" || a.startsWith("--live-commit="));
  if (i < 0) return undefined;
  const v = argv[i]!.startsWith("--live-commit=") ? argv[i]!.slice("--live-commit=".length) : argv[i + 1];
  if (!v || !COMMIT.test(v)) throw new Error("--live-commit takes the commit that is live (7 to 40 hexadecimal characters)");
  return v;
}

/** What olderThanLive asks of git: a commit's full name, or null when this clone has none like it; and whether `b` holds `a`. */
export interface CommitGit { full(name: string): string | null; holds(b: string, a: string): boolean }
export const commitIn = (cwd?: string): CommitGit => ({
  full: (name) => {
    if (!COMMIT.test(name)) return null;
    const r = spawnSync("git", ["rev-parse", "--verify", "--quiet", "--end-of-options", `${name}^{commit}`], { cwd, encoding: "utf8" });
    return r.status === 0 && /^[0-9a-f]{40}$/.test(r.stdout.trim()) ? r.stdout.trim() : null;
  },
  holds: (b, a) => a === b || spawnSync("git", ["merge-base", "--is-ancestor", a, b], { cwd, encoding: "utf8" }).status === 0,
});

/**
 * Why this commit may not replace what is live, or null (24 Dec 2026). A target that only goes forward takes the commit that
 * is live, or one that holds it; an older one is a rollback by another name. `live`: the commit its health names. What was
 * read stands whatever a person says; `named` counts only when nothing usable was read, and is held to the same rule.
 */
export function olderThanLive(o: { target: Target; sha: string; live: string | null; named?: string; git: CommitGit }): string | null {
  if (!o.target.forwardOnly) return null;
  const { name } = o.target, read = o.live ? o.git.full(o.live) : null;
  if (!read && !o.named) {
    return `${name}: ${o.live ? `what is live names ${JSON.stringify(o.live.slice(0, 40))}, which is no commit of this clone` : "which commit is live could not be read"}, so this may be an older version. Ask Cloudflare what it serves (${liveLookUp(o.target)}): the GIT_SHA of that version is the live commit. Not GitHub's list of deployments: one that went live and failed its check is not on it. Then name it: --live-commit <commit> (docs/runbook.md, "Deploy")`;
  }
  const at = read ?? o.git.full(o.named!);
  if (!at) return `${name}: --live-commit ${o.named} is not a commit of this clone`;
  return o.git.holds(o.sha, at) ? null : `${name} serves ${at.slice(0, 12)}, and ${o.sha.slice(0, 12)} does not hold it: ${FORWARD_ONLY}`;
}
/** wrangler, the copy pinned in worker/, started through node (node_modules/.bin/wrangler is a sh script Windows cannot start). */
export const WRANGLER = "worker/node_modules/wrangler/bin/wrangler.js";

/** The two commands by which a person reads the live commit at Cloudflare. */
const liveLookUp = (t: Target) => `node ${WRANGLER} deployments status -c ${t.config}, then node ${WRANGLER} versions view <version id> -c ${t.config}`;

/** The commit stamped into a Worker version (stampArgs), from `wrangler versions view <id> --json`; null when it names none. */
export function versionCommit(json: string): string | null {
  let v: unknown;
  try { v = JSON.parse(json); } catch { return null; }
  const bindings = (v as { resources?: { bindings?: unknown } } | null)?.resources?.bindings;
  if (!Array.isArray(bindings)) return null;
  const b = (bindings as ({ type?: unknown; name?: unknown; text?: unknown } | null)[]).find((x) => x?.type === "plain_text" && x.name === "GIT_SHA");
  return typeof b?.text === "string" && COMMIT.test(b.text) ? b.text : null;
}

/** Where liveCommit looks: the commit the live health names, and the one stamped into the version Cloudflare serves. */
export interface LiveCommitDeps { health(t: Target): Promise<string | null>; served(t: Target): string | null; git: CommitGit; tries: number }

/**
 * The commit that is live now, or null. The health first, a few tries: one lost answer is not a silent version. When it
 * names none that git knows, Cloudflare's own version: a broken version may be silent, and a deploy that failed its check
 * is live all the same.
 */
export async function liveCommit(t: Target, d: LiveCommitDeps): Promise<string | null> {
  let said: string | null = null;
  for (let i = 0; i < d.tries && !said; i++) said = await d.health(t).catch(() => null);
  return said && d.git.full(said) ? said : d.served(t) ?? said;
}

/** One line for each Worker this run put live that failed its check and stays: which commit is live now. GitHub never hears of it. */
export const stayedLive = (deployed: readonly Target[], failed: Readonly<Record<string, readonly string[]>>, sha: string): string[] =>
  deployed.filter((t) => t.forwardOnly && (failed[t.name] ?? []).length > 0).map((t) => `${t.name} is live at ${sha.slice(0, 12)} although its check failed; GitHub's list of deployments does not show it. The next deploy must hold this commit; if it asks what is live, that is --live-commit ${sha.slice(0, 12)}`);

/**
 * One command of the build or the deploy; `input` goes to its stdin (the relay token), never into its arguments; `stopped`:
 * what it means when this one fails, said with the error; `after`: said once it went well.
 */
export interface Step { cmd: string; args: string[]; input?: string; copy?: { from: string; to: string }; stopped?: string; after?: string }

/** Where a target's bundle lives in a bundle folder: the script and its modules, and the static assets. */
export const bundlePaths = (t: Target, dir: string) => ({ worker: join(dir, t.name, "worker"), assets: join(dir, t.name, "assets") });

/** The steps that build a target's bundle into dir/<target>/ without deploying anything (no credentials needed). */
export function buildSteps(t: Target, dir: string, node = process.execPath): Step[] {
  const out = bundlePaths(t, dir);
  const bundle: Step = { cmd: node, args: [WRANGLER, "deploy", "--dry-run", "--outdir", out.worker, "-c", t.config] };
  if (t.assets) return [{ cmd: "npm", args: ["run", "cloud:pdfjs"] }, bundle, { cmd: "copy", args: [], copy: { from: t.assets, to: out.assets } }];
  return t.name === GATEWAY.name ? [bundle] : [{ cmd: "npm", args: ["run", "relay:pages"] }, bundle];
}

/**
 * A target's pending D1 migrations, before its new code: that code must never meet the old tables (a missing table is made
 * on first use, a changed one is not: cloud/src/app.ts ensureSchema). Each file is applied whole or not at all, and the
 * version still live works after every one of them (test/deploy-migrations.test.ts), so a file that fails stops the run
 * with nothing of the target deployed. --force: never asks. Wrangler's own question, answered with no, ends as if all
 * went well, and the deploy would go on with the old tables. Before them, the database's bookmark is printed: the way back
 * when a migration goes wrong. No bookmark, no migration.
 */
const migrateSteps = (t: Target, node: string): Step[] => t.d1
  ? [{
    cmd: node, args: [WRANGLER, "d1", "time-travel", "info", t.d1, "-c", t.config],
    stopped: `nothing of ${t.name} was migrated or deployed: no bookmark of its database to go back to`,
    after: `Keep the bookmark above: the way back if a migration of ${t.d1} goes wrong. Not with the command wrangler names, which loses the keys to the files stored since, but with\n  npm run cloud:time-travel -- restore --database ${t.d1} --bookmark <the bookmark> --confirm ${t.d1} --keys-file <new file outside any repository>`,
  }, { cmd: node, args: [WRANGLER, "d1", "migrations", "apply", t.d1, "--remote", "--force", "-c", t.config], stopped: `nothing of ${t.name} was deployed: the version that is live stays, and works with the migrations that did go in. Repair the migration and run the deploy again (docs/runbook.md, "A migration that fails")` }]
  : [];

/**
 * The steps that deploy a target's prebuilt bundle from dir/<target>/ as it is: `wrangler deploy <entry> --no-bundle`
 * with the target's config (bindings, migrations, triggers) and the commit stamp, purser-try with its bundled assets;
 * kit11 then gets its RELAY_TOKEN secret on stdin.
 */
export function deploySteps(t: Target, dir: string, stamp: string[], relayToken?: string, node = process.execPath, served?: string): Step[] {
  const b = bundlePaths(t, dir);
  // `served`: the static files as deployed (stageServed): the bundle's assets and the code manifest beside them.
  const assets = served ?? (t.assets ? b.assets : undefined);
  const deploy: Step = { cmd: node, args: [WRANGLER, "deploy", join(b.worker, t.entry), "--no-bundle", ...(assets ? ["--assets", assets] : []), "-c", t.config, ...stamp] };
  if (t.name !== "kit11") return [...migrateSteps(t, node), deploy];
  if (!relayToken) throw new Error("kit11 needs its relay token (KIT11_RELAY_TOKEN, or CLOUDFLARE_API_TOKEN to derive it)");
  return [deploy, { cmd: node, args: [WRANGLER, "secret", "put", "RELAY_TOKEN", "-c", t.config], input: relayToken }];
}

/**
 * The Workers to roll back after the post-deploy check (P10-021): those this run deployed whose live check failed. None
 * with --no-rollback, and none when nothing was deployed (--check-only). Never one that only goes forward: forwardOnlyFailed
 * says why.
 */
export function rollbackTargets(o: { deployed: readonly Target[]; failed: Readonly<Record<string, readonly string[]>>; argv: readonly string[] }): Target[] {
  if (o.argv.includes("--no-rollback") || o.argv.includes("--check-only")) return [];
  return o.deployed.filter((t) => !t.forwardOnly && (o.failed[t.name] ?? []).length > 0);
}

/** One line for each Worker this run deployed that failed its check and is not put back: why, and what to do. */
export const forwardOnlyFailed = (o: { deployed: readonly Target[]; failed: Readonly<Record<string, readonly string[]>> }): string[] =>
  o.deployed.filter((t) => t.forwardOnly && (o.failed[t.name] ?? []).length > 0).map((t) => `not rolled back: ${t.name} stays as deployed: ${FORWARD_ONLY}`);

/** What served before the deploy: the version alone at 100%, and the commit the live health named; null where not known. */
export interface Served { version: string | null; sha: string | null }

/**
 * Back to `previous`, the version that served before this deploy, with the reason written into the rollback. By its id:
 * with none, wrangler takes the version before the last deployment, and kit11's deploy makes two (its secret put), so that
 * is the failed code again. An empty stdin, so wrangler asks nothing: a "no" ends as if all went well.
 */
export function rollbackSteps(t: Target, sha: string, previous: string, node = process.execPath): Step[] {
  if (t.forwardOnly) throw new Error(`not rolled back: ${t.name}: ${FORWARD_ONLY}`);
  return [{
    cmd: node, args: [WRANGLER, "rollback", previous, "-c", t.config, "-m", `post-deploy check failed for ${sha.slice(0, 12)}`, "-y"], input: "",
    stopped: `${t.name} was not rolled back: ${sha.slice(0, 12)}, which failed its check, may still be live`,
  }];
}

/** What is wrong after a rollback; empty when the version from before serves alone and the site answers as it did. */
export function rolledBackProblems(t: Target, before: { version: string; sha: string | null }, now: { serving: string | null; status: number; sha: string | null }): string[] {
  const out: string[] = [];
  if (now.serving !== before.version) out.push(`${now.serving ?? "no single version"} serves, not ${before.version}`);
  if (now.status !== 200 && !(t.name === "kit11" && now.status === 503)) out.push(`the live health answers ${now.status}, not 200`);
  if (before.sha !== null && now.sha !== before.sha) out.push(`the live health reports ${now.sha ?? "no commit"}, not ${before.sha}`);
  return out;
}

export interface RollBackDeps {
  run(steps: Step[]): void;
  serving(t: Target): string | null;
  health(t: Target): Promise<{ status: number; sha: string | null }>;
  tries: number;
  wait(): Promise<void>;
}

/** Puts a failed Worker back and looks again: "rolled back" is said only of what was seen. Runs nothing when the version from before is not known. */
export async function rollBack(t: Target, sha: string, before: Served | undefined, d: RollBackDeps): Promise<{ done: boolean; line: string }> {
  if (!before?.version) return { done: false, line: `nothing was rolled back: which version of ${t.name} served before this deploy is not known. By hand: wrangler deployments list -c ${t.config}, then wrangler rollback <version id> -c ${t.config}` };
  const was = { version: before.version, sha: before.sha };
  d.run(rollbackSteps(t, sha, was.version));
  let problems: string[] = [];
  for (let i = 0; i < d.tries; i++) {
    try { problems = rolledBackProblems(t, was, { serving: d.serving(t), ...(await d.health(t)) }); } catch (e) { problems = [`the live health was not reached (${(e as Error).message})`]; }
    if (!problems.length) return { done: true, line: `rolled back: ${t.name} to ${was.version}, seen live; the deploy of ${sha.slice(0, 12)} failed its check` };
    await d.wait();
  }
  return { done: false, line: `the rollback of ${t.name} to ${was.version} is not confirmed: ${problems.join("; ")}` };
}

/**
 * Gradual rollout (P10-021, --canary <percent>): the bundle is uploaded as a new Worker version without serving it
 * (wrangler versions upload), then served to <percent> of requests beside the version live now (wrangler versions
 * deploy new@P% old@(100-P)%). The health check then asks the new version itself (Cloudflare's version override header)
 * and the mix; only when both report the commit is the new version promoted to 100%; otherwise the old one is put back
 * at 100% and the deploy exits non-zero. kit11 is refused: its RELAY_TOKEN secret put would deploy a version at once. Since
 * 22 December purser-try and purser-cloud are too, while they only go forward: a rollout serves both versions at once, and
 * its way back is the old one. So no target goes out gradually now; the steps stay for when `forwardOnly` goes.
 * Built from Cloudflare's gradual deployments (wrangler versions upload / versions deploy, the
 * Cloudflare-Workers-Version-Overrides header); not yet run against the live account.
 */
export const CANARY_MAX = 50;
export function canaryPercent(argv: readonly string[]): number | null {
  const i = argv.findIndex((a) => a === "--canary" || a.startsWith("--canary="));
  if (i < 0) return null;
  const raw = argv[i]!.startsWith("--canary=") ? argv[i]!.slice("--canary=".length) : argv[i + 1];
  const n = Number(raw);
  if (!raw || !Number.isInteger(n) || n < 1 || n > CANARY_MAX) throw new Error(`--canary takes a whole percentage from 1 to ${CANARY_MAX}`);
  return n;
}

/** Why a target cannot go out gradually, or null. */
export function canaryRefusal(t: Target): string | null {
  if (t.name === "kit11") return "kit11 cannot go out gradually: putting its RELAY_TOKEN secret deploys a version at once; deploy it without --canary";
  return t.forwardOnly ? `${t.name} cannot go out gradually: the version live now would serve beside the new one, and ${FORWARD_ONLY.split(". Go forward")[0]}; deploy it without --canary` : null;
}

/** What a gradual rollout runs before anything is served: the migrations, then the upload of the new version. */
export const canaryUploadSteps = (t: Target, dir: string, stamp: string[], node = process.execPath, served?: string): Step[] =>
  [...migrateSteps(t, node), canaryUploadStep(t, dir, stamp, node, served)];

/** Uploads the prebuilt bundle as a new version that serves nothing yet. */
export function canaryUploadStep(t: Target, dir: string, stamp: string[], node = process.execPath, served?: string): Step {
  const b = bundlePaths(t, dir);
  const assets = served ?? (t.assets ? b.assets : undefined);
  return { cmd: node, args: [WRANGLER, "versions", "upload", join(b.worker, t.entry), "--no-bundle", ...(assets ? ["--assets", assets] : []), "-c", t.config, ...stamp] };
}

const UUID = /\b([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/i;

/** The new version's id from `wrangler versions upload` output ("Worker Version ID: <uuid>"), or null. */
export function uploadedVersionId(out: string): string | null {
  const m = /Version ID:\s*([0-9a-f-]{36})/i.exec(out);
  return m && UUID.test(m[1]!) ? m[1]!.toLowerCase() : null;
}

/**
 * The version serving 100% now, from `wrangler deployments status --json` ({ versions: [{ version_id, percentage }] }),
 * or null when there is not exactly one at 100% (a rollout already under way is not stacked on).
 */
export function currentVersionId(json: string): string | null {
  let v: unknown;
  try { v = JSON.parse(json); } catch { return null; }
  const list = (v as { versions?: unknown })?.versions;
  if (!Array.isArray(list) || list.length !== 1) return null;
  const only = list[0] as { version_id?: unknown; versionId?: unknown; percentage?: unknown };
  const id = typeof only.version_id === "string" ? only.version_id : typeof only.versionId === "string" ? only.versionId : null;
  return id && UUID.test(id) && Number(only.percentage) === 100 ? id.toLowerCase() : null;
}

/** Serves `next` to `percent`% of requests and `current` to the rest; 100 serves `next` alone (the promotion). */
export function splitStep(t: Target, next: string, current: string, percent: number, sha: string, node = process.execPath): Step {
  const parts = percent >= 100 ? [`${next}@100%`] : [`${next}@${percent}%`, `${current}@${100 - percent}%`];
  return { cmd: node, args: [WRANGLER, "versions", "deploy", ...parts, "-y", "-c", t.config, "-m", `${percent >= 100 ? "promote" : `canary ${percent}%`} ${sha.slice(0, 12)}`] };
}

/** Back to the version that was live, alone at 100%, with the reason. */
export function canaryAbortStep(t: Target, current: string, sha: string, node = process.execPath): Step {
  return { cmd: node, args: [WRANGLER, "versions", "deploy", `${current}@100%`, "-y", "-c", t.config, "-m", `canary failed its check for ${sha.slice(0, 12)}`] };
}

/** The header that sends one request to a given version of a Worker during a gradual rollout. */
export const versionOverride = (t: Target, versionId: string): Record<string, string> => ({ "Cloudflare-Workers-Version-Overrides": `${t.name}="${versionId}"` });

/** Promote only when the new version itself and the mix both passed; anything else puts the old version back. */
export function canaryDecision(o: { newVersion: readonly string[]; mixed: readonly string[] }): "promote" | "abort" {
  return o.newVersion.length === 0 && o.mixed.length === 0 ? "promote" : "abort";
}

/**
 * --check-first (P10-021, 25 Dec 2026): the new version is checked where it will run before anybody gets it. The bundle is
 * uploaded as a version, put beside the live one at 0% (Cloudflare's own way to test a version before it takes traffic),
 * asked for its health through the version override header, and only when it reports the commit is it served alone at
 * 100%. If not, the live version is put back alone: it answered every request all the while, so nothing is rolled back,
 * and it holds for the targets that only go forward too. Then the config's crons, addresses and queues, which a version
 * does not carry. An override that Cloudflare ignores answers with the old version, whose commit is another: a fail, never a
 * pass. kit11 keeps the relay token it has: putting that secret deploys a version at once; a new token goes with a
 * deploy without this flag. A new Durable Object class cannot go this way (wrangler refuses the upload). In the workflow
 * it is the box "check_first" (PURSER_DEPLOY_CHECK_FIRST). Not yet run against the live account.
 */
export const checkFirstAsked = (argv: readonly string[], env: Record<string, string | undefined> = process.env): boolean => argv.includes("--check-first") || env.PURSER_DEPLOY_CHECK_FIRST === "true";

/** The config's triggers (crons, custom domains, queue readers), which `wrangler versions deploy` leaves as they were. */
export const triggersStep = (t: Target, node = process.execPath): Step => ({
  cmd: node, args: [WRANGLER, "triggers", "deploy", "-c", t.config],
  stopped: `${t.name} serves the new version, but its crons, addresses and queue readers may still be the old ones: run wrangler triggers deploy -c ${t.config}`,
});

export interface CheckFirstDeps { run(steps: Step[]): void; read(step: Step): string; check(t: Target, sha: string, headers: Record<string, string>): Promise<string[]> }

/** Runs a deploy the way checkFirstAsked describes; `ok` false: the version from before serves, as it did the whole time. */
export async function checkFirst(t: Target, o: { dir: string; stamp: string[]; sha: string; served?: string }, d: CheckFirstDeps): Promise<{ ok: boolean; lines: string[] }> {
  const live = currentVersionId(d.read({ cmd: process.execPath, args: [WRANGLER, "deployments", "status", "--json", "-c", t.config] }));
  if (!live) return { ok: false, lines: [`${t.name} is not served by exactly one version at 100%: finish or undo that first (wrangler versions deploy <version>@100% -c ${t.config}). Nothing was uploaded`] };
  const steps = canaryUploadSteps(t, o.dir, o.stamp, process.execPath, o.served);
  d.run(steps.slice(0, -1));
  const next = uploadedVersionId(d.read(steps.at(-1)!));
  if (!next) return { ok: false, lines: [`wrangler named no version id for ${t.name}: nothing new was served`] };
  let problems: string[];
  try {
    d.run([splitStep(t, next, live, 0, o.sha)]);
    problems = await d.check(t, o.sha, versionOverride(t, next));
  } catch (e) { problems = [`${t.name}: the check stopped: ${(e as Error).message}`]; }
  if (problems.length) {
    d.run([canaryAbortStep(t, live, o.sha)]);
    return { ok: false, lines: [...problems, `${t.name}: ${short(o.sha)} was never served to anybody; ${live} serves alone, as it did all along`] };
  }
  d.run([splitStep(t, next, live, 100, o.sha), triggersStep(t)]);
  return { ok: true, lines: [`${t.name}: ${next} was checked at 0% and now serves alone`] };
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

/** Where a target's published code record goes in a manifests folder. */
export const recordPath = (t: Target, dir: string) => join(dir, `${t.name}.json`);

/**
 * The static files a target is deployed with: purser-try's assets and, for both, the code manifest at
 * /.well-known/purser-code-manifest.json (kit11 has no assets of its own: its folder holds the manifest and a _headers
 * for it, served at the edge before the Worker). Written to <dir>/<target>/served; the bundle itself is not touched.
 */
export function stageServed(t: Target, dir: string, record: CodeLogRecord): string {
  const served = join(dir, t.name, "served");
  rmSync(served, { recursive: true, force: true });
  if (t.assets) cpSync(bundlePaths(t, dir).assets, served, { recursive: true });
  const file = join(served, ...CODE_MANIFEST_PATH.split("/").filter(Boolean));
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, `${JSON.stringify(record)}\n`);
  if (!t.assets) writeFileSync(join(served, "_headers"), `${CODE_MANIFEST_PATH}\n  Content-Type: application/json; charset=utf-8\n  Cache-Control: no-cache\n  X-Content-Type-Options: nosniff\n  Access-Control-Allow-Origin: *\n  Strict-Transport-Security: max-age=31536000; includeSubDomains\n`);
  return served;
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

const onlyAt = (argv: readonly string[]) => argv.findIndex((a) => a === "--only" || a.startsWith("--only="));
/** Whether this run puts anything live: not when it only builds or only checks. */
const deploys = (argv: readonly string[]) => !argv.some((a) => a === "--check-only" || a === "--build-only" || a.startsWith("--build-only="));

/**
 * The targets an argument list asks for: the one named by --only; else all to build or to check, and to deploy those that
 * need no name of their own (purser-cloud does: its migrations go into the product's database, with steps of its own).
 */
export function selectTargets(argv: string[]): Target[] {
  return onlyAt(argv) < 0 && deploys(argv) ? TARGETS.filter((t) => !t.named) : manifestTargets(argv);
}

/**
 * The targets whose code manifest is made, signed or checked (scripts/code-transparency.ts): the one named by --only, else
 * every one. Signing puts nothing live, so none needs a name of its own: a target left out here is refused at its deploy.
 */
export function manifestTargets(argv: string[]): Target[] {
  const i = onlyAt(argv);
  if (i < 0) return TARGETS;
  const name = argv[i]!.startsWith("--only=") ? argv[i]!.slice("--only=".length) : argv[i + 1];
  const t = TARGETS.find((x) => x.name === name);
  if (!t) throw new Error(`--only takes ${TARGETS.map((x) => x.name).join(", ")}`);
  return [t];
}

/** The line that says what a deploy without --only leaves out, or null. */
export const leftOut = (argv: string[]): string | null => (onlyAt(argv) >= 0 || !deploys(argv) ? null
  : TARGETS.filter((t) => t.named).map((t) => `${t.name} is left out: it is deployed only by name (npm run deploy -- --only ${t.name}), after the steps in docs/security/owner-actions.md`).join("\n") || null);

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

/**
 * What is wrong with a live health answer for this commit; empty when it is right. An answer other than 200 is wrong even
 * with the right commit in it (22 Dec 2026), except for kit11: its /health answers 503 on purpose while an alarm stands,
 * and a deploy must be able to go on then.
 */
export function liveProblems(r: { status: number; headers: Headers; body: unknown }, sha: string, name: Target["name"]): string[] {
  const out: string[] = [];
  if (r.status !== 200 && !(name === "kit11" && r.status === 503)) out.push(`the live health answers ${r.status}, not 200`);
  const got = (r.body as { build?: { sha?: unknown } } | null)?.build?.sha;
  if (typeof got !== "string" || !got) out.push("the live health reports no commit (build.sha)");
  else if (got !== short(sha)) out.push(`the live health reports ${got}, not ${short(sha)}`);
  // Purser Cloud is deployed with its e-mail binding (ALERT_EMAIL): a version that says it cannot mail lacks it, and nobody would be told of anything.
  if (name === "purser-cloud" && (r.body as { mail?: { ok?: unknown } } | null)?.mail?.ok === false) out.push("the live health says no e-mail can be sent: the send_email binding ALERT_EMAIL or the var ALERT_EMAIL_SENDER is missing");
  // 27 Dec 2026: a signer setting that cannot work stopped every signature, and the first to see it was a person at the button.
  if (name === "purser-cloud" && (r.body as { integrity?: { ok?: unknown } } | null)?.integrity?.ok === false) out.push("the live health says integrity.ok false: a key the engine signs its records with is missing or cannot be used, so payments may be refused; the Worker's log line integrity_keys_unset names the setting");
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

async function checkLive(t: Target, sha: string, headers: Record<string, string> = {}): Promise<string[]> {
  const url = `${await originOf(t)}${t.health}`;
  let problems: string[] = ["not reached"];
  // Up to two minutes (14 Dec 2026: a minute was not always enough for a fresh deploy to answer everywhere).
  for (let i = 0; i < 24; i++) {
    try {
      const res = await fetch(url, { headers: { "cache-control": "no-cache", ...headers } });
      problems = liveProblems({ status: res.status, headers: res.headers, body: await res.json().catch(() => null) }, sha, t.name);
    } catch (e) { problems = [`${url}: ${e instanceof Error ? e.message : String(e)}`]; }
    if (!problems.length) return [];
    await new Promise((r) => setTimeout(r, 5000));
  }
  return problems.map((p) => `${t.name}: ${p}`);
}

/** The commit a live health names, and its status. */
async function healthNow(t: Target): Promise<{ status: number; sha: string | null }> {
  const res = await fetch(`${await originOf(t)}${t.health}`, { headers: { "cache-control": "no-cache" }, signal: AbortSignal.timeout(20_000) });
  const sha = ((await res.json().catch(() => null)) as { build?: { sha?: unknown } } | null)?.build?.sha;
  return { status: res.status, sha: typeof sha === "string" && sha ? sha : null };
}

/** What wrangler prints for a question that changes nothing, or null when it cannot say. */
function askWrangler(args: string[]): string | null {
  const r = spawnSync(process.execPath, [WRANGLER, ...args], { stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, WRANGLER_SEND_METRICS: "false" }, encoding: "utf8" });
  return r.status === 0 ? r.stdout : null;
}

/** The version alone at 100% now, or null: also when wrangler cannot say (a first deploy, a token that may not read it). */
const servingVersion = (t: Target): string | null => currentVersionId(askWrangler(["deployments", "status", "--json", "-c", t.config]) ?? "");

/** The commit of the version alone at 100% now, or null. */
function servingCommit(t: Target): string | null {
  const id = servingVersion(t);
  return id ? versionCommit(askWrangler(["versions", "view", id, "--json", "-c", t.config]) ?? "") : null;
}

/** One wrangler step whose output is read (a version id): stdout captured, stderr shown; exits on failure. */
function runCaptured(st: Step, env: Record<string, string | undefined> = { ...process.env, WRANGLER_SEND_METRICS: "false" }): string {
  const r = spawnSync(st.cmd, st.args, { stdio: ["ignore", "pipe", "inherit"], env, encoding: "utf8" });
  if (r.status !== 0) {
    console.error(`deploy stopped: wrangler ${st.args.slice(1, 3).join(" ")} failed (exit ${r.status})`);
    process.exit(1);
  }
  return r.stdout;
}

/** The gradual rollout of one target (see canaryPercent): true when promoted, false when the old version was put back. */
async function canaryDeploy(t: Target, dir: string, stamp: string[], sha: string, percent: number, served?: string): Promise<boolean> {
  const current = currentVersionId(runCaptured({ cmd: process.execPath, args: [WRANGLER, "deployments", "status", "--json", "-c", t.config] }));
  if (!current) { console.error(`deploy refused: ${t.name} is not served by exactly one version at 100%; finish or undo that rollout first`); process.exit(2); }
  const steps = canaryUploadSteps(t, dir, stamp, process.execPath, served);
  runSteps(steps.slice(0, -1));
  const next = uploadedVersionId(runCaptured(steps.at(-1)!));
  if (!next) { console.error(`deploy stopped: wrangler versions upload named no version id for ${t.name}`); process.exit(1); }
  runSteps([splitStep(t, next, current, percent, sha)]);
  console.log(`canary: ${t.name} ${next} serves ${percent}% beside ${current}`);
  // From here the new version serves real traffic: anything that throws puts the old version back before it ends.
  try {
    return await canaryCheckAndDecide(t, sha, current, next);
  } catch (e) {
    runSteps([canaryAbortStep(t, current, sha)]);
    console.error(`canary aborted: ${t.name} is back on ${current} alone; the check stopped: ${(e as Error).message}`);
    throw e;
  }
}

async function canaryCheckAndDecide(t: Target, sha: string, current: string, next: string): Promise<boolean> {
  const newVersion = await checkLive(t, sha, versionOverride(t, next));
  // The mix as people get it: either version may answer (so not the commit), but every answer must be a 200.
  const mixed: string[] = [];
  const url = `${await originOf(t)}${t.health}`;
  for (let i = 0; i < 10; i++) {
    try {
      const res = await fetch(url, { headers: { "cache-control": "no-cache" } });
      if (!res.ok) mixed.push(`${t.name}: during the canary ${url} answered ${res.status}`);
    } catch (e) { mixed.push(`${t.name}: during the canary ${url}: ${(e as Error).message}`); }
  }
  for (const p of [...newVersion, ...mixed]) console.error(`canary check: ${p}`);
  const decision = canaryDecision({ newVersion, mixed });
  if (decision === "abort") {
    runSteps([canaryAbortStep(t, current, sha)]);
    console.error(`canary aborted: ${t.name} is back on ${current} alone; ${short(sha)} failed its check`);
    return false;
  }
  runSteps([splitStep(t, next, current, 100, sha)]);
  console.log(`canary: ${t.name} ${next} promoted to 100%`);
  return true;
}

/** Runs the steps in order and ends the process at the first that fails: nothing after it runs. */
export function runSteps(steps: Step[], env: Record<string, string | undefined> = { ...process.env, WRANGLER_SEND_METRICS: "false" }): void {
  for (const st of steps) {
    if (st.copy) {
      rmSync(st.copy.to, { recursive: true, force: true });
      cpSync(st.copy.from, st.copy.to, { recursive: true });
      continue;
    }
    const viaNode = st.cmd === process.execPath;
    const r = spawnSync(st.cmd, st.args, {
      stdio: [st.input === undefined ? "inherit" : "pipe", "inherit", "inherit"], input: st.input,
      shell: st.cmd === "npm" && process.platform === "win32", env,
    });
    if (r.status !== 0) {
      console.error(`deploy stopped: ${viaNode ? "wrangler" : st.cmd} ${st.args.slice(viaNode ? 1 : 0, viaNode ? 3 : 2).join(" ")} failed (exit ${r.status})`);
      if (st.stopped) console.error(st.stopped);
      process.exit(1);
    }
    if (st.after) console.log(st.after);
  }
}

/** SOURCE_DATE_EPOCH: the commit's time (its committer date), in seconds. */
const commitTime = (sha: string) => Number(git(["log", "-1", "--format=%ct", sha]).stdout.trim());

const gitVerify = (sha: string): { verified: boolean; how: string } =>
  git(["verify-commit", sha]).status === 0 ? { verified: true, how: "git verify-commit" } : { verified: false, how: "git verify-commit: no signature, or one by a key this machine does not trust" };

/** Whether the commit is signed and the signature verified: GitHub's verification (a public repository), else git's own. */
async function commitSignature(sha: string): Promise<{ verified: boolean; how: string }> {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  try {
    const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/commits/${sha}`, { headers: { accept: "application/vnd.github+json", "user-agent": "purser-deploy", ...(token ? { authorization: `Bearer ${token}` } : {}) }, signal: AbortSignal.timeout(20_000) });
    if (res.ok) {
      const g = githubSignature(await res.json());
      if (g.verified) return g;
      const local = gitVerify(sha);
      return local.verified ? local : g;
    }
  } catch { /* GitHub not reached: git's own check */ }
  return gitVerify(sha);
}

/**
 * Builds the targets twice, with the pinned environment (src/codeTransparency/build.ts buildEnv), the first into dir
 * and the second into a temporary folder; removes wrangler's undeterministic side files from both; compares them file by
 * file; writes <dir>/build-report.json. The second build is then deleted.
 */
function doubleBuild(chosen: Target[], dir: string, sha: string): BuildReport {
  const epoch = commitTime(sha);
  const env = buildEnv(process.env, epoch);
  const second = mkdtempSync(join(tmpdir(), "purser-bundle-2-"));
  try {
    runSteps(chosen.flatMap((t) => buildSteps(t, dir)), env);
    runSteps(chosen.flatMap((t) => buildSteps(t, second)), env);
    const report: BuildReport = {
      schema: "purser.build-report/v1", commit: sha, source_date_epoch: epoch, builds: 2, inputs: buildInputs(process.env), toolchain: toolchain(process.cwd()),
      targets: chosen.map((t) => {
        const removed = normaliseBundle(bundlePaths(t, dir).worker);
        normaliseBundle(bundlePaths(t, second).worker);
        return { target: t.name, removed, differences: compareBuilds(bundleFiles(dir, t.name), bundleFiles(second, t.name)) };
      }),
    };
    writeFileSync(join(dir, BUILD_REPORT), `${JSON.stringify(report, null, 2)}\n`);
    return report;
  } finally { rmSync(second, { recursive: true, force: true }); }
}

/**
 * A refused manifest or a served-code mismatch, for Sentinel Guard (src/guard/records.ts): kind, code and target only, to
 * PURSER_GUARD_EVENTS (default data/guard/events.jsonl, outside git). A record that cannot be written is said, never fatal.
 */
function recordForGuard(events: { kind: string; code: string; target: string }[]): void {
  for (const e of events) {
    try { appendGuardRecord(e, new Date()); } catch (x) { console.error(`guard record not written: ${(x as Error).message}`); }
  }
}

/** The live code check, a few times while the edge catches up; the problems that remain. */
async function checkLiveCode(record: CodeLogRecord, trust: CodeTrust): Promise<string[]> {
  const { liveCodeCheck } = await import("../src/codeTransparency/live.js");
  let last: { problems: string[]; lines: string[] } = { problems: ["not checked"], lines: [] };
  for (let i = 0; i < 6; i++) {
    last = await liveCodeCheck(record, trust);
    if (!last.problems.length) break;
    await new Promise((r) => setTimeout(r, 5000));
  }
  for (const l of last.lines) console.log(`${record.signed.manifest.target}: ${l}`);
  return last.problems.map((p) => `${record.signed.manifest.target}: ${p}`);
}

/** npm run deploy -- --only purser-gateway: the same tree, toolchain, double build and signed commit as every target. */
async function gatewayMain(argv: string[]): Promise<void> {
  const stop = (why: string): never => { console.error(`deploy refused: ${why}`); process.exit(2); };
  const odd = argv.find((a) => a.startsWith("--") && a !== "--only" && !a.startsWith("--only="));
  if (odd) stop(`${GATEWAY.name} is deployed without ${odd}`);
  const sha = git(["rev-parse", "HEAD"]).stdout.trim(), root = process.cwd();
  git(["fetch", "--quiet", "origin", "main"]);
  const no = deployRefusal({ dirty: git(["status", "--porcelain"]).stdout.split("\n").filter(Boolean), sha, onOriginMain: git(["merge-base", "--is-ancestor", sha, "origin/main"]).status === 0 }) ?? toolchainRefusal(root, toolchain(root));
  if (no) stop(no);
  const dir = mkdtempSync(join(tmpdir(), "purser-gateway-"));
  try {
    const report = doubleBuild([GATEWAY], dir, sha), diffs = report.targets.flatMap((t) => t.differences), signed = await commitSignature(sha);
    if (diffs.length) stop(`the two builds differ: ${diffs.join("; ")}`);
    if (!signed.verified) stop(`commit ${short(sha)} is not signed (${signed.how})`);
    const missing = bundleProblems([GATEWAY], dir);
    if (missing.length) stop(missing.join("; "));
    const r = await deployGateway({ dir, stamp: stampArgs(sha, new Date()), sha }, { run: runSteps, serving: () => servingVersion(GATEWAY), commit: () => servingCommit(GATEWAY), tries: 12, wait: () => new Promise((ok) => setTimeout(ok, 5000)) });
    for (const l of r.lines) (r.ok ? console.log : console.error)(l);
    const have = secretNames(askWrangler(["secret", "list", "--format", "json", "-c", GATEWAY.config]));
    const left = GATEWAY_SECRETS.filter((s) => !have?.includes(s));
    if (left.length) console.log(`still to be set by you before anything binds to it: ${left.map((s) => `node ${WRANGLER} secret put ${s} -c ${GATEWAY.config}`).join("; ")}`);
    if (!r.ok) process.exitCode = 1;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

if (process.argv[1]?.endsWith("deploy.ts") && gatewayAsked(process.argv.slice(2))) await gatewayMain(process.argv.slice(2));
else if (process.argv[1]?.endsWith("deploy.ts")) {
  const argv = process.argv.slice(2);
  const checkOnly = argv.includes("--check-only");
  let targets: Target[], buildOnly: string | undefined, prebuilt: string | undefined, manifestsDir: string | undefined;
  try {
    targets = selectTargets(argv);
    buildOnly = flagValue(argv, "--build-only");
    prebuilt = flagValue(argv, "--prebuilt");
    manifestsDir = flagValue(argv, "--manifests");
    if (buildOnly && prebuilt) throw new Error("--build-only and --prebuilt do not go together");
  } catch (e) { console.error(`deploy refused: ${(e as Error).message}`); process.exit(2); }
  const chosen = TARGETS.filter((t) => targets.some((x) => x.name === t.name));
  const without = leftOut(argv);
  if (without) console.log(without);
  let canary: number | null = null, named: string | undefined;
  try {
    named = liveCommitFlag(argv);
    canary = canaryPercent(argv);
    const no = canary === null ? [] : chosen.map(canaryRefusal).filter((x): x is string => !!x);
    if (no.length) throw new Error(no.join("; "));
    if (canary !== null && checkFirstAsked(argv)) throw new Error("--canary and --check-first do not go together");
  } catch (e) { console.error(`deploy refused: ${(e as Error).message}`); process.exit(2); }
  const sha = git(["rev-parse", "HEAD"]).stdout.trim();
  const root = process.cwd();
  const { committedTrust, CODE_PUB_FILE } = await import("../src/codeTransparency/sign.js");
  // Staged until the code transparency key's public file is committed; enforced, with no way round it, from then on.
  const mode = codeTransparencyMode(existsSync(join(root, CODE_PUB_FILE)));
  const loud = () => { console.error(`\n${"!".repeat(100)}\n${STAGED_WARNING}\n${"!".repeat(100)}\n`); };
  if (mode === "staged") loud();
  let records: CodeLogRecord[] = [];
  // P10-020: each target's built worker files, kept for the check of the script Cloudflare serves (below).
  const built = new Map<string, { path: string; sha384: string }[]>();
  // What a Worker that may go back is put back to, read before anything of it is deployed.
  const before = new Map<string, Served>();
  if (!checkOnly) {
    git(["fetch", "--quiet", "origin", "main"]);
    const treeRefusal = deployRefusal({
      dirty: git(["status", "--porcelain"]).stdout.split("\n").filter(Boolean),
      sha,
      onOriginMain: git(["merge-base", "--is-ancestor", sha, "origin/main"]).status === 0,
    });
    if (treeRefusal) { console.error(`deploy refused: ${treeRefusal}`); process.exit(2); }
    // Never an older version of a target that only goes forward: asked now, and again right before anything of it goes live,
    // since the build takes minutes and somebody else may deploy meanwhile.
    const stopIfOlder = async () => {
      if (buildOnly) return;
      for (const t of chosen) {
        const config = readFileSync(t.config, "utf8");
        const no = bindsGateway(config) ? gatewayNotReady(t, { config, serving: servingVersion(GATEWAY), secrets: secretNames(askWrangler(["secret", "list", "--format", "json", "-c", GATEWAY.config])) }) : null;
        if (no) { console.error(`deploy refused: ${no}`); process.exit(2); }
      }
      for (const t of chosen.filter((x) => x.forwardOnly)) {
        const live = await liveCommit(t, { health: async (x) => (await healthNow(x)).sha, served: servingCommit, git: commitIn(), tries: 3 });
        const older = olderThanLive({ target: t, sha, live, named, git: commitIn() });
        if (older) { console.error(`deploy refused: ${older}`); process.exit(2); }
      }
    };
    await stopIfOlder();
    // Build twice and compare (unless the bundles were built, attested and verified before), then deploy exactly that.
    const dir = resolve(prebuilt ?? buildOnly ?? mkdtempSync(join(tmpdir(), "purser-bundle-")));
    let report: BuildReport;
    if (!prebuilt) {
      const tc = toolchainRefusal(root, toolchain(root));
      if (tc) { console.error(`deploy refused: ${tc}`); process.exit(2); }
      report = doubleBuild(chosen, dir, sha);
      const diffs = report.targets.flatMap((t) => t.differences.map((d) => `${t.target}: ${d}`));
      for (const d of diffs) console.error(`not reproducible: ${d}`);
      console.log(`built twice: ${chosen.map((t) => t.name).join(" and ")} in ${dir}, ${diffs.length ? `${diffs.length} difference(s)` : "identical, file for file"} (${BUILD_REPORT})`);
      if (buildOnly) process.exit(diffs.length ? 1 : 0);
    } else {
      try { report = readBuildReport(dir); } catch (e) { console.error(`deploy refused: ${(e as Error).message}`); process.exit(2); }
    }
    const missing = bundleProblems(chosen, dir);
    if (missing.length) { for (const m of missing) console.error(`deploy refused: ${m}`); process.exit(2); }
    // The code manifests: published by CI's code-manifest job (--manifests), or signed and published here. Staged: none.
    let trust: CodeTrust | null = null;
    if (mode === "enforced") try {
      trust = committedTrust(root);
      if (manifestsDir) records = chosen.filter((t) => existsSync(recordPath(t, manifestsDir!))).map((t) => JSON.parse(readFileSync(recordPath(t, manifestsDir!), "utf8")) as CodeLogRecord);
      else {
        const { publishManifests } = await import("../src/codeTransparency/publish.js");
        const { httpRekor } = await import("../src/transparency/rekor.js");
        records = await publishManifests(root, dir, chosen, { client: httpRekor() });
        mkdirSync(join(dir, "manifests"), { recursive: true });
        for (const [i, t] of chosen.entries()) {
          writeFileSync(recordPath(t, join(dir, "manifests")), `${JSON.stringify(records[i], null, 2)}\n`);
          console.log(`published: ${t.name}'s code manifest, Rekor log index ${records[i]!.entry.logIndex}`);
        }
      }
    } catch (e) { console.error(`deploy refused: ${(e as Error).message}`); process.exit(2); }
    // The gate: every refusal at once, before anything is uploaded.
    const { verifyRecord } = await import("../src/codeTransparency/verify.js");
    const facts: GateFacts = {
      treeRefusal, signature: await commitSignature(sha), toolchainRefusal: toolchainRefusal(root, report.toolchain),
      build: { builds: report.builds, differences: report.targets.filter((x) => chosen.some((t) => t.name === x.target)).flatMap((x) => x.differences) },
      manifests: !trust ? [] : await Promise.all(chosen.map(async (t) => {
        const record = records.find((r) => r.signed?.manifest?.target === t.name);
        if (!record) return { target: t.name, verdict: null, bundleProblems: [] };
        const verdict = await verifyRecord({ record, trust: trust! });
        const m = record.signed.manifest;
        const bundle = verdict.ok ? [...bundleAgainstManifest(m, t.name, bundleFiles(dir, t.name), sha), ...(m.origin === t.url ? [] : [`the manifest is for ${m.origin}, not ${t.url}`])] : [];
        return { target: t.name, verdict, bundleProblems: bundle };
      })),
    };
    if (report.commit !== sha) facts.build = { builds: report.builds, differences: [`the bundle was built from ${short(report.commit)}, not ${short(sha)}`] };
    const refusals = codeGateRefusals(facts, mode);
    recordForGuard(transparencyGuardEvents(facts, [], mode));
    if (refusals.length) { for (const r of refusals) console.error(`deploy refused: ${r}`); process.exit(2); }
    if (mode === "staged") { loud(); console.log(`gate (staged): ${short(sha)} signed (${facts.signature.how}), built twice identically; NO code manifest signed or published`); }
    else console.log(`gate: ${short(sha)} signed (${facts.signature.how}), built twice identically, manifests signed and in the log`);
    const { relayToken } = await import("../src/relay/config.js");
    const stamp = stampArgs(sha, new Date());
    await stopIfOlder();
    if (checkFirstAsked(argv)) {
      try {
        for (const t of chosen) {
          if (!t.forwardOnly && !argv.includes("--no-rollback")) before.set(t.name, { version: servingVersion(t), sha: (await healthNow(t).catch(() => null))?.sha ?? null });
          const r = await checkFirst(t, { dir, stamp, sha, ...(mode === "enforced" ? { served: stageServed(t, dir, records.find((x) => x.signed.manifest.target === t.name)!) } : {}) }, { run: runSteps, read: runCaptured, check: checkLive });
          for (const l of r.lines) (r.ok ? console.log : console.error)(`check first: ${l}`);
          if (!r.ok) process.exit(1);
        }
      } catch (e) { console.error(`deploy refused: ${(e as Error).message}`); process.exit(2); }
    } else if (canary !== null) {
      // As the plain deploy below: a step that throws (staging the served files, wrangler) refuses, said, exit 2.
      let ok = true;
      try {
        for (const t of chosen) {
          ok = await canaryDeploy(t, dir, stamp, sha, canary, mode === "enforced" ? stageServed(t, dir, records.find((r) => r.signed.manifest.target === t.name)!) : undefined);
          if (!ok) break;
        }
      } catch (e) { console.error(`deploy refused: ${(e as Error).message}`); process.exit(2); }
      if (!ok) process.exit(1);
    } else try {
      if (!argv.includes("--no-rollback")) for (const t of chosen.filter((x) => !x.forwardOnly)) {
        const was: Served = { version: servingVersion(t), sha: (await healthNow(t).catch(() => null))?.sha ?? null };
        before.set(t.name, was);
        console.log(was.version ? `${t.name}: ${was.version} (${was.sha ?? "no commit read"}) serves now; it goes back there if the check fails` : `${t.name}: which version serves now is not known, so it is not put back if the check fails`);
      }
      runSteps(chosen.flatMap((t) => deploySteps(t, dir, stamp, t.name === "kit11" ? relayToken() ?? undefined : undefined, process.execPath, mode === "enforced" ? stageServed(t, dir, records.find((r) => r.signed.manifest.target === t.name)!) : undefined)));
    } catch (e) { console.error(`deploy refused: ${(e as Error).message}`); process.exit(2); }
    for (const t of chosen) built.set(t.name, bundleFiles(dir, t.name));
    if (!prebuilt) rmSync(dir, { recursive: true, force: true });
  }
  const perTarget = await Promise.all(targets.map(async (t) => [t.name, await checkLive(t, sha)] as const));
  const problems = perTarget.flatMap(([, p]) => p);
  for (const p of problems) console.error(`post-deploy check: ${p}`);
  if (problems.length) {
    // Each Worker this run deployed that does not serve the new commit goes back to the version from before (P10-021), but
    // for those that only go forward.
    const o = { deployed: checkOnly ? [] : chosen, failed: Object.fromEntries(perTarget), argv };
    for (const line of [...forwardOnlyFailed(o), ...stayedLive(o.deployed, o.failed, sha)]) console.error(line);
    for (const t of rollbackTargets(o)) {
      console.error(`rolling back: ${t.name} (docs/runbook.md, deploy step 3)`);
      console.error((await rollBack(t, sha, before.get(t.name), { run: runSteps, serving: servingVersion, health: healthNow, tries: 24, wait: () => new Promise((ok) => setTimeout(ok, 5000)) })).line);
    }
    process.exit(1);
  }
  console.log(`live: ${targets.map((t) => t.name).join(" and ")} at ${short(sha)}, baseline headers served`);
  // P10-020: the script Cloudflare serves is the bundle built and attested (with a read-only token; said when absent).
  if (built.size) {
    const token = process.env.CLOUDFLARE_API_TOKEN, account = process.env.CLOUDFLARE_ACCOUNT_ID;
    if (!token || !account) console.log("live script not compared with the bundle: CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are not both set");
    else {
      const { deployedScriptDrift } = await import("../src/ops/cloudDrift.js");
      const drift: string[] = [];
      for (const t of chosen) {
        try { drift.push(...(await deployedScriptDrift({ token, account, name: t.name, entry: t.entry, bundle: built.get(t.name) ?? [] }))); } catch (e) { drift.push(`${t.name}: ${(e as Error).message}`); }
      }
      for (const d of drift) console.error(`post-deploy script check: ${d}`);
      if (drift.length) process.exit(1);
      console.log(`live script: ${chosen.map((t) => t.name).join(" and ")} serve exactly the modules built and attested`);
    }
  }
  // The live code against its manifest: the one just published, or (--check-only) the one the site serves, checked first.
  const codeProblems: string[] = [];
  let trust: CodeTrust | null = null;
  if (mode === "staged") codeProblems.push(`no code check: ${CODE_PUB_FILE} is not committed yet, so no manifest can be published or checked`);
  else try { trust = committedTrust(root); } catch (e) { codeProblems.push(`no code check: ${(e as Error).message}`); }
  if (trust) {
    const { verifyRecord } = await import("../src/codeTransparency/verify.js");
    for (const t of chosen) {
      let record = records.find((r) => r.signed.manifest.target === t.name);
      if (!record) {
        try {
          const res = await fetch(`${t.url}${CODE_MANIFEST_PATH}`, { headers: { "cache-control": "no-cache" } });
          const served = res.ok ? ((await res.json()) as CodeLogRecord) : null;
          const v = served ? await verifyRecord({ record: served, trust }) : null;
          if (!served || !v) codeProblems.push(`${t.name}: ${CODE_MANIFEST_PATH} answered ${res.status}: no code manifest is served`);
          else if (!v.ok) codeProblems.push(`${t.name}: the served code manifest is refused (${v.reason}: ${v.details.join("; ")})`);
          else if (v.commit !== sha) codeProblems.push(`${t.name}: the served code manifest is for ${short(v.commit)}, not ${short(sha)}`);
          else record = served;
        } catch (e) { codeProblems.push(`${t.name}: ${CODE_MANIFEST_PATH}: ${(e as Error).message}`); }
      }
      if (record) codeProblems.push(...(await checkLiveCode(record, trust)));
    }
  }
  recordForGuard(transparencyGuardEvents(null, chosen.map((t) => ({ target: t.name, problems: codeProblems.filter((p) => p.startsWith(`${t.name}: `)) })), mode));
  const outcome = codeCheckOutcome(mode, codeProblems);
  for (const p of outcome.errors) console.error(`post-deploy code check: ${p}`);
  if (outcome.errors.length) process.exit(1);
  if (outcome.warnings.length) {
    for (const w of outcome.warnings) console.error(`post-deploy code check, WARNING: ${w}`);
    loud();
  } else console.log(`live code: ${chosen.map((t) => t.name).join(" and ")} serve exactly their published manifests`);
  if (!checkOnly) {
    try {
      for (const line of (await recordDeployments({ sha, targets })).lines) console.log(line);
    } catch (e) {
      console.error(`live, but ${(e as Error).message}`);
      process.exit(1);
    }
  }
}
