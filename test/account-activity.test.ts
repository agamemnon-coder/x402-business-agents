// P20-009: who changed something at Cloudflare or GitHub (src/ops/accountActivity.ts), with recorded answers: a new token, a
// removed rule and a new collaborator alarm once each; an ordinary day does not; an act from before the last look is not
// told again; a page that is missing, unreadable or cut off is an error; names stay out of the public log. No network.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { accountActivity, brieflyActs, ORDINARY, unusual } from "../src/ops/accountActivity.js";

const T = (h: number) => new Date(Date.UTC(2026, 11, 26, h)).toISOString(), ACCOUNT = "0123456789abcdef0123456789abcdef";
const cf = (type: string, resource: string, at: string) => ({ action: { type, result: true }, resource: { type: resource, id: "x" }, actor: { email: "someone@example.com", type: "user", ip: "203.0.113.9" }, when: at });
const ev = (type: string, at: string) => ({ type, created_at: at, actor: { login: "somebody" } });
type Answers = { audit?: unknown[]; events?: unknown[]; rulesets?: unknown[]; keys?: unknown[]; hooks?: unknown[]; secrets?: unknown[]; fail?: RegExp; rubbish?: RegExp };
const look = (a: Answers, o: { since?: string; until?: string; owner?: boolean; cloudflare?: boolean } = {}) => {
  const asked: { url: string; auth: string | null }[] = [];
  const page = (l: unknown[] | undefined, u: URL) => { const p = Number(u.searchParams.get("page") ?? 1), n = Number(u.searchParams.get("per_page")); return (l ?? []).slice((p - 1) * n, p * n); };
  return accountActivity({
    since: new Date(o.since ?? T(4)), until: new Date(o.until ?? T(20)), repo: "o/r", githubToken: "gh", ...(o.owner === false ? {} : { ownerToken: "own" }), ...(o.cloudflare === false ? {} : { cloudflareToken: "cf", account: ACCOUNT }),
    fetch: async (url, init) => {
      const u = new URL(url); asked.push({ url, auth: new Headers(init?.headers).get("authorization") });
      expect(init?.redirect).toBe("error"); expect(init?.method ?? "GET").toBe("GET");
      if (a.fail?.test(url)) return new Response("no", { status: 403 });
      if (a.rubbish?.test(url)) return new Response("{}");
      const p = u.pathname;
      return Response.json(p.endsWith("/audit_logs") ? { success: true, result: page(a.audit, u) } : p.endsWith("/events") ? page(a.events, u) : p.endsWith("/rulesets") ? a.rulesets ?? [] : p.endsWith("/keys") ? page(a.keys, u) : p.endsWith("/hooks") ? page(a.hooks, u) : { total_count: 0, secrets: page(a.secrets, u) });
    },
  }).then((r) => ({ ...r, told: unusual(r.acts).map((x) => `${x.where}: ${x.kind.trim()}`), asked }));
};

describe("what is told", () => {
  it("a new token, a removed firewall rule, a new collaborator, a changed ruleset, a key, a webhook and a secret: each once", async () => {
    const r = await look({
      audit: [cf("token_create", "account", T(5)), cf("delete", "firewall_rule", T(6))], events: [ev("MemberEvent", T(7))], rulesets: [{ id: 1, created_at: T(0), updated_at: T(8) }],
      keys: [{ created_at: T(9), added_by: "x" }], hooks: [{ created_at: T(0), updated_at: T(10) }], secrets: [{ created_at: T(0), updated_at: T(11) }],
    });
    expect(r.told).toEqual(["Cloudflare: token_create account", "Cloudflare: delete firewall_rule", "GitHub: MemberEvent", "GitHub: a ruleset changed", "GitHub: a deploy key added", "GitHub: a webhook added or changed", "GitHub: a secret set or changed"]);
    expect(r.unread).toEqual([]);
  });
  it("an ordinary day is quiet: a deploy, a sign-in, work on the code; an act nobody listed is not ordinary", async () => {
    const r = await look({ audit: [cf("deploy", "script", T(5)), cf("login", "user", T(6))], events: [ev("PushEvent", T(5)), ev("PullRequestEvent", T(5))], rulesets: [{ id: 1, created_at: T(0), updated_at: T(1) }] });
    expect([r.acts.length, r.told]).toEqual([4, []]);
    expect((await look({ audit: [cf("something_new", "script", T(5))], events: [ev("PublicEvent", T(6))] })).told).toHaveLength(2);
    for (const o of ORDINARY) expect(o.why.length).toBeGreaterThan(10);
  });
  it("an act belongs to one look: the end of one is the start of the next", async () => {
    const a: Answers = { audit: [cf("token_create", "account", T(12))], events: [ev("MemberEvent", T(3))] };
    expect((await look(a, { since: T(4), until: T(12) })).told).toEqual(["Cloudflare: token_create account"]);
    expect((await look(a, { since: T(12), until: T(20) })).told).toEqual([]);
    await expect(look(a, { since: T(12), until: T(12) })).rejects.toThrow(/empty/);
  });
  it("the public log has the kind and the number, no name, address or key, and a kind cannot break out of its line", async () => {
    const r = await look({ audit: [cf("token_create", "account", T(5)), cf("token_create", "account", T(6)), cf("x\n::error::y", "z", T(7))] }), text = brieflyActs(unusual(r.acts));
    expect(text).toEqual(["Cloudflare: token_create account (2)", "Cloudflare: x?::error::y z (1)"]);
    expect(text.join()).not.toMatch(/someone|203\.0/);
  });
});

describe("half a look is not a look", () => {
  it("an answer that is refused or has another shape is unread, each named, and never a quiet day", async () => {
    for (const where of [/audit_logs/, /\/events/, /rulesets/, /\/keys/, /\/hooks/, /secrets/]) for (const how of ["fail", "rubbish"] as const) {
      const r = await look({ [how]: where });
      expect([String(where), how, r.told, r.unread.length]).toEqual([String(where), how, [], 1]);
    }
  });
  it("reads every page, and says when GitHub no longer gives the older events", async () => {
    const many = Array.from({ length: 250 }, () => cf("deploy", "script", T(5)));
    expect((await look({ audit: [...many, cf("token_create", "account", T(5))] })).told).toHaveLength(1);
    const busy = Array.from({ length: 300 }, () => ev("PushEvent", T(10)));
    expect((await look({ events: busy })).unread).toEqual(["GitHub's events: 300 since, and older ones are no longer given"]);
    expect((await look({ events: [...busy.slice(0, 250), ...Array.from({ length: 50 }, () => ev("PushEvent", T(1)))] })).unread).toEqual([]);
  });
  it("without a token that part is named as not asked, and each token goes to its own service only", async () => {
    const r = await look({}, { owner: false, cloudflare: false });
    expect(r.notAsked).toHaveLength(2);
    expect(r.asked.map((x) => new URL(x.url).host)).toEqual(["api.github.com", "api.github.com"]);
    for (const x of (await look({})).asked) expect(x.auth).toBe(x.url.startsWith("https://api.cloudflare.com/") ? "Bearer cf" : /keys|hooks|secrets/.test(x.url) ? "Bearer own" : "Bearer gh");
  });
});

it("live-watch.yml runs it daily from where the last whole look ended, reading only, with --brief in the public log", () => {
  const job = (parse(readFileSync(".github/workflows/live-watch.yml", "utf8")) as { jobs: Record<string, { permissions: unknown; environment: { name: string }; steps: { name?: string; if?: string; run?: string; with?: Record<string, string> }[] }> }).jobs.activity!;
  expect([job.permissions, job.environment.name]).toEqual([{ contents: "read", actions: "read" }, "live-watch"]);
  const run = job.steps.map((s) => s.run ?? "").join("\n");
  expect(run).toContain("npm run account:activity -- --since \"$SINCE\" --until \"$UNTIL\" --brief");
  const mark = job.steps.find((s) => s.with?.name === "account-activity-until")!;
  expect(mark.if).toBe("always() && steps.look.outputs.read == 'yes'");
});

describe("where the next look begins", () => {
  // The workflow's own step, with a stand-in for gh that answers with recorded artifacts and hands over the mark asked for.
  const step = (parse(readFileSync(".github/workflows/live-watch.yml", "utf8")) as { jobs: Record<string, { steps: { id?: string; run?: string }[] }> }).jobs.activity!.steps.find((s) => s.id === "from")!.run!;
  const artifact = (run: number, o: { branch?: string; fork?: boolean; expired?: boolean } = {}) => ({ expired: o.expired ?? false, workflow_run: { id: run, repository_id: 1, head_repository_id: o.fork ? 2 : 1, head_branch: o.branch ?? "main" } });
  const go = (artifacts: unknown[], marks: Record<number, string>) => {
    const dir = mkdtempSync(join(tmpdir(), "purser-activity-"));
    try {
      writeFileSync(join(dir, "artifacts.json"), JSON.stringify({ artifacts }));
      for (const [run, at] of Object.entries(marks)) writeFileSync(join(dir, `mark-${run}`), at);
      writeFileSync(join(dir, "gh"), `#!/bin/bash\nif [ "$1" = api ]; then while [ "$1" != --jq ]; do shift; done; jq -r "$2" "${dir}/artifacts.json"; else while [ "$1" != -D ]; do [[ "$1" =~ ^[0-9]+$ ]] && run=$1; shift; done; cp "${dir}/mark-$run" "$2/until.txt"; fi\n`);
      chmodSync(join(dir, "gh"), 0o755); writeFileSync(join(dir, "out"), "");
      const r = spawnSync("bash", ["-e", "-c", step], { encoding: "utf8", env: { PATH: `${dir}:${process.env.PATH}`, RUNNER_TEMP: dir, GITHUB_OUTPUT: join(dir, "out"), REPO: "o/r" } });
      return { status: r.status, ...Object.fromEntries(readFileSync(join(dir, "out"), "utf8").split("\n").filter(Boolean).map((l) => l.split("="))) } as { status: number; since?: string; until?: string };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };
  const ago = (hours: number) => `${new Date(Date.now() - hours * 3_600_000).toISOString().slice(0, 19)}Z`, hours = (t?: string) => Math.round((Date.now() - Date.parse(t!)) / 360_000) / 10;

  it("where main's own last whole look ended; the end leaves GitHub the hours it may be late with its events", () => {
    const last = ago(30), r = go([artifact(7), artifact(6)], { 7: last, 6: ago(54) });
    expect([r.status, r.since, hours(r.until)]).toEqual([0, last, 6]);
  });
  it("not where a file of the same name says that a fork's or a branch's run left: that could skip the time somebody wants unseen", () => {
    const last = ago(30);
    for (const other of [{ fork: true }, { branch: "feature" }, { fork: true, branch: "feature" }, { expired: true }]) expect([other, go([artifact(9, other), artifact(7)], { 9: "2099-01-01T00:00:00Z", 7: last }).since]).toEqual([other, last]);
    expect(hours(go([artifact(9, { fork: true })], { 9: "2099-01-01T00:00:00Z" }).since)).toBe(32);
  });
  it("a mark that is no time stops it", () => expect(go([artifact(7)], { 7: "x\nuntil=2099" }).status).toBe(1));
});
