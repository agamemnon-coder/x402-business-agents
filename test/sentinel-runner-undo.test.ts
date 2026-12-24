// On the runner a guard restriction is one setting, and several findings may have switched it on in turn. When a person
// lifted each is read per action (src/guard/runner.ts recent). Breaks if a later lift is taken for the answer to an
// earlier action: the guard would then hold new evidence for answered, and a freeze that should come back would not.
import { describe, expect, it } from "vitest";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { executePolicyChange, proposePolicyChange } from "../src/executors/policyChange.js";
import { runDetectors } from "../src/guard/detectors.js";
import { freshActions, guardPass } from "../src/guard/guard.js";
import { playbook } from "../src/guard/plan.js";
import { runnerPort, RUNNER_TENANT } from "../src/guard/runner.js";
import { toGuardEvent, type GuardEvent, type PlannedAction } from "../src/guard/types.js";
import { recordsForToday } from "../src/guard/watch/port.js";
import { decide } from "../src/policy/approvals.js";
import { guardKeys, setPayeeFreeze } from "../src/policy/guardHold.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";

const T = (hm: string) => new Date(`2026-12-22T${hm}:00.000Z`), KEY = guardKeys.freeze("kade"), DAY_AGO = T("00:00").toISOString();
const on = (db: DB) => (db.prepare("SELECT value FROM settings WHERE key = ?").get(KEY) as { value: string } | undefined)?.value;
const freeze = (finding: string): PlannedAction => ({ action: "freeze_payee", tenant: RUNNER_TENANT, target: "kade", finding, why: "test", from: "detector" });
/** The CFO's signed policy change: the only way a restriction comes off here. */
function lift(db: DB, at: Date): void {
  const p = proposePolicyChange(db, { changes: [{ key: KEY, to: "off" }], reason: "the CFO lifts the freeze", proposedBy: "owner-ann" }, "human", at);
  decide(db, { proposalId: p.proposal_id, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, at);
  executePolicyChange(db, p.proposal_id, at);
}
const recent = async (db: DB, at: Date) => (await runnerPort(db, { now: () => at }).recent(RUNNER_TENANT, DAY_AGO)).filter((r) => r.action === "freeze_payee").map((r) => [r.finding, r.status, r.undone_at ?? null]);

describe("when a person lifted each of the guard's restrictions", () => {
  it("a second lift does not move the time of the first", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    await runnerPort(db, { now: () => T("09:00") }).freezePayee(RUNNER_TENANT, "kade", freeze("first"));
    lift(db, T("10:00"));
    expect(await recent(db, T("10:01"))).toEqual([["first", "undone", T("10:00").toISOString()]]);
    await runnerPort(db, { now: () => T("11:00") }).freezePayee(RUNNER_TENANT, "kade", freeze("second"));
    expect(await recent(db, T("11:01"))).toEqual([["first", "undone", T("10:00").toISOString()], ["second", "active", null]]);
    lift(db, T("12:00"));
    expect(await recent(db, T("12:01"))).toEqual([["first", "undone", T("10:00").toISOString()], ["second", "undone", T("12:00").toISOString()]]);
  });
  it("a hold lifted in the engine, and a lift in the same millisecond, answer the action they came after", async () => {
    const db = permitTypedApprovals(openDb(":memory:")), port = (hm: string) => runnerPort(db, { now: () => T(hm) }), hold: PlannedAction = { ...freeze("first"), action: "hold_payment", target: "P-1" };
    await port("09:00").holdPayment(RUNNER_TENANT, "P-1", hold); audit(db, "human", "guard.hold_lifted", "P-1", { by: "u_1" }, T("09:00"));
    await port("11:00").holdPayment(RUNNER_TENANT, "P-1", { ...hold, finding: "second" }); audit(db, "human", "guard.hold_lifted", "P-1", { by: "u_1" }, T("12:00"));
    db.prepare("UPDATE settings SET value = 'off', updated_at = ? WHERE key = ?").run(T("12:00").toISOString(), guardKeys.hold("P-1"));
    expect((await port("12:01").recent(RUNNER_TENANT, DAY_AGO)).map((r) => [r.finding, r.undone_at])).toEqual([["first", T("09:00").toISOString()], ["second", T("12:00").toISOString()]]);
  });
  it("a freeze a person laid again after the lift stands: the guard's own action reads as standing, and nothing is frozen twice", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    await runnerPort(db, { now: () => T("09:00") }).freezePayee(RUNNER_TENANT, "kade", freeze("first"));
    lift(db, T("10:00"));
    setPayeeFreeze(db, { payee: "kade", on: true, by: "u_1" }, T("10:30"));
    expect(on(db)).toBe("on"); expect(await recent(db, T("10:31"))).toEqual([["first", "active", null]]);
  });
  it("a lift the audit log does not know of still counts, at the setting's own time", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    await runnerPort(db, { now: () => T("09:00") }).freezePayee(RUNNER_TENANT, "kade", freeze("first"));
    db.prepare("UPDATE settings SET value = 'off', updated_at = ? WHERE key = ?").run(T("10:00").toISOString(), KEY);
    expect(await recent(db, T("10:01"))).toEqual([["first", "undone", T("10:00").toISOString()]]);
  });
  it("a lift of another payee, a policy change to on, and a payee freed on the page: only the last answers", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    await runnerPort(db, { now: () => T("09:00") }).freezePayee(RUNNER_TENANT, "kade", freeze("first"));
    audit(db, "human", "policy.changed", guardKeys.freeze("molen"), { key: guardKeys.freeze("molen"), from: "on", to: "off" }, T("09:10"));
    audit(db, "human", "policy.changed", KEY, { key: KEY, from: "off", to: "on" }, T("09:20"));
    expect(await recent(db, T("09:30"))).toEqual([["first", "active", null]]);
    setPayeeFreeze(db, { payee: "kade", on: false, by: "u_1" }, T("10:00"));
    expect(await recent(db, T("10:01"))).toEqual([["first", "undone", T("10:00").toISOString()]]);
  });
  it("new evidence between the two lifts still asks for a freeze: the first lift answered only what there was then", async () => {
    const db = permitTypedApprovals(openDb(":memory:")), ev = (id: string, hm: string, kind: string, more: Record<string, unknown>): GuardEvent => toGuardEvent({ id, tenant: RUNNER_TENANT, at: T(hm).toISOString(), source: "audit", kind, ...more })!;
    const port = (hm: string) => runnerPort(db, { now: () => T(hm) }), first = [ev("1a", "08:50", "payee.changed", { payee: "kade" }), ev("1b", "08:55", "proposal.created", { proposal: "P-1", payee: "kade" })];
    await guardPass(port("09:00"), first, T("09:00")); expect(on(db)).toBe("on");
    lift(db, T("10:00")); await guardPass(port("10:05"), first, T("10:05")); expect(on(db)).toBe("off"); // answered
    await port("11:00").freezePayee(RUNNER_TENANT, "kade", freeze("new-payee:t_runner:watch:P-9"));
    const events = [...first, ev("2a", "11:10", "payee.changed", { payee: "kade" }), ev("2b", "11:15", "proposal.created", { proposal: "P-2", payee: "kade" })];
    lift(db, T("12:00")); // the watch's freeze, which the detectors' plan is not compared with
    const findings = runDetectors(events, T("12:05")), planned = playbook(findings).filter((a) => a.action === "freeze_payee"), records = recordsForToday(await port("12:05").recent(RUNNER_TENANT, DAY_AGO));
    expect(freshActions(planned, records, findings, events, T("12:05")).fresh.map((a) => a.target)).toEqual(["kade"]);
    // Lifted after that evidence as the detectors' own freeze, it is answered.
    await guardPass(port("12:10"), [...events, ev("3b", "12:07", "proposal.created", { proposal: "P-3", payee: "kade" })], T("12:10")); expect(on(db)).toBe("on");
    lift(db, T("13:00")); expect(freshActions(planned, recordsForToday(await port("13:05").recent(RUNNER_TENANT, DAY_AGO)), findings, events, T("13:05")).fresh).toEqual([]);
  });
});
