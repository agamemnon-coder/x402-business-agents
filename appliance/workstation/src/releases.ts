// The release centre: the repository's tags and releases, CI on main, release notes drafted from merged pull requests
// (scripts/changelog.ts's own parser and groups), a local dry run of what release.yml's gate and publish.yml check,
// and, after the operator's PIN and key (hub.ts), a workflow dispatch, nothing else.
//
// Two fine-grained GitHub tokens, each sealed to the TPM (claude.ts sealSecret), each limited to this one repository:
//   purser-github-read      Contents: read, Actions: read (and the Metadata: read every token has)
//   purser-github-dispatch  Actions: read and write, nothing more: it can start a workflow run, and cannot push, tag,
//                           change a release or read a secret
// Only three dispatches exist (DISPATCHES); the release workflow's own gate still refuses a tag not on main or with red
// checks, and publish.yml defaults to a dry run.
import { execFileSync } from "node:child_process";
import { z } from "zod";
import { groupOf, parseMerges, type Merged } from "../../../scripts/changelog.js";
import type { Http } from "./claude.js";

export const GH = "https://api.github.com";
const H = (token: string) => ({ accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", authorization: `Bearer ${token}`, "user-agent": "purser-os-workstation" });
const Repo = z.string().regex(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/);

const Release = z.object({ tag_name: z.string().max(100), name: z.string().max(200).nullable(), draft: z.boolean(), prerelease: z.boolean(), published_at: z.string().nullable(), html_url: z.string().url(), body: z.string().max(100_000).nullable() }).passthrough();
const TagR = z.object({ name: z.string().max(100), commit: z.object({ sha: z.string().regex(/^[0-9a-f]{40}$/) }).passthrough() }).passthrough();
const Run = z.object({ name: z.string().max(200).nullable(), status: z.string().max(40).nullable(), conclusion: z.string().max(40).nullable(), head_sha: z.string(), html_url: z.string().url(), created_at: z.string() }).passthrough();

export interface ReleaseView {
  releases: { tag: string; name: string; published: string | null; prerelease: boolean; draft: boolean; url: string; notes: string }[];
  tags: { name: string; sha: string }[];
  ci: { workflow: string; state: "success" | "failure" | "running" | "other"; sha: string; at: string; url: string }[];
}

async function getJson(http: Http, url: string, token: string): Promise<unknown> {
  const r = await http({ method: "GET", url, headers: H(token) });
  if (r.status !== 200) throw new Error(`GitHub answered HTTP ${r.status} for ${new URL(url).pathname}`);
  return JSON.parse(r.body) as unknown;
}

export async function readReleases(http: Http, repo: string, token: string): Promise<ReleaseView> {
  const rp = Repo.parse(repo);
  const [rels, tags, runs] = await Promise.all([
    getJson(http, `${GH}/repos/${rp}/releases?per_page=10`, token),
    getJson(http, `${GH}/repos/${rp}/tags?per_page=20`, token),
    getJson(http, `${GH}/repos/${rp}/actions/runs?branch=main&per_page=20`, token),
  ]);
  const ciState = (r: z.infer<typeof Run>) => (r.status !== "completed" ? "running" : r.conclusion === "success" ? "success" : r.conclusion === "failure" ? "failure" : "other") as ReleaseView["ci"][number]["state"];
  const latest = new Map<string, ReleaseView["ci"][number]>();
  for (const r of z.object({ workflow_runs: z.array(Run) }).passthrough().parse(runs).workflow_runs) {
    const w = (r.name ?? "workflow").slice(0, 80);
    if (!latest.has(w)) latest.set(w, { workflow: w, state: ciState(r), sha: r.head_sha.slice(0, 7), at: r.created_at, url: r.html_url });
  }
  return {
    releases: z.array(Release).parse(rels).map((r) => ({ tag: r.tag_name, name: r.name ?? r.tag_name, published: r.published_at, prerelease: r.prerelease, draft: r.draft, url: r.html_url, notes: (r.body ?? "").slice(0, 4000) })),
    tags: z.array(TagR).parse(tags).map((t) => ({ name: t.name, sha: t.commit.sha })),
    ci: [...latest.values()],
  };
}

/** The only dispatches the workstation can make: workflow, ref and inputs are fixed by the task, never typed. */
export const DISPATCHES = {
  "release.dispatch": (tag: string) => ({ workflow: "release.yml", ref: tag, inputs: { tag } }),
  "release.publish_dry_run": (tag: string) => ({ workflow: "publish.yml", ref: tag, inputs: { dry_run: "true", ref: tag } }),
  "release.publish": (tag: string) => ({ workflow: "publish.yml", ref: tag, inputs: { dry_run: "false", ref: tag } }),
} as const;

export async function dispatch(http: Http, repo: string, token: string, kind: keyof typeof DISPATCHES, tag: string): Promise<string> {
  if (!/^v\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(tag)) throw new Error("a release tag is vX.Y.Z");
  const d = DISPATCHES[kind](tag);
  const r = await http({ method: "POST", url: `${GH}/repos/${Repo.parse(repo)}/actions/workflows/${d.workflow}/dispatches`, headers: { ...H(token), "content-type": "application/json" }, body: JSON.stringify({ ref: d.ref, inputs: d.inputs }) });
  if (r.status !== 204 && r.status !== 200) throw new Error(`GitHub refused the dispatch (HTTP ${r.status})`);
  return `${d.workflow} started for ${tag}`;
}

/** Release notes drafted from the merged pull requests since `since` (git log of the owner's checkout), by changelog.ts's groups. */
export function draftNotes(log: string, since: string, repo: string): { markdown: string; count: number } {
  const merged: Merged[] = parseMerges(log);
  const groups = new Map<string, Merged[]>();
  for (const m of merged) groups.set(groupOf(m), [...(groups.get(groupOf(m)) ?? []), m]);
  const lines = [`## Since ${since}`, "", `${merged.length} pull request${merged.length === 1 ? "" : "s"} merged.`, ""];
  for (const [g, ms] of groups) { lines.push(`### ${g}`, ""); for (const m of ms) lines.push(`- ${m.title} ([#${m.pr}](https://github.com/${repo}/pull/${m.pr}))`); lines.push(""); }
  return { markdown: lines.join("\n"), count: merged.length };
}

/** The same git log changelog.ts reads (first parents since a tag, date, subject and body, tab-separated). */
export function gitMergeLog(checkout: string, since: string, ref = "HEAD"): string {
  if (!/^v[0-9A-Za-z.-]{1,40}$/.test(since) || !/^[A-Za-z0-9._/-]{1,100}$/.test(ref)) throw new Error("not a tag or ref");
  return execFileSync("git", ["-C", checkout, "log", "--first-parent", "--format=%cs%x09%s%x09%b", `${since}..${ref}`], { encoding: "utf8", maxBuffer: 8 << 20 });
}

/** The local dry run: what release.yml's gate and publish.yml would check, from what this machine can see. */
export function dryRun(tag: string, v: ReleaseView, versions: { sdk: string | null; mcp: string | null }): { ok: boolean; checks: { name: string; ok: boolean; detail: string }[] } {
  const t = v.tags.find((x) => x.name === tag);
  const want = tag.replace(/^v/, "");
  const red = v.ci.filter((c) => c.state === "failure");
  const checks = [
    { name: "The tag exists", ok: !!t, detail: t ? `${tag} at ${t.sha.slice(0, 7)}` : `${tag} is not a tag of the repository (release.yml never creates one)` },
    { name: "CI on main is green", ok: red.length === 0 && v.ci.length > 0, detail: red.length ? `failing: ${red.map((c) => c.workflow).join(", ")}` : v.ci.length ? `${v.ci.length} workflows, none failing` : "no runs read" },
    { name: "Not released yet", ok: !v.releases.some((r) => r.tag === tag), detail: v.releases.some((r) => r.tag === tag) ? "a release for this tag exists" : "no release for this tag yet" },
    { name: "Both clients carry the version", ok: versions.sdk === want && versions.mcp === want, detail: `sdk ${versions.sdk ?? "?"}, mcp ${versions.mcp ?? "?"} (publish.yml needs ${want})` },
  ];
  return { ok: checks.every((c) => c.ok), checks };
}
