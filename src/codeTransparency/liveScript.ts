// The code that runs, held to the signed manifest (P10-020). live.ts looks at what a site serves: files, pages, scripts. A
// Worker's own code is never served, so a changed one shows nothing there. This asks Cloudflare, with a read-only token,
// which version answers and what its modules are, and holds them to the code manifest: signed with the code transparency
// key, in the public log, for this target, and for a commit that is on main and not older than the last deployment on
// record. So a version put there by hand, by a stolen token, for a part of the requests, or an old one put back, is named.
//
// The manifest read is the one the site itself serves. Whoever changed the Worker can change that file too, but not sign
// another; what is left to them is an old signed one, which the deployment on record refuses.
import { deployedScriptDrift, plain, reader } from "../ops/cloudDrift.js";
import type { CodeLogRecord } from "./manifest.js";
import { verifyRecord, type CodeTrust } from "./verify.js";

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** What is asked of git: the full commit when it is on main, and whether `b` holds `a`. */
export interface MainGit { onMain(sha: string): string | null; holds(b: string, a: string): boolean }

export interface LiveScriptInput {
  target: { name: string; url: string; entry: string };
  /** The record the site serves at /.well-known/purser-code-manifest.json. */
  record: unknown;
  trust: CodeTrust;
  git: MainGit;
  /** The commit of the last deployment that GitHub has on record as a success; null when there is none. */
  recorded: string | null;
  token: string; account: string; fetch?: FetchLike;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Every difference between the Worker's running code and its signed manifest; [] when it is that code. Throws when Cloudflare cannot be read. */
export async function liveScriptProblems(o: LiveScriptInput): Promise<string[]> {
  const { name, url, entry } = o.target, out: string[] = [];
  const at = (s: string) => out.push(`${name}: ${s}`);
  // The manifest first: nothing is compared with one that is not signed and in the log.
  const v = await verifyRecord({ record: o.record, trust: o.trust });
  if (!v.ok) return [`${name}: the manifest the site serves is refused (${v.reason})`];
  const m = (o.record as CodeLogRecord).signed.manifest;
  if (m.target !== name || m.origin !== url) return [`${name}: the manifest the site serves is for ${plain(m.target)} on ${plain(m.origin)}`];
  if (!m.build.reproducible.identical || m.build.reproducible.builds < 2) at("the manifest does not record two identical builds");
  if (o.git.onMain(m.git.commit) !== m.git.commit) at(`the manifest's commit ${m.git.commit.slice(0, 12)} is not on main`);
  else if (o.recorded && !o.git.holds(m.git.commit, o.recorded)) at(`the manifest is for ${m.git.commit.slice(0, 12)}, which does not hold ${o.recorded.slice(0, 12)}, the last deployment on record: an older version was put back`);

  const get = reader(o), base = `/accounts/${o.account}/workers/scripts/${encodeURIComponent(name)}`;
  const versions = ((await get(`${base}/deployments`)) as { deployments?: { versions?: { version_id?: unknown; percentage?: unknown }[] }[] } | null)?.deployments?.[0]?.versions ?? [];
  const only = versions.length === 1 && Number(versions[0]!.percentage) === 100 ? String(versions[0]!.version_id) : "";
  if (!UUID.test(only)) at(`${versions.length} version(s) answer (${versions.map((x) => `${Number(x.percentage)}%`).join(", ") || "none read"}), not one alone at 100%`);
  else {
    const bindings = ((await get(`${base}/versions/${only}`)) as { resources?: { bindings?: { type?: unknown; name?: unknown; text?: unknown }[] } } | null)?.resources?.bindings ?? [];
    const stamp = bindings.find((b) => b?.type === "plain_text" && b.name === "GIT_SHA")?.text;
    if (typeof stamp !== "string" || !/^[0-9a-f]{7,40}$/.test(stamp)) at("the version that answers names no commit, so it was not put there by the deploy");
    else if (!m.git.commit.startsWith(stamp)) at(`the version that answers is stamped ${stamp.slice(0, 12)}, the signed manifest is for ${m.git.commit.slice(0, 12)}`);
  }
  out.push(...(await deployedScriptDrift({ token: o.token, account: o.account, name, entry, bundle: m.files, ...(o.fetch ? { fetch: o.fetch } : {}) })).map((d) => d.replace("in the built bundle", "in the signed manifest").replace("the built and attested one", "the one in the signed manifest").replace("of the built bundle", "of the signed manifest")));
  return out;
}

/** The commit of the newest deployment of `environment` that GitHub has on record as a success (scripts/deploy.ts recordDeployments); null when GitHub has none at all. */
export async function recordedDeployment(repo: string, environment: string, token: string | undefined, f: FetchLike = (u, i) => fetch(u, i)): Promise<string | null> {
  const get = async (path: string): Promise<unknown> => {
    const res = await f(`https://api.github.com/repos/${repo}${path}`, { headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "purser-live-watch", ...(token ? { authorization: `Bearer ${token}` } : {}) }, redirect: "error" });
    if (!res.ok) throw new Error(`GitHub's list of deployments of ${environment} answered ${res.status}`);
    return res.json();
  };
  const list = (await get(`/deployments?environment=${encodeURIComponent(environment)}&per_page=10`)) as { id?: unknown; sha?: unknown }[];
  for (const d of Array.isArray(list) ? list : []) {
    if (typeof d.id !== "number" || typeof d.sha !== "string" || !/^[0-9a-f]{40}$/.test(d.sha)) continue;
    const states = (await get(`/deployments/${d.id}/statuses?per_page=10`)) as { state?: unknown }[];
    if (Array.isArray(states) && states[0]?.state === "success") return d.sha;
  }
  // Failed ones alone are no answer: taken for "none on record", an old version put back would pass.
  if (Array.isArray(list) && list.length) throw new Error(`none of the last ${list.length} deployments of ${environment} on GitHub's record is a success`);
  return null;
}
