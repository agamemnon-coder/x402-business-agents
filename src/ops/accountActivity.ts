// Who changed something at Cloudflare or GitHub since the last look (P20-009): someone who has the owner's account would
// first make a token, change a rule, add a key or a member. npm run account:activity -- --since <time> --until <time>
// [--brief] reads, and changes nothing:
//   Cloudflare  the account's own audit log (GET /accounts/{id}/audit_logs) with CLOUDFLARE_READ_TOKEN;
//   GitHub      the repository's public events (a new member, the repository made public, an app's own acts) and when each
//               ruleset last changed, with the token of the run; and with OWNER_READ_TOKEN, a fine-grained token of the
//               owner's that may only read this repository's administration, secrets' names and webhooks: a deploy key, a
//               webhook or a secret that is new or changed.
// Every act is held to the short list below of what an ordinary day has. Anything else is told, once: a run looks at the
// time after the last run's end and up to its own, so no act is told twice and none falls between two runs. Only what was
// asked is claimed: without one of the tokens that part is named as not looked at (on the owner's screen, not in the
// public log).
//
// The workflow's log is public: --brief says how many acts of which kind, never who, which key or from where. On the
// owner's own computer the same command says the act, its time and its actor. Exit 1: something not on the list; 2: an
// answer missing or unreadable, a full page after the last one read among it: half a list is not a look.
import { appendFileSync } from "node:fs";
import { z } from "zod";
import { plain } from "./cloudDrift.js";

export interface Act { where: "Cloudflare" | "GitHub"; kind: string; at: string; who: string }
/** An act an ordinary day has. Everything not here is told; add a line in the pull request that says why. */
export const ORDINARY: readonly { where: Act["where"]; kind: RegExp; why: string }[] = [
  { where: "Cloudflare", kind: /^(login|logout) (user|account)?$/, why: "the owner signs in; a stranger's sign-in is told by Cloudflare's own mail" },
  { where: "Cloudflare", kind: /^(create|update|deploy|upload|add) (script|worker|workers|worker_version|worker_deployment|deployment)$/, why: "a deploy; what then runs is held to the signed manifest (npm run cloud:drift)" },
  { where: "Cloudflare", kind: /^(purge|purge_cache) (zone|cache)$/, why: "the cache emptied" },
  { where: "GitHub", kind: /^(Push|PullRequest|PullRequestReview|PullRequestReviewComment|IssueComment|CommitComment|Issues|Watch|Fork|Create|Delete|Release|Gollum|Sponsorship|Discussion|DiscussionComment)Event$/, why: "work on the code, all of it public; what reaches main is held by main's ruleset" },
];
const ordinary = (a: Act): boolean => ORDINARY.some((o) => o.where === a.where && o.kind.test(a.kind));

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
const Time = z.string().refine((s) => Number.isFinite(Date.parse(s)));
const Audit = z.object({ success: z.literal(true), result: z.array(z.object({ action: z.object({ type: z.string().optional() }).nullish(), resource: z.object({ type: z.string().optional() }).nullish(), actor: z.object({ email: z.string().nullish(), type: z.string().nullish() }).nullish(), when: Time })) });
const Events = z.array(z.object({ type: z.string(), created_at: Time, actor: z.object({ login: z.string() }).nullish() }));
const Rulesets = z.array(z.object({ id: z.number(), updated_at: Time, created_at: Time }));
const Keys = z.array(z.object({ created_at: Time, added_by: z.string().nullish() }));
const Hooks = z.array(z.object({ created_at: Time, updated_at: Time }));
const Secrets = z.object({ total_count: z.number(), secrets: z.array(z.object({ created_at: Time, updated_at: Time })) });
const PAGE = 100, MOST_PAGES = 20;

export interface Look { acts: Act[]; unread: string[]; notAsked: string[] }

export async function accountActivity(o: { since: Date; until: Date; repo: string; account?: string; cloudflareToken?: string; githubToken: string; ownerToken?: string; fetch?: FetchLike }): Promise<Look> {
  const f = o.fetch ?? ((u, i) => fetch(u, i)), acts: Act[] = [], unread: string[] = [], notAsked: string[] = [];
  if (!(o.until > o.since)) throw new Error("the time looked at is empty");
  const now = (at: string): boolean => Date.parse(at) > o.since.getTime() && Date.parse(at) <= o.until.getTime();
  const get = async <T>(what: string, url: string, token: string, schema: z.ZodType<T>): Promise<T | null> => {
    try {
      // A redirect would carry the token to another host.
      const res = await f(url, { headers: { authorization: `Bearer ${token}`, accept: "application/json", "user-agent": "purser-account-activity" }, redirect: "error" });
      if (!res.ok) throw new Error(`answered ${res.status}`);
      const r = schema.safeParse(await res.json());
      if (!r.success) throw new Error("answered in another shape");
      return r.data;
    } catch (e) { unread.push(`${what}: ${plain((e as Error).message)}`); return null; }
  };
  /** Every page until one is not full. A list longer than MOST_PAGES is unread, never cut. */
  const pages = async <T>(what: string, url: (page: number) => string, token: string, schema: z.ZodType<T>, rows: (t: T) => readonly unknown[], take: (t: T) => void, done: (t: T) => boolean = () => false): Promise<void> => {
    for (let page = 1; page <= MOST_PAGES; page++) {
      const t = await get(what, url(page), token, schema);
      if (!t) return;
      take(t);
      if (rows(t).length < PAGE || done(t)) return;
    }
    unread.push(`${what}: more than ${MOST_PAGES * PAGE} entries`);
  };

  if (o.cloudflareToken && o.account) {
    if (!/^[0-9a-f]{32}$/.test(o.account)) throw new Error("CLOUDFLARE_ACCOUNT_ID is not an account id");
    const q = `since=${encodeURIComponent(o.since.toISOString())}&before=${encodeURIComponent(o.until.toISOString())}`;
    await pages("Cloudflare's audit log", (p) => `https://api.cloudflare.com/client/v4/accounts/${o.account}/audit_logs?${q}&per_page=${PAGE}&page=${p}`, o.cloudflareToken, Audit, (t) => t.result, (t) => {
      for (const a of t.result) if (now(a.when)) acts.push({ where: "Cloudflare", kind: `${a.action?.type ?? "(no act)"} ${a.resource?.type ?? ""}`.toLowerCase(), at: a.when, who: a.actor?.email ?? a.actor?.type ?? "" });
    });
  } else notAsked.push("Cloudflare's audit log (CLOUDFLARE_READ_TOKEN)");

  const api = `https://api.github.com/repos/${o.repo}`;
  // GitHub gives the newest 300 events, newest first: a full last page that is still inside the time looked at is a gap.
  let events = 0, oldest = Infinity;
  for (let p = 1; p <= 3; p++) {
    const t = await get("GitHub's events", `${api}/events?per_page=${PAGE}&page=${p}`, o.githubToken, Events);
    if (!t) break;
    for (const e of t) { events++; oldest = Math.min(oldest, Date.parse(e.created_at)); if (now(e.created_at)) acts.push({ where: "GitHub", kind: e.type, at: e.created_at, who: e.actor?.login ?? "" }); }
    if (t.length < PAGE || oldest <= o.since.getTime()) break;
    if (p === 3) unread.push(`GitHub's events: ${events} since, and older ones are no longer given`);
  }
  for (const r of (await get("GitHub's rulesets", `${api}/rulesets?per_page=${PAGE}`, o.githubToken, Rulesets)) ?? []) if (now(r.updated_at) || now(r.created_at)) acts.push({ where: "GitHub", kind: "a ruleset changed", at: r.updated_at, who: "" });
  if (o.ownerToken) {
    const t = o.ownerToken;
    await pages("GitHub's deploy keys", (p) => `${api}/keys?per_page=${PAGE}&page=${p}`, t, Keys, (x) => x, (x) => { for (const k of x) if (now(k.created_at)) acts.push({ where: "GitHub", kind: "a deploy key added", at: k.created_at, who: k.added_by ?? "" }); });
    await pages("GitHub's webhooks", (p) => `${api}/hooks?per_page=${PAGE}&page=${p}`, t, Hooks, (x) => x, (x) => { for (const h of x) if (now(h.updated_at) || now(h.created_at)) acts.push({ where: "GitHub", kind: "a webhook added or changed", at: h.updated_at, who: "" }); });
    await pages("GitHub's secrets", (p) => `${api}/actions/secrets?per_page=${PAGE}&page=${p}`, t, Secrets, (x) => x.secrets, (x) => { for (const s of x.secrets) if (now(s.updated_at)) acts.push({ where: "GitHub", kind: "a secret set or changed", at: s.updated_at, who: "" }); });
  } else notAsked.push("GitHub's keys, webhooks and secrets (OWNER_READ_TOKEN)");
  return { acts: acts.sort((a, b) => (a.at < b.at ? -1 : 1)), unread, notAsked };
}

/** The acts nobody expects on an ordinary day. */
export const unusual = (acts: readonly Act[]): Act[] => acts.filter((a) => !ordinary(a));

/** For a log anyone can read: how many of which kind. */
export function brieflyActs(acts: readonly Act[]): string[] {
  const n = new Map<string, number>();
  for (const a of acts) { const k = `${a.where}: ${plain(a.kind)}`; n.set(k, (n.get(k) ?? 0) + 1); }
  return [...n].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, c]) => `${k} (${c})`);
}

async function main(): Promise<number> {
  const opt = (n: string) => { const i = process.argv.indexOf(n); return i < 0 ? "" : process.argv[i + 1] ?? ""; }, brief = process.argv.includes("--brief"), e = process.env;
  const until = opt("--until") ? new Date(opt("--until")) : new Date(), since = new Date(opt("--since"));
  if (!Number.isFinite(+since) || !Number.isFinite(+until) || !e.GITHUB_TOKEN) { console.error("npm run account:activity -- --since <time> [--until <time>] [--brief], with GITHUB_TOKEN set"); return 2; }
  const r = await accountActivity({ since, until, repo: e.GITHUB_REPOSITORY ?? "agamemnon-coder/x402-business-agents", githubToken: e.GITHUB_TOKEN, ...(e.CLOUDFLARE_READ_TOKEN && e.CLOUDFLARE_ACCOUNT_ID ? { cloudflareToken: e.CLOUDFLARE_READ_TOKEN, account: e.CLOUDFLARE_ACCOUNT_ID } : {}), ...(e.OWNER_READ_TOKEN ? { ownerToken: e.OWNER_READ_TOKEN } : {}) });
  const told = unusual(r.acts);
  for (const l of brief ? brieflyActs(told) : told.map((a) => `${a.at} ${a.where}: ${plain(a.kind)}, by ${plain(a.who || "(not said)")}`)) console.log(`LOOK  ${l}`);
  if (told.length) console.log(brief ? "was that you? Who and when: the same command on your own computer (docs/runbook.md)" : "was that you? If not: docs/compliance/incident-response.md");
  for (const u of r.unread) console.error(`not read: ${u}`);
  if (!brief) for (const n of r.notAsked) console.log(`not asked: ${n}`);
  // The next run begins where this one ended, but only when this one read everything it asked for.
  if (!r.unread.length && e.GITHUB_OUTPUT) appendFileSync(e.GITHUB_OUTPUT, "read=yes\n");
  if (!told.length && !r.unread.length) console.log(`nothing unusual in what was asked between ${since.toISOString()} and ${until.toISOString()}`);
  return told.length ? 1 : r.unread.length ? 2 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(await main().catch((e: unknown) => { console.error(`account:activity stopped: ${(e as Error).message}`); return 2; }));
