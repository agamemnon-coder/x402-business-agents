// The independent probe from GitHub Actions (scripts/uptime-probe.ts, .github/workflows/uptime-probe.yml): refusals
// first. A run without an alert channel fails visibly; a blip is not an outage; the Worker's monitor counts as down when
// it is stale or cannot alert; an outage opens one issue and alerts once, later runs only rewrite it, recovery closes it
// and is told once. The workflow blocks egress but for its hosts, pins every action and hands the secrets to one step.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { monitorTarget, planIssue, runProbe, type GitHub } from "../scripts/uptime-probe.js";
import { UPTIME_TARGETS } from "../src/ops/uptime.js";

const T0 = Date.parse("2026-12-05T10:00:00Z");
const ANSWERS: Record<string, { status: number; type: string; body: string }> = {};
for (const t of UPTIME_TARGETS) {
  ANSWERS[t.url] = t.key === "kit11_health" || t.key === "kit11_health_live" ? { status: 503, type: "application/json", body: JSON.stringify({ status: "alert", alerts: ["runner_down"] }) }
    : t.key === "try_health" || t.key === "app_health" ? { status: 200, type: "application/json", body: JSON.stringify({ ok: true }) }
    : t.key === "try_security" ? { status: 200, type: "text/plain", body: "Contact: mailto:x@example.test\n" }
    : { status: 200, type: "text/html", body: "<html><body>ok</body></html>" };
}
const monitorUrl = monitorTarget(() => T0).url;
const MONITOR_OK = { status: 200, type: "application/json", body: JSON.stringify({ last_run_at: new Date(T0 - 120_000).toISOString(), alerting: { ok: true, problems: [] } }) };
const CHANNELS = { UPTIME_NTFY_URL: "https://ntfy.example.test/topic-s3cr3t", UPTIME_SLACK_WEBHOOK_URL: "https://hooks.example.test/s3cr3t" };

function sites(opts: { down?: Set<string>; flaky?: Set<string>; monitor?: { status: number; type: string; body: string } } = {}) {
  const posts: string[] = [];
  const seen = new Map<string, number>();
  const fetchFn = async (url: string): Promise<Response> => {
    const t = [...UPTIME_TARGETS, monitorTarget(() => T0)].find((x) => x.url === url);
    if (!t) { posts.push(url); return new Response("{}", { status: 200 }); }
    seen.set(t.key, (seen.get(t.key) ?? 0) + 1);
    if (opts.down?.has(t.key) || (opts.flaky?.has(t.key) && seen.get(t.key) === 1)) return new Response("down", { status: 502 });
    const a = url === monitorUrl ? (opts.monitor ?? MONITOR_OK) : ANSWERS[url]!;
    return new Response(a.body, { status: a.status, headers: { "content-type": a.type } });
  };
  return { posts, fetchFn };
}

function fakeGitHub() {
  const issues: { n: number; open: boolean; body: string; comments: string[] }[] = [];
  const gh: GitHub = {
    openIssue: async () => issues.find((i) => i.open)?.n ?? null,
    create: async (_t, body) => { issues.push({ n: issues.length + 1, open: true, body, comments: [] }); return issues.length; },
    edit: async (n, body) => { issues[n - 1]!.body = body; },
    closeWith: async (n, c) => { issues[n - 1]!.comments.push(c); issues[n - 1]!.open = false; },
  };
  return { issues, gh };
}

const deps = (s: ReturnType<typeof sites>, env: Record<string, string | undefined>, gh: GitHub | null, logs: string[] = []) =>
  ({ fetch: s.fetchFn, now: () => T0, sleep: async () => {}, env, github: gh, log: (l: string) => logs.push(l) });

describe("refused or failed, visibly", () => {
  it("everything up but no alert channel: the run fails, says why, and sends nothing", async () => {
    const s = sites();
    const logs: string[] = [];
    const { record, code } = await runProbe(deps(s, {}, fakeGitHub().gh, logs));
    expect(record.down).toEqual([]);
    expect(code).toBe(1);
    expect(logs.join("\n")).toContain("::error title=uptime alerting not set::no alert channel is set");
    expect(s.posts).toEqual([]);
  });

  it("the Worker's monitor is down when it cannot alert, its security log does not ship, it has not run for 15 minutes, or it answers anything else", async () => {
    const t = monitorTarget(() => T0);
    const body = (o: unknown) => JSON.stringify(o);
    expect(t.pass(200, "application/json", MONITOR_OK.body)).toBe(true);
    expect(t.pass(200, "application/json", body({ last_run_at: new Date(T0 - 120_000).toISOString(), alerting: { ok: false, problems: ["no alert channel is set"] } }))).toBe(false);
    expect(t.pass(200, "application/json", body({ last_run_at: new Date(T0 - 16 * 60_000).toISOString(), alerting: { ok: true, problems: [] } }))).toBe(false);
    expect(t.pass(200, "application/json", body({ last_run_at: null, alerting: { ok: true, problems: [] } }))).toBe(false);
    expect(t.pass(200, "application/json", body({ last_run_at: new Date(T0 - 120_000).toISOString(), alerting: { ok: true, problems: [] }, log_shipping: { ok: false, problem: "no log sink is set" } }))).toBe(false);
    expect(t.pass(404, "text/plain", "not found")).toBe(false);
    expect(t.pass(200, "text/html", "<html>")).toBe(false);
  });

  it("a blip (failed once, up 30 s later) is not an outage", async () => {
    const s = sites({ flaky: new Set(["kit11_home"]) });
    const { record, code } = await runProbe(deps(s, CHANNELS, fakeGitHub().gh));
    expect(record.retried.map((r) => r.target)).toEqual(["kit11_home"]);
    expect(record.down).toEqual([]);
    expect(code).toBe(0);
  });
});

describe("one issue per outage: alerted once, recovered once", () => {
  it("opens and alerts, then only rewrites, then closes and tells the recovery", async () => {
    const { issues, gh } = fakeGitHub();
    const down = new Set(["try_home"]);
    const s = sites({ down });
    let r = await runProbe(deps(s, CHANNELS, gh));
    expect(r.code).toBe(1);
    expect(r.record.issue).toMatchObject({ kind: "open", notices: ["github-probe:issue-1:alert"] });
    expect(issues).toHaveLength(1);
    expect(s.posts).toHaveLength(2);
    r = await runProbe(deps(s, CHANNELS, gh));
    expect(r.record.issue).toEqual({ kind: "update", number: 1 });
    expect(issues).toHaveLength(1);
    expect(s.posts).toHaveLength(2);
    down.clear();
    r = await runProbe(deps(s, CHANNELS, gh));
    expect(r.code).toBe(0);
    expect(r.record.issue).toMatchObject({ kind: "close", number: 1, notices: ["github-probe:issue-1:recovery"] });
    expect(issues[0]!.open).toBe(false);
    expect(s.posts).toHaveLength(4);
    r = await runProbe(deps(s, CHANNELS, gh));
    expect(r.record.issue).toEqual({ kind: "none" });
    expect(s.posts).toHaveLength(4);
    // No secret in the issue or the record.
    expect(JSON.stringify([issues, r.record])).not.toContain("s3cr3t");
  });

  it("plans the issue from the outage and the open issue alone", () => {
    expect(planIssue(1, null)).toEqual({ kind: "open" });
    expect(planIssue(2, 7)).toEqual({ kind: "update", number: 7 });
    expect(planIssue(0, 7)).toEqual({ kind: "close", number: 7 });
    expect(planIssue(0, null)).toEqual({ kind: "none" });
  });
});

describe("the workflow", () => {
  const text = readFileSync(new URL("../.github/workflows/uptime-probe.yml", import.meta.url), "utf8");
  const wf = parseYaml(text) as { on: Record<string, unknown>; permissions: unknown; jobs: { probe: { permissions: Record<string, string>; steps: { uses?: string; run?: string; env?: Record<string, string>; with?: Record<string, string> }[] } } };

  it("runs on a schedule (and by hand) only, with no permission at the top and issues: write for its job", () => {
    expect(Object.keys(wf.on).sort()).toEqual(["schedule", "workflow_dispatch"]);
    expect(wf.permissions).toEqual({});
    expect(wf.jobs.probe.permissions).toEqual({ contents: "read", issues: "write" });
  });

  it("starts with Harden-Runner blocking all but its hosts, and pins every action by commit", () => {
    const [h, ...rest] = wf.jobs.probe.steps;
    expect(h!.uses).toMatch(/^step-security\/harden-runner@[0-9a-f]{40}$/);
    expect(h!.with!["egress-policy"]).toBe("block");
    const raw = String(h!.with!["allowed-endpoints"]);
    // The owner's extra channel hosts, from a repository variable (never a secret), and otherwise fixed hosts only.
    expect(raw.trim().endsWith("${{ vars.UPTIME_ALERT_EGRESS }}")).toBe(true);
    const listed = raw.replace("${{ vars.UPTIME_ALERT_EGRESS }}", "").trim().split(/\s+/);
    for (const host of ["purseragent.com:443", "kit11.max-31b.workers.dev:443", "purser-try.max-31b.workers.dev:443", "api.github.com:443", "registry.npmjs.org:443"]) expect(listed).toContain(host);
    // Every address the probe asks: a host that is missing here is blocked by the runner and reported as down (22 Dec 2026).
    const asked = [...new Set([...UPTIME_TARGETS, monitorTarget(() => T0)].map((t) => `${new URL(t.url).hostname}:443`))];
    expect(asked.filter((h) => !listed.includes(h))).toEqual([]);
    for (const e of listed) expect(e).toMatch(/^[a-z0-9.-]+\.[a-z]+:443$/);
    expect(text).not.toMatch(/allowed-endpoints: \|/);
    for (const s of rest.filter((x) => x.uses)) expect(s.uses).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/);
  });

  it("hands the alert secrets to the probe step alone, and holds no channel value", () => {
    const withSecrets = wf.jobs.probe.steps.filter((s) => JSON.stringify(s).includes("secrets."));
    expect(withSecrets).toHaveLength(1);
    expect(withSecrets[0]!.run).toContain("scripts/uptime-probe.ts --github");
    expect(text).not.toMatch(/https:\/\/(ntfy|hooks)\.[^\s]*\//);
  });
});

// The nightly DAST job's result into the same alerting (scripts/ops-alert.ts, dast-zap-nightly.yml's report job).
describe("the nightly DAST into the alerting", () => {
  it("failing: one issue and one notice; still failing: only a rewrite; passing: closed and told once; no channel: the run fails", async () => {
    const { opsAlert } = await import("../scripts/ops-alert.js");
    const { issues, gh } = fakeGitHub();
    const posts: string[] = [];
    const fetchFn = async (url: string) => { posts.push(url); return new Response("{}", { status: 200 }); };
    const base = { label: "dast-nightly", what: "Nightly DAST (ZAP baseline)", body: "kit11: failing", at: "2026-12-05T03:30:00.000Z", runUrl: null };
    const logs: string[] = [];
    expect((await opsAlert({ ...base, failing: false }, gh, {}, fetchFn, (l) => logs.push(l))).code).toBe(1);
    expect(logs.join("")).toContain("alerting not set");
    expect((await opsAlert({ ...base, failing: true }, gh, CHANNELS, fetchFn, () => {})).action).toEqual({ kind: "open" });
    expect(posts).toHaveLength(2);
    expect((await opsAlert({ ...base, failing: true }, gh, CHANNELS, fetchFn, () => {})).action).toEqual({ kind: "update", number: 1 });
    expect(posts).toHaveLength(2);
    const r = await opsAlert({ ...base, failing: false }, gh, CHANNELS, fetchFn, () => {});
    expect(r).toMatchObject({ action: { kind: "close", number: 1 }, code: 0 });
    expect(posts).toHaveLength(4);
    expect(issues[0]!.open).toBe(false);
  });

  it("scans both hosts, and its report job (issues: write only, egress blocked) runs after it whatever its result", () => {
    const wf = parseYaml(readFileSync(new URL("../.github/workflows/dast-zap-nightly.yml", import.meta.url), "utf8")) as { jobs: { baseline: { strategy: { matrix: { include: { url: string }[] } } }; report: { needs: string[]; if: string; permissions: Record<string, string>; steps: { uses?: string; run?: string; with?: Record<string, string> }[] } } };
    expect(wf.jobs.baseline.strategy.matrix.include.map((m) => m.url).sort()).toEqual(["https://purser-try.max-31b.workers.dev", "https://purseragent.com"]);
    const r = wf.jobs.report;
    expect(r.needs).toEqual(["baseline"]);
    expect(r.if).toBe("${{ always() && github.ref == 'refs/heads/main' }}");
    expect(r.permissions).toEqual({ contents: "read", issues: "write" });
    expect(r.steps[0]!.uses).toMatch(/^step-security\/harden-runner@[0-9a-f]{40}$/);
    expect(r.steps[0]!.with!["egress-policy"]).toBe("block");
    expect(r.steps.at(-1)!.run).toContain("scripts/ops-alert.ts --label dast-nightly");
  });
});
