/**
 * Purser Stack, GitHub: the repository the owner set in Settings, read with the sealed read-only token (purser-github-
 * read): its state, the open pull requests, the last CI runs and commits. GET only, through purser-egress --fetch to
 * api.github.com (config.ts). Titles, names and messages are other people's text: parsed with zod, shown as text, never
 * followed. An error names the HTTP status, never the token or the answer's body.
 */
import { z } from "zod";
import type { Http } from "../claude.js";

const API = "https://api.github.com";
const S = (n: number) => z.string().max(n).catch("");
const Repo = z.object({ default_branch: S(100), pushed_at: S(40), open_issues_count: z.number().catch(0), visibility: S(20) });
const Pull = z.object({ number: z.number(), title: S(300), draft: z.boolean().catch(false), user: z.object({ login: S(60) }).catch({ login: "" }), updated_at: S(40), head: z.object({ ref: S(200) }).catch({ ref: "" }), html_url: S(300) });
const Run = z.object({ id: z.number(), name: S(120), head_branch: S(200).nullable().catch(""), event: S(40), status: S(30), conclusion: S(30).nullable().catch(null), created_at: S(40), updated_at: S(40), html_url: S(300) });
const Commit = z.object({ sha: z.string().regex(/^[0-9a-f]{40}$/), commit: z.object({ message: S(2000), author: z.object({ name: S(100), date: S(40) }).catch({ name: "", date: "" }) }) });
const gh = (u: string) => (u.startsWith("https://github.com/") ? u : null);

export async function readGithub(http: Http, repo: string, token: string) {
  if (!/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(repo)) throw new Error("not a repository name");
  const get = async (path: string) => { const r = await http({ method: "GET", url: `${API}/repos/${repo}${path}`, headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "purser-os" } }); if (r.status !== 200) throw new Error(`GitHub answered HTTP ${r.status}`); return JSON.parse(r.body) as unknown; };
  const [rp, pl, rn, cm] = await Promise.all([get(""), get("/pulls?state=open&per_page=20"), get("/actions/runs?per_page=25"), get("/commits?per_page=15")]);
  const r = Repo.parse(rp);
  return {
    repo, defaultBranch: r.default_branch, pushedAt: r.pushed_at, openIssues: r.open_issues_count, visibility: r.visibility,
    pulls: z.array(z.unknown()).parse(pl).flatMap((x) => { const p = Pull.safeParse(x); return p.success ? [{ number: p.data.number, title: p.data.title, draft: p.data.draft, author: p.data.user.login, branch: p.data.head.ref, updated: p.data.updated_at, url: gh(p.data.html_url) }] : []; }),
    runs: z.object({ workflow_runs: z.array(z.unknown()) }).parse(rn).workflow_runs.flatMap((x) => { const p = Run.safeParse(x); if (!p.success) return []; const v = p.data, s = Math.round((Date.parse(v.updated_at) - Date.parse(v.created_at)) / 1000); return [{ id: v.id, name: v.name, branch: v.head_branch ?? "", event: v.event, status: v.status, conclusion: v.conclusion, at: v.created_at, seconds: Number.isFinite(s) ? s : null, url: gh(v.html_url) }]; }),
    commits: z.array(z.unknown()).parse(cm).flatMap((x) => { const p = Commit.safeParse(x); return p.success ? [{ sha: p.data.sha.slice(0, 7), message: p.data.commit.message.split("\n")[0]!.slice(0, 200), author: p.data.commit.author.name, at: p.data.commit.author.date }] : []; }),
  };
}
