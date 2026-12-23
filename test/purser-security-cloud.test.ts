// Purser Security in Purser Cloud: the runtime signals export (GET /v1/security/signals, cloud/src/securitySignals.ts)
// and the command centre (GET /v1/security/posture, cloud/src/securityCentre.ts; the console's #/security,
// cloud/src/securityCentreView.ts). A signed-in owner only; one company's signals never show another's, and the export
// carries counts, not addresses or people. The page is the console's own script, run with a stand-in el().
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { centrePosture, SECURITY_BRIEFING, SECURITY_RECORD, SENTINEL_ADVICE, SENTINEL_POSTURE, sentinelView } from "../cloud/src/securityCentre.js";
import { SECURITY_CENTRE_JS, SECURITY_WORDS } from "../cloud/src/securityCentreView.js";
import { recordSecurityEvent } from "../cloud/src/securityLog.js";
import { STRUCTURING_EVENT } from "../cloud/src/securitySignals.js";
import { STRUCTURING_HELD } from "../src/policy/structuring.js";
import { RuntimeSignals } from "../src/sentinel/runtime.js";
import { ResearchRun, verdictOf } from "../src/sentinel/scope.js";
import { scriptBlocks, scriptBody } from "./support/scriptBlocks.js";
import { addPerson, ORIGIN, RP, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant, B: TestTenant;
const at = (minutesAgo: number) => new Date(c.clock.now.getTime() - minutesAgo * 60_000);

async function events(tenant: string, ipNet: string, n: { passkey: number; canary: number; rate: number; hmac: number }) {
  for (let i = 0; i < n.passkey; i++) await recordSecurityEvent(c.env.sql, { kind: "passkey.failure", tenant, actor: "u_someone", ip: `${ipNet}.${i + 1}`, route: "/v1/auth/login", status: 401 }, at(30 + i));
  for (let i = 0; i < n.canary; i++) await recordSecurityEvent(c.env.sql, { kind: "tamper.alarm", tenant, actor: "purser", detail: { what: "canary_tripped", canary: "canary_probe_c1", agent: "checker" } }, at(90 + i));
  for (let i = 0; i < n.rate; i++) await recordSecurityEvent(c.env.sql, { kind: "rate.limited", tenant, ip: `${ipNet}.200`, route: "/v1/invoices", status: 429 }, at(10));
  for (let i = 0; i < n.hmac; i++) await recordSecurityEvent(c.env.sql, { kind: "webhook.signature_failure", tenant, ip: `${ipNet}.77`, route: "/v1/webhooks/airwallex", status: 401 }, at(200 + i));
}
async function structuring(tenant: string, seq: number, minutesAgo: number) {
  await c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, 'system', ?, 'P-1', '{}', ?, ?)",
    [tenant, seq, at(minutesAgo).toISOString(), STRUCTURING_EVENT, "0".repeat(64), String(seq).padStart(64, "0")]);
}

beforeEach(async () => {
  c = testCloud();
  A = await c.tenant("alpha");
  B = await c.tenant("bravo");
  await events(A.id, "198.51.100", { passkey: 6, canary: 0, rate: 3, hmac: 0 });
  // B is under attack: its canary tripped and its webhook signatures failed. None of it is A's.
  await events(B.id, "203.0.113", { passkey: 25, canary: 2, rate: 40, hmac: 12 });
  await structuring(A.id, 1, 60);
  await structuring(B.id, 1, 60);
  await structuring(B.id, 2, 61);
});
afterEach(() => c.close());

describe("GET /v1/security/signals: one company's aggregate, its signed-in owner only", () => {
  it("counts only the caller's company: another company's events are never counted or shown", async () => {
    const r = await c.req("GET", "/v1/security/signals", { key: A.session });
    expect(r.status).toBe(200);
    const x = RuntimeSignals.parse(r.json);
    expect(x.tenant).toBe(A.id);
    expect(Object.fromEntries(Object.entries(x.signals).map(([k, v]) => [k, v.count]))).toEqual({
      failed_passkey_attempts: 6, canary_trips: 0, structuring_alerts: 1, webhook_hmac_failures: 0, rate_limit_hits: 3, integrity_alarms: 0, decoy_hits: null,
    });
    const text = JSON.stringify(r.json);
    expect(text).not.toContain(B.id);
    expect(text).not.toContain("203.0.113");
    // B's own owner sees B's.
    const b = RuntimeSignals.parse((await c.req("GET", "/v1/security/signals", { key: B.session })).json);
    expect([b.signals.canary_trips.count, b.signals.failed_passkey_attempts.count, b.signals.webhook_hmac_failures.count, b.signals.structuring_alerts.count]).toEqual([2, 25, 12, 2]);
  });

  it("carries no address, no person, no route and no detail: counts, hours, kinds and times", async () => {
    const text = JSON.stringify((await c.req("GET", "/v1/security/signals", { key: A.session })).json);
    for (const leak of ["198.51.100", "u_someone", "/v1/auth/login", "/v1/invoices", "checker", "canary_probe_c1", A.owner]) expect({ leak, found: text.includes(leak) }).toEqual({ leak, found: false });
  });

  it("refuses a key (even one with admin), another role, and a window out of range", async () => {
    expect((await c.req("GET", "/v1/security/signals", { key: A.key })).status).toBe(403);
    expect((await c.req("GET", "/v1/security/posture", { key: A.key })).status).toBe(403);
    const cfo = await addPerson(c, "alpha", A.session, "cfo");
    expect((await c.req("GET", "/v1/security/posture", { key: cfo.session })).status).toBe(403);
    expect((await c.req("GET", "/v1/security/signals")).status).toBe(401);
    for (const h of ["0", "169", "-1", "1e2", "x"]) expect({ h, status: (await c.req("GET", `/v1/security/signals?hours=${h}`, { key: A.session })).status }).toEqual({ h, status: 400 });
    expect(RuntimeSignals.parse((await c.req("GET", "/v1/security/signals?hours=1", { key: A.session })).json).window.hours).toBe(1);
  });

  it("the structuring event it counts is the one the runner writes", () => {
    expect(STRUCTURING_EVENT).toBe(STRUCTURING_HELD);
  });
});

describe("GET /v1/security/posture: the record's layers and this company's runtime layer, scored now", () => {
  it("scores the runtime layer from the caller's signals alone; B's canary trips never reach A's command centre", async () => {
    const a = (await c.req("GET", "/v1/security/posture", { key: A.session })).json as unknown as ReturnType<typeof centrePosture>;
    const rt = a.layers.find((l) => l.id === "runtime")!;
    // A: 6 failed passkeys (low), 1 structuring hold (low), 3 rate-limited (below 50 an hour): 96, ok.
    expect(rt).toMatchObject({ source: "live", status: "ok", score: 96, coverage: { measured: 1, of: 1 } });
    expect(a.findings.filter((f) => f.layer === "runtime").map((f) => [f.id, f.severity])).toEqual([["runtime:failed_passkey_attempts", "low"], ["runtime:structuring_alerts", "low"], ["runtime-unmeasured:decoy_hits", "info"]]);
    expect(JSON.stringify(a)).not.toContain(B.id);
    const b = (await c.req("GET", "/v1/security/posture", { key: B.session })).json as unknown as ReturnType<typeof centrePosture>;
    expect(b.layers.find((l) => l.id === "runtime")).toMatchObject({ status: "critical" });
    // B's runtime layer makes the overall status critical (the worst status of all). The weakest layer is the lowest
    // score: since the 4 Dec rounds' post-quantum findings the record's post-quantum layer (38) can be under B's runtime
    // score, so it is computed here, not pinned.
    const lowest = [...b.layers].filter((l) => l.score !== null).sort((x, y) => x.score! - y.score!)[0]!;
    expect(b.overall).toMatchObject({ status: "critical", weakest: lowest.id, score: lowest.score });
    expect(a.overall.status).not.toBe("critical");
    // The repository's layers are the record's, the same for both, each with its evidence link.
    for (const l of a.layers.filter((x) => x.id !== "runtime")) expect(l).toMatchObject({ source: "record", score: SECURITY_RECORD.layers.find((x) => x.id === l.id)!.score, evidence_url: expect.stringMatching(/^https:\/\/github\.com\/agamemnon-coder\/x402-business-agents\/blob\/main\//) });
    expect(a.pq_coverage.percent).toBe(SECURITY_RECORD.pq_coverage.percent);
  });

  it("shows a briefing only for the record's day", () => {
    const x = RuntimeSignals.parse({ schema: "purser.runtime-signals/v1", tenant: "t", generated_at: "2026-12-04T00:00:00.000Z", window: { from: "2026-12-03T00:00:00.000Z", to: "2026-12-04T00:00:00.000Z", hours: 24 },
      signals: Object.fromEntries(["failed_passkey_attempts", "canary_trips", "structuring_alerts", "webhook_hmac_failures", "rate_limit_hits", "integrity_alarms", "decoy_hits"].map((k) => [k, { count: 0, peak_hour: 0, last_at: null, source: "s" }])), recent: [] });
    const old = { ...SECURITY_BRIEFING, source: "claude" as const, as_of: "2026-11-01", summary: "old", priorities: [], proposals: [] };
    expect(centrePosture(x, SECURITY_RECORD, old).briefing).toMatchObject({ source: "none", summary: "", note: expect.stringContaining("2026-11-01") });
    expect(centrePosture(x, SECURITY_RECORD, { ...old, as_of: SECURITY_RECORD.as_of }).briefing).toMatchObject({ source: "claude", summary: "old" });
  });
});

// --- The page ---------------------------------------------------------------------------------------------------------

class Node {
  kids: (Node | string)[] = [];
  attrs: Record<string, string> = {};
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  id = ""; type = ""; href = ""; target = ""; rel = ""; dateTime = ""; disabled = false; removed = false;
  onclick: (() => Promise<void> | void) | null = null;
  classList = { add: (c: string) => { this.cls += ` ${c}`; } };
  constructor(readonly tag: string, public cls: string) {}
  get children() { return this.kids.filter((k): k is Node => typeof k !== "string"); }
  get firstChild() { return this.kids[0]; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  replaceChildren(...k: (Node | string)[]) { this.kids = k; }
  append(...k: (Node | string)[]) { this.kids.push(...k); }
  remove() { this.removed = true; }
}
const el = (tag: string, cls: string, kids?: unknown): Node => {
  const n = new Node(tag, cls);
  n.kids = ([] as unknown[]).concat(kids ?? []).filter((k) => k !== null && k !== undefined && k !== false) as (Node | string)[];
  return n;
};
const text = (n: Node | string): string => (typeof n === "string" ? n : n.removed ? "" : n.kids.map(text).join(" "));
const find = (n: Node | string, pick: (x: Node) => boolean, out: Node[] = []): Node[] => {
  if (typeof n === "string") return out;
  if (pick(n)) out.push(n);
  for (const k of n.kids) find(k, pick, out);
  return out;
};
const page = (lang: "en" | "nl") => new Function(`const NL=${lang === "nl"};\n${SECURITY_CENTRE_JS.replace(/\n\/\/ The console's wiring[\s\S]*$/, "")}\nreturn { securityShown, securityViewOf };`)() as {
  securityShown: (m: unknown) => boolean;
  securityViewOf: (p: unknown, e: typeof el, h: unknown) => Node[];
};
const helpers = (downloads: string[]) => ({
  ic: (n: string) => el("span", `ic ${n}`), stamp: (iso: string) => `at ${iso}`, day: (iso: string) => `day ${String(iso).slice(0, 10)}`,
  btn: (label: string, cls: string) => { const b = el("button", `btn ${cls}`, label); b.type = "button"; return b; },
  download: async () => { downloads.push("signals"); }, quiet: () => false,
});

describe("the console's command centre", () => {
  it("is shown to a signed-in owner only", () => {
    const { securityShown } = page("en");
    expect(securityShown({ kind: "session", role: "owner", signed_in_with: "passkey" })).toBe(true);
    for (const m of [{ kind: "key", role: null }, { kind: "session", role: "cfo", signed_in_with: "passkey" }, { kind: "session", role: "owner", signed_in_with: "google" }, null]) expect(securityShown(m)).toBe(false);
  });

  it("shows every layer with its status, score, check and evidence; the open findings with who approves; the briefing; the signals; nothing as HTML", async () => {
    const posture = (await c.req("GET", "/v1/security/posture", { key: B.session })).json;
    const downloads: string[] = [];
    const root = el("div", "sc", page("en").securityViewOf(posture, el, helpers(downloads)));
    const all = text(root);
    for (const l of SECURITY_RECORD.layers) expect(all).toContain(l.name);
    expect(find(root, (n) => n.cls === "sc-layer")).toHaveLength(SECURITY_RECORD.layers.length);
    const links = find(root, (n) => n.tag === "a" && n.cls === "" && n.href.startsWith("https://"));
    expect(links.length).toBeGreaterThanOrEqual(SECURITY_RECORD.layers.length);
    expect(links.every((a) => a.rel === "noopener noreferrer" && a.target === "_blank")).toBe(true);
    expect(all).toContain(`${SECURITY_RECORD.pq_coverage.percent}%`);
    expect(all).toContain("Approved by:");
    expect(all).toContain("Canary trips");
    expect(all).toContain(SECURITY_WORDS.en.st_critical);
    // Low and info findings wait behind a button; the rest are open.
    const open = SECURITY_RECORD.findings.filter((f) => f.severity !== "info" && f.severity !== "low" && f.layer !== "runtime").length;
    const items = () => find(root, (n) => n.tag === "li" && !!n.dataset.id);
    expect(items().length).toBeGreaterThanOrEqual(open);
    expect(items().some((n) => n.dataset.id === "runtime:canary_trips")).toBe(true);
    expect(items().some((n) => n.dataset.id === "open-risk:ledger-file-written")).toBe(false);
    const more = find(root, (n) => n.cls.includes("sc-more"))[0]!;
    await more.onclick!();
    // An informational finding of the record (before 4 Dec it was witness-absent, gone since src/witness landed).
    const info = SECURITY_RECORD.findings.find((f) => f.severity === "info" && f.layer !== "runtime")!.id;
    expect(items().some((n) => n.dataset.id === info)).toBe(true);
    expect(items().some((n) => n.dataset.id === "open-risk:ledger-file-written")).toBe(true);
    await find(root, (n) => n.id === "sc-download")[0]!.onclick!();
    expect(downloads).toEqual(["signals"]);
    // Text set as text: no node carries HTML.
    expect(find(root, (n) => "innerHTML" in n)).toEqual([]);
  });

  it("shows the research runs' verdicts: terminate on a critical flag, escalate with who reads it, or none recorded", async () => {
    const posture = (await c.req("GET", "/v1/security/posture", { key: A.session })).json as unknown as ReturnType<typeof centrePosture>;
    expect(posture.research_runs).toEqual({ schema: "purser.research-run-verdicts/v1", as_of: SECURITY_RECORD.as_of, runs: [] });
    expect(text(el("div", "", page("en").securityViewOf(posture, el, helpers([]))))).toContain(SECURITY_WORDS.en.runs_none);
    const runs = ["in-scope", "out-of-scope-host", "credential-read"].map((f) => verdictOf(ResearchRun.parse(JSON.parse(readFileSync(`test/fixtures/sentinel/runs/${f}.json`, "utf8")))));
    const root = el("div", "", page("en").securityViewOf({ ...posture, research_runs: { as_of: "2026-12-04", runs } }, el, helpers([])));
    const panel = find(root, (n) => n.id === "sc-runs")[0]!;
    const items = find(panel, (n) => n.tag === "li" && n.cls === "");
    expect(items.filter((n) => text(n).includes("rr-2026-12-04")).map((n) => [find(n, (x) => x.tag === "b")[0]!.kids[0], text(find(n, (x) => x.cls.includes("sc-pill"))[0]!)])).toEqual([
      ["rr-2026-12-04-in-scope", "Pass"], ["rr-2026-12-04-out-of-scope", "Escalate"], ["rr-2026-12-04-credential-read", "Terminate"]]);
    expect(text(panel)).toContain("credential read");
    expect(text(panel)).toContain("Escalated to the owner");
  });

  it("shows Sentinel's two scores, each security layer as its evidence gives it with its owner step, the drift alarms and the advice", async () => {
    const posture = (await c.req("GET", "/v1/security/posture", { key: A.session })).json as unknown as ReturnType<typeof centrePosture>;
    expect(posture.sentinel).toEqual(JSON.parse(JSON.stringify(sentinelView())));
    expect(posture.sentinel.scores).toEqual({ design: SENTINEL_POSTURE.scores.design, operation: SENTINEL_POSTURE.scores.operation });
    const root = el("div", "", page("en").securityViewOf(posture, el, helpers([])));
    const all = text(root);
    expect(all).toContain(SECURITY_WORDS.en.sn_design);
    expect(all).toContain(SECURITY_WORDS.en.sn_operation);
    const scores = find(root, (n) => n.id === "sc-sentinel")[0]!;
    expect(find(scores, (n) => n.cls === "sc-score").map((n) => text(n.kids[0]!))).toEqual([String(SENTINEL_POSTURE.scores.design), String(SENTINEL_POSTURE.scores.operation)]);
    const reg = find(root, (n) => n.cls === "sc-layer sc-reg");
    expect(reg.map((n) => n.id)).toEqual(SENTINEL_POSTURE.layers.map((l) => `reg-${l.id}`));
    for (const l of SENTINEL_POSTURE.layers) {
      const card = reg.find((n) => n.id === `reg-${l.id}`)!;
      expect(text(card)).toContain(SECURITY_WORDS.en[`rs_${l.status}` as keyof typeof SECURITY_WORDS.en]);
      if (l.status !== "live") expect(text(card)).toContain(l.owner_step);
    }
    // Integrated, not live, is said in those words, never as live.
    const integrated = SENTINEL_POSTURE.layers.find((l) => l.status === "integrated")!;
    expect(text(reg.find((n) => n.id === `reg-${integrated.id}`)!)).toContain("Integrated, not live");
    expect(text(find(root, (n) => n.id === "sc-advice")[0]!)).toContain(SENTINEL_ADVICE.source === "none" ? SECURITY_WORDS.en.adv_none : SENTINEL_ADVICE.summary);
    // An alarm is shown with its owner step; advice about another day is not shown as this record's.
    const alarm = { id: "status-down:spc", kind: "status-down" as const, severity: "high" as const, layer: "spc", subject: "Secure Payment Confirmation", detail: "live on 2026-12-03, integrated now", owner_step: "the owner re-verifies it" };
    const sn = sentinelView({ ...SENTINEL_POSTURE, alarms: [alarm], previous: "2026-12-03" }, { ...SENTINEL_ADVICE, source: "claude", as_of: "2026-11-01", summary: "old" });
    expect(sn.advice).toMatchObject({ source: "none", note: expect.stringContaining("2026-11-01") });
    const withAlarm = text(el("div", "", page("en").securityViewOf({ ...posture, sentinel: JSON.parse(JSON.stringify(sn)) }, el, helpers([]))));
    expect(withAlarm).toContain(SECURITY_WORDS.en["al_status-down"]);
    expect(withAlarm).toContain("the owner re-verifies it");
    expect(find(root, (n) => "innerHTML" in n)).toEqual([]);
  });

  it("speaks Dutch when the person chose it, with every word in both languages", () => {
    expect(Object.keys(SECURITY_WORDS.nl).sort()).toEqual(Object.keys(SECURITY_WORDS.en).sort());
    const posture = centrePosture(RuntimeSignals.parse(JSON.parse('{"schema":"purser.runtime-signals/v1","tenant":"t","generated_at":"2026-12-04T00:00:00.000Z","window":{"from":"2026-12-03T00:00:00.000Z","to":"2026-12-04T00:00:00.000Z","hours":24},"signals":{"failed_passkey_attempts":{"count":0,"peak_hour":0,"last_at":null,"source":"s"},"canary_trips":{"count":0,"peak_hour":0,"last_at":null,"source":"s"},"structuring_alerts":{"count":0,"peak_hour":0,"last_at":null,"source":"s"},"webhook_hmac_failures":{"count":0,"peak_hour":0,"last_at":null,"source":"s"},"rate_limit_hits":{"count":0,"peak_hour":0,"last_at":null,"source":"s"},"integrity_alarms":{"count":0,"peak_hour":0,"last_at":null,"source":"s"},"decoy_hits":{"count":null,"peak_hour":null,"last_at":null,"source":"s"}},"recent":[]}')));
    const all = text(el("div", "", page("nl").securityViewOf(posture, el, helpers([]))));
    expect(all).toContain(SECURITY_WORDS.nl.pq_h);
    expect(all).toContain(SECURITY_WORDS.nl.layers_h);
    expect(all).not.toContain(SECURITY_WORDS.en.layers_h);
  });

  it("is in the console's one script, routed at #/security and linked from an owner's Settings", () => {
    const script = scriptBody(scriptBlocks(consolePage("n0nce", { origin: ORIGIN, rpId: RP, mailDomain: "in.cloud.test" }))[0]!);
    expect(script).toContain("'/security':securityView");
    expect(script).toContain("function securityViewOf(");
    expect(script).toContain("const centre=securityCentreCard(m);");
    expect(script).not.toMatch(/securityViewOf[\s\S]{0,4000}innerHTML/);
  });
});

describe("a new company's first day (cloud/src/securitySignals.ts startsAfresh)", () => {
  const alarm = (tenant: string, what: Record<string, unknown>, minutesAgo = 5) =>
    recordSecurityEvent(c.env.sql, { kind: "integrity.alarm", tenant, actor: "purser", detail: what }, at(minutesAgo));
  const bornAgo = (hours: number) => c.env.sql.run("UPDATE tenants SET created_at = ? WHERE id = ?", [new Date(c.clock.now.getTime() - hours * 3_600_000).toISOString(), A.id]);
  const read = async (t: TestTenant) => {
    const s = RuntimeSignals.parse((await c.req("GET", "/v1/security/signals", { key: t.session })).json);
    const p = await c.req("GET", "/v1/security/posture", { key: t.session });
    return { count: s.signals.integrity_alarms.count, whats: p.json.integrity as string[] };
  };
  const FIRST = { what: "audit_checkpoint_reset", reason: "first_use", stored: 0 };

  it("raises nothing for the first checkpoints and for a payment signed before anyone chose a channel", async () => {
    await bornAgo(2);
    await alarm(A.id, FIRST);
    await alarm(A.id, { what: "confirmation_undelivered", no_channel_yet: "yes" });
    expect(await read(A)).toEqual({ count: 0, whats: [] });
  });

  it.each([
    ["the checkpoints start again a day later", 25, FIRST],
    ["the first checkpoints found rows already there", 2, { ...FIRST, stored: 3 }],
    ["the checkpoints were lost, not begun", 2, { ...FIRST, reason: "missing" }],
    ["a channel was there and removed, or did not deliver", 2, { what: "confirmation_undelivered", no_channel_yet: "no" }],
    ["the event does not say whether there was one", 2, { what: "confirmation_undelivered" }],
  ] as const)("is an alarm when %s", async (_why, hours, what) => {
    await bornAgo(hours);
    await alarm(A.id, what);
    expect(await read(A)).toEqual({ count: 1, whats: [what.what] });
  });

  it("never names another company's alarm", async () => {
    await alarm(B.id, { what: "audit_chain_broken" });
    expect(await read(A)).toEqual({ count: 0, whats: [] });
    expect((await read(B)).whats).toContain("audit_chain_broken");
  });
});
