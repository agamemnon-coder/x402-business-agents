// What the guard listens to (24 Dec). First: every event kind a detector names is written somewhere in the code, so a
// detector never waits for an event nobody sends (ten did). Then the finding that was missing, "who controls the money
// changed", and the calm half: a new company's first week, neighbouring countries, a bank that does not answer, and an
// emergency-stop proposal an owner already answered. Each with its counter-test: the alarm that must still go off.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { guardCron, undoGuard } from "../cloud/src/guard.js";
import { changeRole } from "../cloud/src/people.js";
import { FIRST_WEEK_MS, runDetectors, SIGNALS } from "../src/guard/detectors.js";
import { auditRowEvents, securityEventEvent, securityLogEvent } from "../src/guard/events.js";
import { playbook } from "../src/guard/plan.js";
import { GuardEvent, type GuardEventIn } from "../src/guard/types.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const NOW = new Date("2026-12-24T12:00:00.000Z"), T = "t_alpha";
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();
let n = 0;
const ev = (kind: string, min: number, o: Partial<GuardEventIn> = {}) => GuardEvent.parse({ id: `se_${++n}`, tenant: T, at: ago(min), source: "security_event", kind, ...o });
const NEW = { startedAt: () => ago(2 * 24 * 60) }, OLD = { startedAt: () => ago(30 * 24 * 60) };
const find = (kind: string, es: GuardEvent[], o: Parameters<typeof runDetectors>[2] = OLD) => runDetectors(es, NOW, o).filter((f) => f.kind === kind);
const severities = (es: GuardEvent[], o?: Parameters<typeof runDetectors>[2]) => runDetectors(es, NOW, o).map((f) => f.severity);

const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? sources(join(dir, d.name)) : d.name.endsWith(".ts") ? [join(dir, d.name)] : []));

describe("every event kind a detector names is written somewhere", () => {
  // The detectors themselves do not count; the parser does (it gives some rows their kind), and so do the guard's adapters.
  const code = [...sources("src"), ...sources("cloud/src")].filter((f) => !f.endsWith(join("guard", "detectors.ts"))).map((f) => readFileSync(f, "utf8")).join("\n");
  it.each([...new Set(Object.values(SIGNALS).flat())])("%s", (kind) => {
    expect(["\"", "'", "`"].some((q) => code.includes(`${q}${kind}${q}`)), `nothing in src/ or cloud/src/ writes ${kind}`).toBe(true);
  });
});

describe("who controls the money changed", () => {
  it.each(["person.role_changed", "person.reactivated", "person.contact_corrected", "policy.signed", "security.step_up_off", "security.ip_allowlist_cleared", "security.passkey_aaguids_cleared", "evidence_sink.removed"])("%s alone: medium, the owners are told and nothing is stopped", (kind) => {
    const f = find("control-change", [ev(kind, 60)]);
    expect(f.map((x) => x.severity)).toEqual(["medium"]);
    expect(playbook(f).map((a) => a.action).sort()).toEqual(["alert_owners", "open_incident"]);
  });
  it("then a new supplier within a day: high, still nothing stopped by it alone", () => {
    const f = find("control-change", [ev("person.role_changed", 60), ev("payee.added", 30, { payee: "newco" })]);
    expect(f.map((x) => x.severity)).toEqual(["high"]);
    expect(playbook(f).map((a) => a.action).sort()).toEqual(["alert_owners", "open_incident", "require_step_up"]);
  });
  it("a supplier added before the change, or more than a day after it, is no link", () => {
    expect(find("control-change", [ev("person.role_changed", 60), ev("payee.added", 90, { payee: "newco" })])[0]!.severity).toBe("medium");
    expect(find("control-change", [ev("person.role_changed", 25 * 60), ev("payee.added", 10, { payee: "newco" })])[0]!.severity).toBe("medium");
  });
  const raise = (from: string, to: string, min: number, method?: string) => auditRowEvents(T, { seq: ++n, ts: ago(min), actor: "human", event: "policy.changed", subject: "ap.alone_eur", payload_json: JSON.stringify({ key: "ap.alone_eur", label: "limit", from, to, proposal_id: "P-9", ...(method ? { method } : {}) }) });
  const pay = (eur: string | null, min: number) => auditRowEvents(T, { seq: ++n, ts: ago(min), actor: "treasury", event: "proposal.created", subject: `P-1${n}`, payload_json: JSON.stringify({ kind: "invoice_payment", payees: ["Bakker BV"], eur }) });
  it("the limit to pay alone went up, then a payment above the old limit: high; one under it: medium", () => {
    expect(find("control-change", [...raise("250.00", "1000.00", 60), ...pay("600.00", 30)])[0]!.severity).toBe("high");
    expect(find("control-change", [...raise("250.00", "1000.00", 60), ...pay("200.00", 30)])[0]!.severity).toBe("medium");
    expect(find("control-change", [...raise("", "1000.00", 60), ...pay("10.00", 30)])[0]!.severity).toBe("high");
    // An amount that could not be read counts as above.
    expect(find("control-change", [...raise("250.00", "1000.00", 60), ...pay(null, 30)])[0]!.severity).toBe("high");
  });
  const signed = (less_strict: string | null, min: number) => securityEventEvent(T, { id: `se_${++n}`, at: ago(min), kind: "policy.signed", detail_json: JSON.stringify({ person: "u_cfo", proposal: "P-9", less_strict }) })!;
  it("a limit that went down, signed or tightened at once, is no finding: not alone, not with a new supplier or a payment after it", () => {
    const after = [ev("payee.added", 30, { payee: "newco" }), ...pay("600.00", 30)];
    expect(find("control-change", [...raise("1000.00", "250.00", 60), signed("no", 60), ...after])).toEqual([]);
    expect(find("control-change", [...raise("1000.00", "250.00", 60, "tightened_at_once"), ...after])).toEqual([]);
  });
  it("a loosening beside a tightening counts, and a signed change nobody can read counts as a loosening", () => {
    const newco = ev("payee.added", 30, { payee: "newco" });
    expect(find("control-change", [signed("no", 60), signed("yes", 50), newco])[0]).toMatchObject({ severity: "high" });
    expect(find("control-change", [signed(null, 50), newco])[0]).toMatchObject({ severity: "high" });
    expect(find("control-change", auditRowEvents(T, { seq: ++n, ts: ago(60), actor: "human", event: "policy.changed", subject: "x", payload_json: "{}" }))[0]).toMatchObject({ severity: "medium" });
  });
  it("lifting a stop loosens and is told; pulling one is none", () => {
    const stop = (from: string, to: string) => auditRowEvents(T, { seq: ++n, ts: ago(60), actor: "human", event: "policy.changed", subject: "freeze", payload_json: JSON.stringify({ key: "freeze", from, to, proposal_id: "P-9" }) });
    expect(find("control-change", stop("", "on"))).toEqual([]);
    expect(find("control-change", stop("on", "off"))).toHaveLength(1);
  });
  it("a person, a safeguard and a rule are three findings, so the second is told too", () => {
    expect(find("control-change", [ev("person.role_changed", 60), ev("security.step_up_off", 50), ev("policy.signed", 40)]).map((f) => f.id).sort()).toEqual([`control-change:${T}:people`, `control-change:${T}:policy`, `control-change:${T}:safeguards`]);
  });
  it("a new person in Purser Cloud's security log counts; a session ended or a bank connected does not", () => {
    const row = (route: string, status = 201) => securityLogEvent(T, { seq: ++n, at: ago(10), kind: "access.change", detail_json: "{}", route, status })!;
    expect(find("control-change", [row("POST /v1/users")])).toHaveLength(1);
    // A key's proposal of one (202) is not yet a person.
    expect(find("control-change", [row("POST /v1/users", 202), row("DELETE /v1/sessions/{id}"), row("POST /v1/connect/{provider}/finish")])).toEqual([]);
  });
});

describe("Purser's own record", () => {
  const log = (detail: Record<string, unknown>) => securityLogEvent(T, { seq: ++n, at: ago(10), kind: "integrity.alarm", detail_json: JSON.stringify(detail) })!;
  it("an integrity alarm of the record is high; one of another thing, or one its writer calls expected, is not this finding", () => {
    expect(find("tamper-alarm", [log({ what: "audit_anchor_unsigned" })])[0]!.severity).toBe("high");
    expect(find("tamper-alarm", [log({ what: "revocation_mirror_missing" })])[0]!.severity).toBe("high");
    expect(find("tamper-alarm", [log({ what: "confirmation_undelivered" })])).toEqual([]);
    expect(log({ what: "audit_checkpoint_reset", alarm: "no: expected" })).toBeNull();
  });
  it("a new company's first checkpoint is no alarm on its first day; the same later is, and so is a reset", () => {
    const first = (min: number) => securityEventEvent(T, { id: `se_${++n}`, at: ago(min), kind: "audit.checkpoint_reset", detail_json: JSON.stringify({ reason: "first_use", stored_checkpoints: "0" }) })!;
    const day = { startedAt: () => ago(60) };
    expect(find("tamper-alarm", [first(50)], day)).toEqual([]);
    expect(find("tamper-alarm", [first(50)], OLD)[0]!.severity).toBe("high");
    expect(find("tamper-alarm", [ev("audit.checkpoint_reset", 50, { reason: "owner_reset" })], day)[0]!.severity).toBe("high");
  });
});

describe("a new company's quiet first week", () => {
  const week = () => [
    ev("approval_key.added", 600), ev("approval_key.added", 580), ev("person.role_changed", 570),
    ...["bakker-bv", "newco", "bergtex"].flatMap((payee, i) => [ev("payee.added", 500 - i * 10, { payee }), ev("proposal.created", 400 - i * 10, { payee, proposal: `P-${i}` })]),
  ];
  it("first approval keys, first suppliers and first payments: nothing high, nothing stopped", () => {
    const f = runDetectors(week(), NOW, NEW);
    expect(f.length).toBeGreaterThan(3);
    expect(f.filter((x) => x.severity === "high" || x.severity === "critical")).toEqual([]);
    expect(playbook(f).filter((a) => /hold|freeze|pause|step/.test(a.action))).toEqual([]);
  });
  it("the same after the first week, or for a company whose start is not known, stays as it was", () => {
    for (const o of [OLD, {}]) expect(severities(week(), o)).toEqual(expect.arrayContaining(["high", "critical"]));
    const eighth = { startedAt: () => new Date(NOW.getTime() - FIRST_WEEK_MS - 11 * 3_600_000).toISOString() };
    expect(severities(week(), eighth)).toContain("high");
  });
  it("in the first week too: a changed bank account, a recovery, a key taken away and a tripped canary stay high or critical", () => {
    const pays = (payee: string) => ev("proposal.created", 10, { payee, proposal: "P-1" });
    expect(find("bank-details-change", [ev("payee.changed", 20, { payee: "bakker-bv" }), pays("bakker-bv")], NEW)[0]!.severity).toBe("high");
    expect(find("new-payee", [ev("payee.added", 30, { payee: "newco" }), ev("payee.changed", 20, { payee: "newco" }), pays("newco")], NEW)[0]!.severity).toBe("critical");
    expect(find("account-takeover", [ev("recovery.completed", 60), ev("payee.added", 20, { payee: "newco" })], NEW)[0]!.severity).toBe("high");
    expect(find("account-takeover", [ev("approval_key.added", 60), ev("payee.changed", 20, { payee: "newco" }), pays("newco")], NEW)[0]!.severity).toBe("critical");
    expect(find("key-log-event", [ev("approval_key.replaced", 60), ev("approval_key.added", 50)], NEW)[0]!.severity).toBe("high");
    expect(find("injection-campaign", [ev("canary.tripped", 5)], NEW)[0]!.severity).toBe("critical");
  });
});

describe("one passkey in two countries within an hour", () => {
  const use = (geo: string, min: number) => ev("passkey.success", min, { geo, credential: "cred-cfo", source: "security_log" });
  it.each([["NL", "BE"], ["DE", "NL"], ["CH", "FR"], ["IE", "GB"]])("%s and %s touch: medium, nothing stopped", (a, b) => {
    const f = find("impossible-travel", [use(a, 40), use(b, 10)]);
    expect(f.map((x) => x.severity)).toEqual(["medium"]);
    expect(playbook(f).map((x) => x.action)).not.toContain("require_step_up");
  });
  it("far countries stay high, also when neighbours are among the uses, and three stay critical", () => {
    expect(find("impossible-travel", [use("NL", 40), use("BR", 10)])[0]!.severity).toBe("high");
    expect(find("impossible-travel", [use("NL", 200), use("BE", 170), use("BE", 80), use("BR", 30)])[0]!.severity).toBe("high");
    expect(find("impossible-travel", [use("NL", 40), use("BE", 30), use("DE", 10)])[0]!.severity).toBe("critical");
  });
});

describe("a bank that does not answer", () => {
  const down = (k: number) => Array.from({ length: k }, (_, i) => ev("airwallex.unavailable", 5 + i, { source: "audit" }));
  it("is its own calm finding, never a refusal and never high", () => {
    expect(find("bank-outage", down(2))[0]!.severity).toBe("low");
    expect(find("bank-outage", down(60)).map((f) => f.severity)).toEqual(["medium"]);
    expect(find("payment-refusals", down(60))).toEqual([]);
  });
  it("real refusals during the outage still count", () => {
    const es = [...down(20), ...Array.from({ length: 10 }, (_, i) => ev("proposal.rejected", 3 + i, { source: "audit" }))];
    expect(find("payment-refusals", es)[0]).toMatchObject({ severity: "high", count: 10 });
  });
  it("a bank that says something else than Purser's ledger is a refusal still", () => {
    expect(find("payment-refusals", Array.from({ length: 3 }, (_, i) => ev("airwallex.disagrees", i + 1)))).toHaveLength(1);
  });
});

describe("in Purser Cloud", () => {
  let c: TestCloud, A: TestTenant;
  beforeEach(async () => { c = testCloud(); A = await c.tenant("alpha"); n = 0; });
  afterEach(() => c.close());
  const pass = () => guardCron({ sql: c.env.sql }, c.clock.now);
  const row = (event: string, subject: string, payload: Record<string, unknown>) => c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, 'x', ?, ?, ?, ?, ?)",
    [A.id, ++n, new Date(c.clock.now.getTime() - 60_000).toISOString(), event, subject, JSON.stringify(payload), "0".repeat(64), String(n).padStart(64, "0")]);
  const grow = (days: number) => { c.clock.now = new Date(c.clock.now.getTime() + days * 86_400_000); };

  it("the company's own start decides: a first supplier and its payment freeze nothing in week one, and do in week two", async () => {
    await row("payee.added", "v1", { vendor: "Bakker BV" }); await row("proposal.created", "P-1", { kind: "invoice_payment", payees: ["Bakker BV"] });
    await pass();
    expect(await c.env.sql.all("SELECT 1 FROM guard_actions WHERE tenant_id = ? AND action = 'freeze_payee'", [A.id])).toEqual([]);
    grow(9);
    await row("payee.added", "v2", { vendor: "Newco BV" }); await row("proposal.created", "P-2", { kind: "invoice_payment", payees: ["Newco BV"] });
    await pass();
    expect(await c.env.sql.all("SELECT target FROM guard_actions WHERE tenant_id = ? AND action = 'freeze_payee'", [A.id])).toEqual([{ target: "newco-bv" }]);
  });

  it("a role changed through the real function is found", async () => {
    await c.env.sql.run("INSERT INTO users (tenant_id, id, display_name, role, created_at) VALUES (?, 'u_vera', 'Vera', 'viewer', ?)", [A.id, c.clock.now.toISOString()]);
    await changeRole(c.env.sql, { tenantId: A.id, userId: "u_vera", role: "cfo", by: A.owner, caller: { kind: "session", principal: A.owner }, now: c.clock.now });
    const r = await pass();
    expect(r.report.tenants[0]!.findings.map((f) => f.id)).toContain(`control-change:${A.id}:people`);
  });

  it("a proposal an owner said no to stays away for the same alarm, and comes back for a new one", async () => {
    const waiting = () => c.env.sql.all<{ id: string }>("SELECT id FROM guard_proposals WHERE tenant_id = ? AND status = 'waiting'", [A.id]);
    await row("canary.tripped", "doc-1", {});
    await pass();
    const [p] = await waiting();
    const no = await undoGuard({ sql: c.env.sql }, A.id, p!.id, { kind: "passkey", tenant: A.id, person: A.owner, verified_at: c.clock.now.toISOString(), role: "owner" }, c.clock.now);
    expect(no.ok).toBe(true);
    c.clock.now = new Date(c.clock.now.getTime() + 5 * 60_000);
    await pass();
    expect(await waiting()).toEqual([]);
    // A cheap flag beside the old alarm is no new alarm.
    c.clock.now = new Date(c.clock.now.getTime() + 5 * 60_000);
    await row("document.injection_flagged", "doc-2", {});
    await pass();
    expect(await waiting()).toEqual([]);
    c.clock.now = new Date(c.clock.now.getTime() + 5 * 60_000);
    await row("canary.tripped", "doc-3", {});
    await pass();
    expect(await waiting()).toHaveLength(1);
  });
});
