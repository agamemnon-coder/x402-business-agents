// A "no" to a proposed emergency stop answers what that proposal was made on, and nothing else (24 Dec, review of the
// proposal rule; src/guard/guard.ts, cloud/src/guard.ts, src/guard/runner.ts). An alarm that came between the proposal
// and the "no", or whose row arrived late, is proposed; the same alarm is never asked twice.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { guardCron, undoGuard } from "../cloud/src/guard.js";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { proposeFor } from "../src/guard/plan.js";
import { runDetectors } from "../src/guard/detectors.js";
import { runnerGuardPass } from "../src/guard/runner.js";
import { GuardEvent } from "../src/guard/types.js";
import { addPerson, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const NOW = new Date("2026-12-24T12:00:00.000Z");

describe("in Purser Cloud", () => {
  let c: TestCloud, A: TestTenant, n = 0;
  const seconds = (s: number) => { c.clock.now = new Date(c.clock.now.getTime() + s * 1000); };
  const row = (event: string, subject: string, payload: Record<string, unknown> = {}, ago = 0) => c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, 'x', ?, ?, ?, ?, ?)",
    [A.id, ++n, new Date(c.clock.now.getTime() - ago * 1000).toISOString(), event, subject, JSON.stringify(payload), "0".repeat(64), String(n).padStart(64, "0")]);
  const pass = () => guardCron({ sql: c.env.sql }, c.clock.now);
  const waiting = () => c.env.sql.all<{ id: string; why: string }>("SELECT id, why FROM guard_proposals WHERE tenant_id = ? AND status = 'waiting'", [A.id]);
  const no = (id: string, person = A.owner) => undoGuard({ sql: c.env.sql }, A.id, id, { kind: "passkey", tenant: A.id, person, verified_at: c.clock.now.toISOString(), role: "owner" }, c.clock.now);
  beforeEach(async () => { c = testCloud(); n = 0; A = await c.tenant("alpha"); });
  afterEach(() => c.close());

  it("an alarm of another kind between the proposal and the no is proposed; then it is not asked again", async () => {
    await row("canary.tripped", "doc-1", {}, 30);
    await pass();
    seconds(30);
    await row("tamper.alarm", "chain");
    seconds(30);
    expect((await no((await waiting())[0]!.id)).ok).toBe(true);
    seconds(240);
    await pass();
    const [p] = await waiting();
    expect(p?.why).toMatch(/tamper alarm/);
    await no(p!.id);
    seconds(300);
    await pass();
    expect(await waiting()).toEqual([]);
  });
  it("a second canary trip between the proposal and the no is proposed, though the finding is the same one", async () => {
    await row("canary.tripped", "doc-1", {}, 30);
    await pass();
    seconds(30);
    await row("canary.tripped", "doc-2");
    seconds(30);
    await no((await waiting())[0]!.id);
    seconds(240);
    await pass();
    expect(await waiting()).toHaveLength(1);
  });
  it("an alarm whose row arrives after the no, with a time before the proposal, is proposed", async () => {
    await row("canary.tripped", "doc-1", {}, 30);
    await pass();
    seconds(60);
    await no((await waiting())[0]!.id);
    await row("canary.tripped", "doc-0", {}, 600);
    seconds(240);
    await pass();
    expect(await waiting()).toHaveLength(1);
  });
  it("a proposal names every alarm it is made on", async () => {
    await row("canary.tripped", "doc-1", {}, 30);
    await row("tamper.alarm", "chain", {}, 20);
    await pass();
    const [p] = await waiting();
    expect(p!.why).toMatch(/canary account tripped/);
    expect(p!.why).toMatch(/tamper alarm/);
  });
  it("the person a possible takeover is about does not say no to the stop while another owner can look", async () => {
    const B = await addPerson(c, "alpha", A.session, "owner", "Bo");
    seconds(10 * 86_400);
    await c.env.sql.run("INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, 'se_rec', ?, 'recovery.completed', ?, ?)", [A.id, new Date(c.clock.now.getTime() - 3_600_000).toISOString(), A.owner, JSON.stringify({ owner: A.owner })]);
    await row("payee.changed", "c1", { vendor: "Bakker BV" }, 1800);
    await row("canary.tripped", "doc-1", {}, 30);
    await pass();
    const [p] = await waiting();
    expect(await no(p!.id)).toMatchObject({ ok: false, code: "needs_another" });
    expect(await waiting()).toHaveLength(1);
    expect(await no(p!.id, B.id)).toMatchObject({ ok: true });
  });
});

describe("on the runner", () => {
  let db: DB;
  const later = (min: number) => new Date(NOW.getTime() + min * 60_000);
  const pass = (min: number) => runnerGuardPass(db, { now: later(min), run: null });
  const pending = () => (db.prepare("SELECT proposal_id AS id FROM proposals WHERE kind = 'policy_change' AND created_by = 'purser-guard' AND status = 'PENDING_APPROVAL'").all() as { id: string }[]).map((r) => r.id);
  const no = (id: string, min: number) => { db.prepare("UPDATE proposals SET status = 'REJECTED' WHERE proposal_id = ?").run(id); audit(db, "human", "proposal.rejected", id, {}, later(min)); };
  beforeEach(() => { db = openDb(":memory:"); });
  afterEach(() => { db.close(); });

  it("the same alarm is not asked twice; one between the proposal and the no is, and so is one with an earlier time", async () => {
    audit(db, "system", "pq.verify_disagreement", null, { alg: "ml-dsa-65" }, later(-1));
    await pass(0);
    const [first] = pending();
    audit(db, "system", "pq.verify_disagreement", null, { alg: "ml-dsa-65" }, later(0.5));
    no(first!, 1);
    await pass(5);
    const [second] = pending();
    expect(second).toBeTruthy();
    no(second!, 6);
    await pass(10);
    expect(pending()).toEqual([]);
    audit(db, "system", "csprng.health_failed", null, { code: "all_zero" }, later(-10));
    await pass(15);
    expect(pending()).toHaveLength(1);
  });
});

it("what a proposal is made on is the alarm, not the cheap flags beside it", () => {
  const ev = (id: string, kind: string) => GuardEvent.parse({ id, tenant: "t_a", at: NOW.toISOString(), source: "audit", kind });
  const [p] = proposeFor(runDetectors([ev("audit:1", "canary.tripped"), ev("audit:2", "document.injection_flagged"), ev("audit:3", "tamper.alarm")], NOW));
  expect([...p!.alarms].sort()).toEqual(["audit:1", "audit:3"]);
});
