// The two stops a signed policy change ends, each asked directly: the lift itself refuses what the executor's guard
// refuses before it (src/executors/policyChange.ts), so that neither line can go unnoticed. Refusals first. No network.
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { proposePolicyChange } from "../src/executors/policyChange.js";
import type { PasskeyProof } from "../src/guard/undo.js";
import { activeAlarmPause, ALARM_PAUSE_KEY, armAlarmPause, liftAlarmPause, liftAlarmPauseByOwner } from "../src/policy/alarmPause.js";
import { liftPersonStop, PERSON_STOP_KEY, personStopRef, setPersonStop, standingPersonStop } from "../src/policy/personStop.js";
import { approveSigned } from "./support/signedApproval.js";

const T0 = new Date(Math.floor(Date.now() / 1000) * 1000);
const stop = (db: DB) => setPersonStop(db, { id: `ps-${randomBytes(16).toString("hex")}`, by: "Olga Owner", by_id: "u_owner" }, T0).stop;
const askLift = (db: DB, key: string): string => proposePolicyChange(db, { changes: [{ key, to: "off" }], reason: "all clear" }, "human", T0).proposal_id;
function pause(db: DB): string {
  const r = armAlarmPause(db, { trigger: "pq-verify-disagreement", alarm_at: T0.toISOString(), finding: "f-1", reason: "test: the post-quantum verifiers disagreed", by: "purser-guard" }, T0);
  if (r.outcome !== "armed") throw new Error("the pause was not armed");
  return r.pause.id;
}

describe("a person's stop, lifted by a change", () => {
  it("stays when no approval passkey approved the change", () => {
    const db = openDb(":memory:"), s = stop(db), proposal_id = askLift(db, PERSON_STOP_KEY);
    expect(() => liftPersonStop(db, { ref: personStopRef(s), proposal_id }, T0)).toThrow(/only an approval passkey/);
    expect(standingPersonStop(db)?.id).toBe(s.id);
  });

  it("stays when the change was signed for another stop", () => {
    const db = openDb(":memory:"), s = stop(db), proposal_id = askLift(db, PERSON_STOP_KEY);
    approveSigned(db, proposal_id, T0);
    expect(() => liftPersonStop(db, { ref: personStopRef({ ...s, id: `ps-${"0".repeat(32)}` }), proposal_id }, T0)).toThrow(/signed for another stop/);
    expect(standingPersonStop(db)?.id).toBe(s.id);
    liftPersonStop(db, { ref: personStopRef(s), proposal_id }, T0);
    expect(standingPersonStop(db)).toBeNull();
  });

  it("is never set under an id that is not one", () => {
    const db = openDb(":memory:");
    expect(() => setPersonStop(db, { id: "ps-1", by: "Olga Owner", by_id: null }, T0)).toThrow(/not a stop's id/);
    expect(standingPersonStop(db)).toBeNull();
  });
});

describe("the alarm pause, lifted early", () => {
  it("stays when no passkey approved the change", () => {
    const db = openDb(":memory:"), pause_id = pause(db), proposal_id = askLift(db, ALARM_PAUSE_KEY);
    expect(() => liftAlarmPause(db, { pause_id, proposal_id }, T0)).toThrow(/only the owner's passkey/);
    expect(activeAlarmPause(db, T0)?.id).toBe(pause_id);
  });

  it("stays when the change was signed for another pause", () => {
    const db = openDb(":memory:"), pause_id = pause(db), proposal_id = askLift(db, ALARM_PAUSE_KEY);
    approveSigned(db, proposal_id, T0);
    expect(liftAlarmPause(db, { pause_id: `${pause_id}0`, proposal_id }, T0)).toBe(false);
    expect(activeAlarmPause(db, T0)?.id).toBe(pause_id);
    expect(liftAlarmPause(db, { pause_id, proposal_id }, T0)).toBe(true);
    expect(activeAlarmPause(db, T0)).toBeNull();
  });

  it("stays where the engine does not know its company, whatever the proof says", () => {
    const db = openDb(":memory:"), pause_id = pause(db);
    const proof = { kind: "passkey", person: "u_owner", role: "owner", verified_at: T0.toISOString() } as PasskeyProof;
    expect(liftAlarmPauseByOwner(db, { pause_id, proof, tenant: undefined }, T0)).toEqual({ ok: false, reason: "this engine does not know its company: nothing is lifted" });
    expect(activeAlarmPause(db, T0)?.id).toBe(pause_id);
  });

  it("is not armed by an alarm without a time", () => {
    const db = openDb(":memory:");
    expect(() => armAlarmPause(db, { trigger: "pq-verify-disagreement", alarm_at: "soon", finding: null, reason: "x", by: "purser-guard" }, T0)).toThrow("the alarm has no time");
    expect(activeAlarmPause(db, T0)).toBeNull();
  });
});
