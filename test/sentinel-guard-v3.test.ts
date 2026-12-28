// Sentinel Guard's detections of 21 Dec 2026 (src/guard/detectors.ts, docs/security/sentinel-guard.md):
//   signed-terms-tamper       payments refused because what the CFO signed was changed after the signature, including the
//                             submit seal at the create (src/policy/submitSeal.ts); 1 high, 3 critical (arms the alarm pause)
//   impossible-travel         one approver's passkey used from two countries within an hour; three: critical
//   off-hours-control-change  who-can-do-what changes outside the company's hours, when its adapter gives them
// Each with its severity, its company's evidence only, and the containment it supports: only restrictions. And a pass
// over all of them through a port that records every call: nothing but tightening is ever asked for.
import { describe, expect, it } from "vitest";
import { auditRowEvents, securityLogEvent } from "../src/guard/events.js";
import { IMPOSSIBLE_TRAVEL_MS, parseWorkHours, runDetectors, WORK_HOURS_SETTING } from "../src/guard/detectors.js";
import { audit } from "../src/audit/log.js";
import { openDb } from "../src/db/open.js";
import { runnerGuardPass } from "../src/guard/runner.js";
import { guardPass, type GuardPort } from "../src/guard/guard.js";
import { playbook, proposeFor, stopWorthy } from "../src/guard/plan.js";
import { toGuardEvent, type GuardEvent, type GuardEventIn } from "../src/guard/types.js";
import { ALARM_PAUSE_TRIGGERS } from "../src/policy/alarmPause.js";
import { blockedCheck } from "../src/policy/blocked.js";

const NOW = new Date("2026-12-21T12:00:00Z");
const A = "t_alpha_company", B = "t_bravo_company";
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();
let seq = 0;
const ev = (x: Partial<GuardEventIn> & { kind: string }): GuardEvent => toGuardEvent({ id: `e:${++seq}`, tenant: A, at: ago(30), source: "audit", ...x } as Record<string, unknown>)!;
const kinds = (es: GuardEvent[], o?: Parameters<typeof runDetectors>[2]) => runDetectors(es, NOW, o).map((f) => `${f.tenant}|${f.kind}|${f.severity}`);

describe("signed-terms-tamper", () => {
  it("reads the execution guard's and the submit seal's refusals as the rows carry them", () => {
    const [blocked] = auditRowEvents(A, { seq: 1, ts: ago(5), actor: "system", event: "execution.blocked", subject: "P-0042", payload_json: JSON.stringify({ reason: "P-0042: terms do not match the approved hash", check: "terms_changed" }) });
    const [sealed] = auditRowEvents(A, { seq: 2, ts: ago(4), actor: "awx-executor", event: "transfer.held_before_create", subject: "req-1", payload_json: JSON.stringify({ reason: "submit_seal: ...", code: "submit_seal", proposal_id: "P-0043" }) });
    expect([blocked?.reason, blocked?.proposal, sealed?.reason, sealed?.proposal]).toEqual(["terms_changed", "P-0042", "submit_seal", "P-0043"]);
    const f = runDetectors([blocked!, sealed!], NOW).find((x) => x.kind === "signed-terms-tamper")!;
    expect(f).toMatchObject({ tenant: A, severity: "high", count: 2, subject: { proposals: ["P-0042", "P-0043"] } });
  });

  it("one is high, three are critical; an ordinary refusal (the EUR floor) is not tampering", () => {
    expect(kinds([ev({ kind: "execution.blocked", reason: "eur_floor", proposal: "P-1" })]).filter((k) => k.includes("signed-terms"))).toEqual([]);
    expect(kinds([ev({ kind: "execution.refused_unsigned", proposal: "P-1" })])).toContain(`${A}|signed-terms-tamper|high`);
    const three = [1, 2, 3].map((i) => ev({ kind: "execution.blocked", reason: "terms_changed", proposal: `P-${i}` }));
    expect(kinds(three)).toContain(`${A}|signed-terms-tamper|critical`);
  });

  it("counts payments, not log rows: one payment refused and retried many times stays high, never critical", () => {
    const one = Array.from({ length: 8 }, (_, i) => ev({ kind: i % 2 ? "execution.blocked" : "execution.refused_unsigned", reason: "unsigned", proposal: "P-7", at: ago(30 - i) }));
    const f = runDetectors(one, NOW).find((x) => x.kind === "signed-terms-tamper")!;
    expect(f.severity).toBe("high");
    expect(f.summary).toMatch(/^1 payment\(s\)/);
    expect(runDetectors(one, NOW).some(stopWorthy)).toBe(false);
  });

  it("a notary outage is not tampering: notaries that did not co-sign give no finding, however many payments", () => {
    expect(blockedCheck("execution_refused_unsigned: P-1: the notaries co-signed 0 of 2 needed; no money moves on it")).toBe("notary_unsigned");
    expect(blockedCheck("execution_refused_unsigned: no passkey signature is stored for its terms; no money moves on it")).toBe("unsigned");
    const down = [1, 2, 3, 4, 5].flatMap((i) => [ev({ kind: "execution.refused_unsigned", reason: "notary_unsigned", proposal: `P-${i}` }), ev({ kind: "execution.blocked", reason: "notary_unsigned", proposal: `P-${i}` })]);
    expect(runDetectors(down, NOW).filter((x) => x.kind === "signed-terms-tamper")).toEqual([]);
  });

  it("supports holding the payments it names and a step-up; at critical it arms the alarm pause and proposes the stop, never pulls it", () => {
    const three = [1, 2, 3].map((i) => ev({ kind: "execution.blocked", reason: "terms_changed", proposal: `P-${i}` }));
    const fs = runDetectors(three, NOW);
    const plan = playbook(fs).filter((a) => a.finding.startsWith("signed-terms-tamper"));
    expect(plan.map((a) => `${a.action}:${a.target}`).sort()).toEqual(["alert_owners:t_alpha_company", "hold_payment:P-1", "hold_payment:P-2", "hold_payment:P-3", "open_incident:signed-terms-tamper:t_alpha_company:all", "require_step_up:t_alpha_company"]);
    expect(fs.filter(stopWorthy).map((f) => f.kind)).toEqual(["signed-terms-tamper"]);
    expect(proposeFor(fs)).toMatchObject([{ kind: "emergency_stop", tenant: A }]);
    expect(Object.hasOwn(ALARM_PAUSE_TRIGGERS, "signed-terms-tamper")).toBe(true);
  });
});

describe("impossible-travel", () => {
  const use = (cred: string, geo: string, min: number, tenant = A) => ev({ kind: "passkey.success", credential: cred, geo, at: ago(min), tenant, source: "security_log" });

  it("reads the country the cloud recorded with a passkey's use, and nothing else of where it came from", () => {
    const e = securityLogEvent(A, { seq: 9, at: ago(3), kind: "passkey.success", detail_json: JSON.stringify({ credential_id: "cred-cfo", country: "NL", ip: "198.51.100.1" }) });
    expect([e?.geo, e?.credential]).toEqual(["NL", "cred-cfo"]);
    expect(Object.values(e!)).not.toContain("198.51.100.1");
    expect(securityLogEvent(A, { seq: 10, at: ago(3), kind: "passkey.success", detail_json: JSON.stringify({ country: "Netherlands" }) })?.geo).toBeNull();
  });

  it("two countries for one passkey within the hour: high; three: critical; an hour and more apart, or two passkeys: nothing", () => {
    expect(kinds([use("cred-cfo", "NL", 50), use("cred-cfo", "BR", 20)])).toContain(`${A}|impossible-travel|high`);
    expect(kinds([use("cred-cfo", "NL", 50), use("cred-cfo", "BR", 30), use("cred-cfo", "VN", 10)])).toContain(`${A}|impossible-travel|critical`);
    expect(kinds([use("cred-cfo", "NL", 200), use("cred-cfo", "BR", 200 - IMPOSSIBLE_TRAVEL_MS / 60_000 - 5)]).filter((k) => k.includes("travel"))).toEqual([]);
    expect(kinds([use("cred-cfo", "NL", 20), use("cred-clerk", "BR", 10)]).filter((k) => k.includes("travel"))).toEqual([]);
  });

  it("never mixes companies, and supports only a step-up, an alert and an incident", () => {
    expect(kinds([use("cred-x", "NL", 20, A), use("cred-x", "BR", 10, B)]).filter((k) => k.includes("travel"))).toEqual([]);
    const fs = runDetectors([use("cred-cfo", "NL", 50), use("cred-cfo", "BR", 20)], NOW);
    expect(playbook(fs).map((a) => a.action).sort()).toEqual(["alert_owners", "open_incident", "require_step_up"]);
    expect(fs.some(stopWorthy)).toBe(false);
  });
});

describe("off-hours-control-change", () => {
  const at = (iso: string, kind = "approval_key.added") => ev({ kind, at: iso });
  const hours = { workHours: () => ({ utcOffsetMinutes: 60, start: 7, end: 19 }) };

  it("is dormant without the company's hours (no guessed time zone), and reads local time when they are given", () => {
    const night = [at("2026-12-21T02:10:00Z")];
    expect(kinds(night).filter((k) => k.includes("off-hours"))).toEqual([]);
    expect(kinds(night, hours)).toContain(`${A}|off-hours-control-change|medium`);
    // 06:30 UTC is 07:30 at UTC+1: inside the hours.
    expect(kinds([at("2026-12-21T06:30:00Z")], hours).filter((k) => k.includes("off-hours"))).toEqual([]);
    // A weekend day, and three changes: high.
    expect(kinds([at("2026-12-20T11:00:00Z"), at("2026-12-20T11:05:00Z", "key.created"), at("2026-12-20T11:06:00Z", "alert.target_removed")], hours)).toContain(`${A}|off-hours-control-change|high`);
    // A payment is not a control change.
    expect(kinds([at("2026-12-21T02:10:00Z", "proposal.created")], hours).filter((k) => k.includes("off-hours"))).toEqual([]);
  });
});

describe("off-hours on the runner: its setting sentinel.work_hours", () => {
  it("is read in exactly its shape; anything else leaves the detector dormant", () => {
    expect(parseWorkHours("60,7,19")).toEqual({ utcOffsetMinutes: 60, start: 7, end: 19 });
    expect(parseWorkHours("-300,8,18")).toEqual({ utcOffsetMinutes: -300, start: 8, end: 18 });
    for (const bad of [null, "", "7-19", "60,19,7", "60,7,25", "9999,7,19", "60,7,19;DROP"]) expect(parseWorkHours(bad)).toBeNull();
  });

  it("the runner's pass reads it from its settings and runs the detector", async () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)").run(WORK_HOURS_SETTING, "0,7,19", NOW.toISOString());
    audit(db, "human", "approval_key.added", "cred-x", { credential_id: "cred-x" }, new Date("2026-12-21T02:10:00Z"));
    const r = await runnerGuardPass(db, { now: NOW, recordsPath: "/nonexistent-records-for-this-test" });
    expect(r.report.tenants.flatMap((t) => t.findings.map((f) => f.kind))).toContain("off-hours-control-change");
  });
});

describe("containment only restricts", () => {
  it("a pass over every new finding asks the port for holds, step-ups, alerts, incidents and the alarm pause only; never an approval, a release or a payment", async () => {
    const calls: string[] = [];
    const rec = (name: string) => async (..._a: unknown[]) => { calls.push(name); };
    const port: GuardPort = {
      recent: async () => [], proposalWaiting: async () => false,
      holdPayment: rec("holdPayment"), pauseAgent: rec("pauseAgent"), freezePayee: rec("freezePayee"), requireStepUp: rec("requireStepUp"),
      alertOwners: rec("alertOwners"), openIncident: rec("openIncident"), proposeEmergencyStop: rec("proposeEmergencyStop"),
      pausePayments: async () => { calls.push("pausePayments"); return "armed"; },
      log: async (e) => { calls.push(`log:${e.kind}`); return "h"; },
    };
    // The port's whole surface: no method that approves, releases, lifts, resumes or pays exists to be called.
    expect(Object.keys(port).filter((k) => /^(approve|release|lift|resume|pay|unfreeze|unhold|unpause|loosen|execute|send)/i.test(k))).toEqual([]);
    const es = [
      ...[1, 2, 3].map((i) => ev({ kind: "execution.blocked", reason: "terms_changed", proposal: `P-${i}` })),
      ev({ kind: "passkey.success", credential: "cred-cfo", geo: "NL", at: ago(50), source: "security_log" }),
      ev({ kind: "passkey.success", credential: "cred-cfo", geo: "BR", at: ago(10), source: "security_log" }),
      ev({ kind: "approval_key.added", at: "2026-12-21T02:10:00Z" }),
    ];
    const r = await guardPass(port, es, NOW, { workHours: () => ({ utcOffsetMinutes: 0, start: 7, end: 19 }) });
    expect(r.tenants[0]!.findings.map((f) => f.kind)).toEqual(expect.arrayContaining(["impossible-travel", "off-hours-control-change", "signed-terms-tamper"]));
    const acts = [...new Set(calls.filter((x) => !x.startsWith("log:")))].sort();
    expect(acts).toEqual(["alertOwners", "holdPayment", "openIncident", "pausePayments", "proposeEmergencyStop", "requireStepUp"]);
    expect(r.tenants[0]!.done.every((a) => ["hold_payment", "require_step_up", "alert_owners", "open_incident"].includes(a.action))).toBe(true);
  });
});
