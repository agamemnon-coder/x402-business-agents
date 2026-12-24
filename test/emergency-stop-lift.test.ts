// A signed lift ends the emergency stop it was signed for, never a later one (24 Dec 2026): the terms of a lift said only
// "freeze: on to off", so a second lift signed for the first stop ended the next one too. Now they name the stop
// (src/policy/emergencyStop.ts emergencyStopRef), as a person's stop already did (test/person-stop.test.ts).
// Breaks if a lift signed before a new stop ends it, if one that names no stop runs, or if the honest lift is refused.
import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { executePolicyChange, proposePolicyChange } from "../src/executors/policyChange.js";
import { createProposal, decide } from "../src/policy/approvals.js";
import { emergencyStopRef } from "../src/policy/emergencyStop.js";
import { frozen } from "../src/policy/rules.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";

const T0 = new Date("2026-12-24T10:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const world = (): DB => permitTypedApprovals(openDb(":memory:"));
const change = (db: DB, to: "on" | "off", min: number) => proposePolicyChange(db, { changes: [{ key: "freeze", to }], reason: `stop ${to}` }, "human", at(min)).proposal_id;
const row = (db: DB, id: string) => db.prepare("SELECT status, terms_sha256, terms_json FROM proposals WHERE proposal_id = ?").get(id) as { status: string; terms_sha256: string; terms_json: string };
const sign = (db: DB, id: string, min: number) => decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: row(db, id).terms_sha256.slice(0, 8), approver: "max", method: "cli" }, at(min));
const run = (db: DB, id: string, min: number) => { sign(db, id, min); executePolicyChange(db, id, at(min)); };

describe("lifting the emergency stop", () => {
  it("names the stop by its proposal and time, and ends exactly that one", () => {
    const db = world();
    const stop = change(db, "on", 0);
    run(db, stop, 1);
    expect(emergencyStopRef(db)).toBe(`${stop}@${at(1).toISOString()}`);
    const lift = change(db, "off", 2);
    expect(JSON.parse(row(db, lift).terms_json)).toMatchObject({ lifts_stop: `${stop}@${at(1).toISOString()}` });
    run(db, lift, 3);
    expect(frozen(db)).toBe(false);
    expect(emergencyStopRef(db)).toBeNull();
  });

  it("a second lift, signed for the first stop, does not end the next stop: closed when the new one is pulled", () => {
    const db = world();
    run(db, change(db, "on", 0), 1);
    const first = change(db, "off", 2), second = change(db, "off", 3), waiting = change(db, "off", 3);
    sign(db, second, 4);
    run(db, first, 5);
    run(db, change(db, "on", 6), 7);
    expect([row(db, second).status, row(db, waiting).status]).toEqual(["NEEDS_REAPPROVAL", "NEEDS_REAPPROVAL"]);
    expect(() => executePolicyChange(db, second, at(8))).toThrow();
    expect(() => sign(db, waiting, 8)).toThrow();
    expect(frozen(db)).toBe(true);
    // Asked again for this stop, it is lifted.
    run(db, change(db, "off", 9), 10);
    expect(frozen(db)).toBe(false);
  });

  it("the execution itself refuses a lift of another stop, or one that names none (filed before 24 December)", () => {
    const db = world();
    run(db, change(db, "on", 0), 1);
    const named = JSON.parse(row(db, change(db, "off", 2)).terms_json) as Record<string, unknown>;
    for (const [id, lifts_stop] of [["P-901", undefined], ["P-902", "P-1@2026-12-01T00:00:00.000Z"]] as const) {
      const terms = { ...named, proposal_id: id, ...(lifts_stop ? { lifts_stop } : {}) } as Record<string, unknown>;
      if (!lifts_stop) delete terms.lifts_stop;
      createProposal(db, { terms: terms as never, createdBy: "human" }, at(3));
      sign(db, id, 4);
      expect(() => executePolicyChange(db, id, at(5))).toThrow(/ask for the lift again/);
    }
    expect(frozen(db)).toBe(true);
  });

  it("pulling the stop closes no other waiting policy change", () => {
    const db = world();
    const other = proposePolicyChange(db, { changes: [{ key: "stop.sourcing", to: "on" }], reason: "pause buying" }, "human", T0).proposal_id;
    run(db, change(db, "on", 1), 2);
    expect(row(db, other).status).toBe("PENDING_APPROVAL");
  });
});
