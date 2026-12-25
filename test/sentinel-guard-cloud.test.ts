// Sentinel Guard in Purser Cloud (cloud/src/guard.ts): the cron pass reads each company's own rows and acts on that
// company only; its restrictions refuse the routes that approve, release or pay (never a policy change); the emergency
// stop is a waiting proposal, never pulled; undo is a signed-in owner's with a fresh passkey assertion; a missed canary is
// an integrity alarm; the guard's log chains. Refusals first. No network: no model key, no outbound.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { activeRestrictions, guardCron, guardGate, guardLogIntact, guardTables, tenantEvents } from "../cloud/src/guard.js";
import { onlyTightens } from "../src/policy/approvals.js";
import { recordSecurityEvent } from "../cloud/src/securityLog.js";
import { ASSERTION_ROUTES, SESSION_ONLY_ROUTES } from "../cloud/src/stepUp.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { CANARY_TENANT } from "../src/guard/canary.js";
import { stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant, B: TestTenant;
const at = (minutesAgo: number) => new Date(c.clock.now.getTime() - minutesAgo * 60_000);
let seq = 0;
async function auditRow(tenant: string, event: string, subject: string | null, payload: Record<string, unknown>, minutesAgo: number) {
  seq++;
  await c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, 'awx-executor', ?, ?, ?, ?, ?)",
    [tenant, seq, at(minutesAgo).toISOString(), event, subject, JSON.stringify(payload), "0".repeat(64), String(seq).padStart(64, "0")]);
}
async function payeeSwap(tenant: string) {
  await auditRow(tenant, "payee.change_requested", "chg-1", { vendor: "Bergtex GmbH" }, 50);
  await auditRow(tenant, "payee.changed", "chg-1", { vendor: "Bergtex GmbH" }, 40);
  await auditRow(tenant, "proposal.created", "P-SWAP", { vendor: "Bergtex GmbH", proposal_id: "P-SWAP", agent: "treasury" }, 30);
}
async function signatureBurst(tenant: string, n: number) {
  for (let i = 0; i < n; i++) await recordSecurityEvent(c.env.sql, { kind: "passkey.failure", tenant, actor: "u_x", ip: `203.0.113.${i + 1}`, route: "POST /v1/auth/login", status: 401, detail: { credential_id: "cred-stolen" } }, at(2 + i * 0.1));
}
const pass = () => guardCron({ sql: c.env.sql }, c.clock.now);

beforeEach(async () => {
  c = testCloud();
  A = await c.tenant("alpha");
  B = await c.tenant("bravo");
});
afterEach(() => c.close());

describe("one company's attack acts on that company only", () => {
  it("B's payee swap and signature burst hold B's payment, freeze B's payee and ask B for a step-up; A is untouched", async () => {
    await payeeSwap(B.id);
    await signatureBurst(B.id, 12);
    const r = await pass();
    expect(r.report.note).toMatch(/no API key/);
    const acted = r.report.tenants.filter((t) => t.done.length).map((t) => t.tenant);
    expect(acted).toEqual([B.id]);
    const rs = await activeRestrictions(c.env.sql, B.id);
    expect(rs.map((x) => [x.action, x.target]).sort()).toEqual([["freeze_payee", "bergtex-gmbh"], ["hold_payment", "P-SWAP"], ["require_step_up", B.id]]);
    expect(await activeRestrictions(c.env.sql, A.id)).toEqual([]);
    // Every guard row of B carries B's id; none of A's tables gained a row.
    expect((await c.env.sql.all<{ tenant_id: string }>("SELECT DISTINCT tenant_id FROM guard_actions")).map((x) => x.tenant_id)).toEqual([B.id]);
  });

  it("a company's events are read from its own rows only", async () => {
    await payeeSwap(B.id);
    await signatureBurst(B.id, 3);
    const ea = await tenantEvents(c.env.sql, A.id, c.clock.now);
    expect(ea.every((e) => e.tenant === A.id)).toBe(true);
    expect(ea.some((e) => e.kind === "payee.changed" || e.kind === "passkey.failure")).toBe(false);
  });

  it("the same proposal id in another company is not held there", async () => {
    await payeeSwap(B.id);
    await pass();
    const pays = { payees: ["Bergtex GmbH"] };
    expect(await guardGate(c.env.sql, B.id, { route: "approve", proposal: { id: "P-SWAP", kind: "invoice_payment", ...pays }, fresh: async () => true })).toEqual(expect.objectContaining({ status: 423, code: "guard_hold" }));
    expect(await guardGate(c.env.sql, A.id, { route: "approve", proposal: { id: "P-SWAP", kind: "invoice_payment", ...pays }, fresh: async () => true })).toBeNull();
  });
});

describe("the gate refuses, never gates a policy change that tightens, and holds one that loosens to the step-up", () => {
  beforeEach(async () => { await payeeSwap(B.id); await signatureBurst(B.id, 12); await pass(); });
  const pays = { payees: ["Bergtex GmbH"] };

  it("a held payment and a payment to a frozen payee are refused (423)", async () => {
    expect((await guardGate(c.env.sql, B.id, { route: "release", proposal: { id: "P-SWAP", kind: "invoice_payment", ...pays }, fresh: async () => true }))?.code).toBe("guard_hold");
    expect((await guardGate(c.env.sql, B.id, { route: "approve", proposal: { id: "P-OTHER", kind: "invoice_payment", ...pays }, fresh: async () => true }))?.code).toBe("guard_payee_frozen");
  });

  it("with the step-up the guard asked for, an approval needs a fresh passkey assertion", async () => {
    const elsewhere = { payees: ["Someone Else"] };
    expect((await guardGate(c.env.sql, B.id, { route: "approve", proposal: { id: "P-9", kind: "invoice_payment", ...elsewhere }, fresh: async () => false }))?.code).toBe("step_up_required");
    expect(await guardGate(c.env.sql, B.id, { route: "approve", proposal: { id: "P-9", kind: "invoice_payment", ...elsewhere }, fresh: async () => true })).toBeNull();
  });

  it("the CFO's emergency stop (a policy change that only tightens) is never gated, whatever the guard holds", async () => {
    expect(await guardGate(c.env.sql, B.id, { route: "approve", proposal: { id: "P-SWAP", kind: "policy_change", ...pays, loosens: false }, fresh: async () => false })).toBeNull();
    expect(await guardGate(c.env.sql, B.id, { route: "release", proposal: { id: "P-SWAP", kind: "policy_change", ...pays, loosens: false }, fresh: async () => false })).toBeNull();
    // The engine's reading: the stop on, a lower limit, tighten; lifting the stop or a higher limit loosens.
    const terms = (changes: { key: string; from: string; to: string }[]) => JSON.stringify({ kind: "policy_change", changes });
    expect(onlyTightens(terms([{ key: "freeze", from: "off", to: "on" }]))).toBe(true);
    expect(onlyTightens(terms([{ key: "cap.single_payment_eur", from: "5000.00", to: "1000.00" }]))).toBe(true);
    expect(onlyTightens(terms([{ key: "freeze", from: "on", to: "off" }]))).toBe(false);
    expect(onlyTightens(terms([{ key: "cap.single_payment_eur", from: "1000.00", to: "5000.00" }]))).toBe(false);
  });

  it("a policy change that loosens is held to the step-up the guard asked for (refused without a fresh passkey assertion, as an approval is)", async () => {
    expect((await guardGate(c.env.sql, B.id, { route: "approve", proposal: { id: "P-LOOSE", kind: "policy_change", ...pays, loosens: true }, fresh: async () => false }))).toEqual(expect.objectContaining({ status: 403, code: "step_up_required" }));
    expect((await guardGate(c.env.sql, B.id, { route: "release", proposal: { id: "P-LOOSE", kind: "policy_change", ...pays, loosens: true }, fresh: async () => false }))?.code).toBe("step_up_required");
    // Unknown whether it loosens: counted as loosening (fail closed).
    expect((await guardGate(c.env.sql, B.id, { route: "approve", proposal: { id: "P-LOOSE", kind: "policy_change", ...pays }, fresh: async () => false }))?.code).toBe("step_up_required");
    // With the fresh assertion it goes on; and the payment restrictions (a hold of this id, a frozen payee) do not name policy.
    expect(await guardGate(c.env.sql, B.id, { route: "approve", proposal: { id: "P-LOOSE", kind: "policy_change", ...pays, loosens: true }, fresh: async () => true })).toBeNull();
    expect(await guardGate(c.env.sql, B.id, { route: "approve", proposal: { id: "P-SWAP", kind: "policy_change", ...pays, loosens: true }, fresh: async () => true })).toBeNull();
    // A company without an active step-up: a loosening change goes on as before.
    expect(await guardGate(c.env.sql, A.id, { route: "approve", proposal: { id: "P-LOOSE", kind: "policy_change", ...pays, loosens: true }, fresh: async () => false })).toBeNull();
  });

  it("a paused paying agent stops the pay and batch routes", async () => {
    await c.env.sql.run("INSERT INTO guard_actions (tenant_id, id, at, action, target, finding, why, origin, status) VALUES (?, 'ga_p', ?, 'pause_agent', 'payer', 'f', 'w', 'detector', 'active')", [B.id, c.clock.now.toISOString()]);
    expect((await guardGate(c.env.sql, B.id, { route: "pay", fresh: async () => true }))?.code).toBe("guard_agent_paused");
    expect((await guardGate(c.env.sql, B.id, { route: "batch", fresh: async () => true }))?.code).toBe("guard_agent_paused");
  });

  it("the engine's approve, release, pay and batch routes all ask the gate", () => {
    const src = readFileSync("cloud/src/engine/routes.ts", "utf8");
    for (const r of ['guarded(c, e, "approve", { proposal: p })', 'guarded(c, e, "release", { proposal: rp })', 'guarded(c, e, "pay", { invoices: [inv.id] })', 'guarded(c, e, "batch", { invoices: b.invoice_ids })', "kit.guard(c, route, of.proposal)"]) expect(src).toContain(r);
  });
});

describe("the emergency stop is only proposed", () => {
  it("a PQ verifier disagreement writes a waiting proposal and pulls nothing", async () => {
    const t = new TenantDb(c.env.sql, B.id);
    await t.apply([t.insert("security_events", { id: "se_pq1", at: at(3).toISOString(), kind: "pq.verify_disagreement", actor: "purser", detail_json: "{}" })]);
    const r = await pass();
    expect(r.report.tenants.find((x) => x.tenant === B.id)!.proposals).toHaveLength(1);
    expect(await c.env.sql.all("SELECT kind, status FROM guard_proposals WHERE tenant_id = ?", [B.id])).toEqual([{ kind: "emergency_stop", status: "waiting" }]);
    // A second pass proposes it once only.
    await pass();
    expect(await c.env.sql.all("SELECT 1 FROM guard_proposals WHERE tenant_id = ?", [B.id])).toHaveLength(1);
    const src = readFileSync("cloud/src/guard.ts", "utf8");
    expect(src).not.toMatch(/emergencyStop\(|\/v1\/engine\/emergency-stop["'`],\s*\{/);
  });
});

describe("undo is a signed-in owner's, with a fresh passkey assertion", () => {
  const holdId = async () => (await c.env.sql.first<{ id: string }>("SELECT id FROM guard_actions WHERE tenant_id = ? AND action = 'hold_payment'", [B.id]))!.id;
  beforeEach(async () => { await payeeSwap(B.id); await pass(); });

  it("the route needs a passkey assertion and a session: it is on both step-up lists", () => {
    expect(ASSERTION_ROUTES.has("POST /v1/security/guard/{id}/undo")).toBe(true);
    expect(SESSION_ONLY_ROUTES.has("POST /v1/security/guard/{id}/undo")).toBe(true);
  });

  it("refused without a fresh assertion (the sign-in alone does not count), and refused to a key", async () => {
    const id = await holdId();
    const noUp = await c.req("POST", `/v1/security/guard/${id}/undo`, { key: B.session });
    expect(noUp.status).toBe(403);
    expect(noUp.json.code).toBe("step_up_required");
    const key = await c.req("POST", `/v1/security/guard/${id}/undo`, { key: B.key });
    expect(key.status).toBe(403);
    expect((await activeRestrictions(c.env.sql, B.id)).some((r) => r.id === id)).toBe(true);
  });

  it("another company's owner cannot undo it, even with a fresh passkey", async () => {
    const id = await holdId();
    const r = await c.req("POST", `/v1/security/guard/${id}/undo`, { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey) });
    expect(r.status).toBe(404);
    expect((await activeRestrictions(c.env.sql, B.id)).some((x) => x.id === id)).toBe(true);
  });

  it("with a fresh passkey assertion the owner undoes it: logged, chained, and a second undo is refused", async () => {
    const id = await holdId();
    const h = await stepUpHeaders(c, B.session, B.ownerPasskey);
    const r = await c.req("POST", `/v1/security/guard/${id}/undo`, { key: B.session, headers: h });
    expect(r.status).toBe(200);
    expect((await activeRestrictions(c.env.sql, B.id)).some((x) => x.id === id)).toBe(false);
    expect((await c.req("POST", `/v1/security/guard/${id}/undo`, { key: B.session, headers: h })).status).toBe(409);
    expect(await c.env.sql.first("SELECT 1 FROM guard_log WHERE tenant_id = ? AND kind = 'guard.undone'", [B.id])).toBeTruthy();
    expect(await guardLogIntact(c.env.sql, B.id)).toBe(true);
  });
});

describe("what the owner sees", () => {
  it("GET /v1/security/guard: the owner's own incidents, actions and proposals; a key is refused", async () => {
    await payeeSwap(B.id);
    await pass();
    const r = await c.req("GET", "/v1/security/guard", { key: B.session });
    expect(r.status).toBe(200);
    const g = r.json as unknown as { actions: { action: string }[]; incidents: unknown[]; model: string; triage: string; log_intact: boolean };
    expect(g.actions.map((a) => a.action)).toEqual(expect.arrayContaining(["hold_payment", "freeze_payee"]));
    expect(g.incidents.length).toBeGreaterThan(0);
    expect(g.model).toBe("claude-opus-5-5");
    expect(g.triage).toBe("off");
    expect(g.log_intact).toBe(true);
    const a = await c.req("GET", "/v1/security/guard", { key: A.session });
    expect((a.json as unknown as { actions: unknown[] }).actions).toEqual([]);
    expect((await c.req("GET", "/v1/security/guard", { key: B.key })).status).toBe(403);
  });

  it("the guard's log is a chain: a changed row breaks it", async () => {
    await payeeSwap(B.id);
    await pass();
    expect(await guardLogIntact(c.env.sql, B.id)).toBe(true);
    await c.env.sql.run("UPDATE guard_log SET why = 'nothing happened' WHERE tenant_id = ? AND seq = 1", [B.id]);
    expect(await guardLogIntact(c.env.sql, B.id)).toBe(false);
  });
});

describe("the daily canary", () => {
  it("runs once a day and is detected; an undetected one is an integrity alarm in the security log", async () => {
    const r = await pass();
    expect(r.canary?.detected).toBe(true);
    expect(r.drift).toEqual([]);
    expect((await pass()).canary).toBeNull();
    // A canary of an hour ago that went unseen: drift, and the platform's integrity alarm.
    await guardTables(c.env.sql);
    await c.env.sql.run("INSERT INTO guard_canaries (tenant_id, at, detected, note) VALUES (?, ?, 0, 'missed')", [CANARY_TENANT, new Date(c.clock.now.getTime() + 1000).toISOString()]);
    c.clock.now = new Date(c.clock.now.getTime() + 60_000);
    const d = await guardCron({ sql: c.env.sql }, c.clock.now);
    expect(d.drift.map((x) => x.kind)).toEqual(["guard-canary-missed"]);
    expect(await c.env.sql.all("SELECT kind FROM security_log WHERE actor = 'purser-guard' AND tenant_id IS NULL")).toEqual([{ kind: "integrity.alarm" }]);
    // Told once a day, not every five minutes.
    await guardCron({ sql: c.env.sql }, new Date(c.clock.now.getTime() + 300_000));
    expect(await c.env.sql.all("SELECT kind FROM security_log WHERE actor = 'purser-guard' AND tenant_id IS NULL")).toHaveLength(1);
    const g = await c.req("GET", "/v1/security/guard", { key: (await c.tenant("charlie")).session });
    expect((g.json as unknown as { canary: { drift: unknown[] } }).canary.drift).toHaveLength(1);
  });
});
