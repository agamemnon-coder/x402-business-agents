// A signed lift ends the emergency stop it was signed for, never a later one (24 Dec 2026): the terms of a lift said only
// "freeze: on to off", so a second lift signed for the first stop ended the next one too. Now they name the stop
// (src/policy/emergencyStop.ts emergencyStopRef), as a person's stop already did (test/person-stop.test.ts).
// Breaks if a lift signed before a new stop ends it, if one that names no stop runs, or if the honest lift is refused.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { executePolicyChange, proposePolicyChange } from "../src/executors/policyChange.js";
import { createProposal, decide } from "../src/policy/approvals.js";
import { emergencyStopRef } from "../src/policy/emergencyStop.js";
import { frozen, paused } from "../src/policy/rules.js";
import { stopped, velocityObserve } from "../src/policy/velocity.js";
import { describeTerms, stopsLifted } from "../src/approve/client.js";
import { executePauseChange, type PauseChain } from "../src/policy/pause.js";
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

/** One purchase far over the hour's limit: the agent is stopped by code. */
const trip = (db: DB, min: number) => expect(velocityObserve(db, "sourcing", 50_000_000, true, at(min))).toMatch(/velocity_exceeded/);
const lift = (db: DB, key: string, min: number) => proposePolicyChange(db, { changes: [{ key, to: "off" }], reason: "looked into" }, "human", at(min)).proposal_id;
const chain: PauseChain = { revoke: () => Promise.resolve({ tx: "0x1", credential_hash: "0xa" }), resume: () => Promise.resolve({ tx: "0x2", credential_hash: "0xb", spent_before: "0.00" }) };

describe("lifting one agent's stop or pause", () => {
  beforeAll(() => { process.env.KIT11_AGENTS = "on"; });
  afterAll(() => { delete process.env.KIT11_AGENTS; });

  it("a lift signed for one automatic stop does not end the next one; asked for again, it does", () => {
    const db = world();
    trip(db, 0);
    const first = lift(db, "stop.sourcing", 1), old = lift(db, "stop.sourcing", 1);
    expect(JSON.parse(row(db, first).terms_json)).toMatchObject({ lifts_agent_stops: { "stop.sourcing": `velocity@${at(0).toISOString()}` } });
    sign(db, old, 2);
    // Ended by hand (the first lift's own run would close the other), then tripped again.
    db.prepare("UPDATE settings SET value = 'off' WHERE key = 'stop.sourcing'").run();
    trip(db, 5);
    expect(() => executePolicyChange(db, old, at(6))).toThrow(/ask for the lift again/);
    expect(stopped(db, "sourcing")).toBe(true);
    run(db, lift(db, "stop.sourcing", 7), 8);
    expect(stopped(db, "sourcing")).toBe(false);
  });

  it("a lift that names no agent stop (filed before 24 December) is refused", () => {
    const db = world();
    trip(db, 0);
    const t = JSON.parse(row(db, lift(db, "stop.sourcing", 1)).terms_json) as Record<string, unknown>;
    delete t.lifts_agent_stops;
    createProposal(db, { terms: { ...t, proposal_id: "P-901" } as never, createdBy: "human" }, at(1));
    expect(() => run(db, "P-901", 2)).toThrow(/ask for the lift again/);
    expect(stopped(db, "sourcing")).toBe(true);
  });

  it("the second lift of the same stop is closed when the first ran, another agent's is not", () => {
    const db = world();
    trip(db, 0);
    run(db, proposePolicyChange(db, { changes: [{ key: "stop.support", to: "on" }], reason: "x" }, "human", at(1)).proposal_id, 1);
    const first = lift(db, "stop.sourcing", 2), second = lift(db, "stop.sourcing", 2), other = lift(db, "stop.support", 2);
    run(db, first, 3);
    expect([row(db, second).status, row(db, other).status]).toEqual(["NEEDS_REAPPROVAL", "PENDING_APPROVAL"]);
  });

  it("a resume signed for one pause does not end the next one, and lifts no emergency stop it was not signed for", async () => {
    const db = world(), pause = async (min: number) => { const id = proposePolicyChange(db, { changes: [{ key: "pause.support", to: "on" }], reason: "x" }, "human", at(min)).proposal_id; sign(db, id, min); await executePauseChange(db, id, chain, at(min)); };
    await pause(0);
    const old = lift(db, "pause.support", 1);
    sign(db, old, 2);
    db.prepare("UPDATE settings SET value = 'off' WHERE key = 'pause.support'").run();
    await pause(5);
    await expect(executePauseChange(db, old, chain, at(6))).rejects.toThrow();
    expect(paused(db, "support")).toBe(true);
    // The emergency stop's lift rides along with a resume: checked there as it is alone.
    run(db, change(db, "on", 7), 8);
    const both = proposePolicyChange(db, { changes: [{ key: "pause.support", to: "off" }, { key: "freeze", to: "off" }], reason: "x" }, "human", at(9));
    const t = { ...JSON.parse(both.terms_json) as Record<string, unknown>, proposal_id: "P-902", lifts_stop: "P-1@2026-12-01T00:00:00.000Z" };
    createProposal(db, { terms: t as never, createdBy: "human" }, at(9));
    sign(db, "P-902", 10);
    await expect(executePauseChange(db, "P-902", chain, at(11))).rejects.toThrow(/emergency stop that is on now/);
    expect([frozen(db), paused(db, "support")]).toEqual([true, true]);
    // Honest: signed for this pause and this stop.
    sign(db, both.proposal_id, 12);
    await executePauseChange(db, both.proposal_id, chain, at(13));
    expect([frozen(db), paused(db, "support")]).toEqual([false, false]);
  });
});

describe("a stop set while a resume runs on the chain", () => {
  it("is not the one signed for: nothing is switched off, and the agent stays paused", async () => {
    process.env.KIT11_AGENTS = "on";
    const db = world(), p = proposePolicyChange(db, { changes: [{ key: "pause.sourcing", to: "on" }], reason: "x" }, "human", at(0)).proposal_id;
    sign(db, p, 0);
    await executePauseChange(db, p, chain, at(0));
    trip(db, 1);
    const both = proposePolicyChange(db, { changes: [{ key: "pause.sourcing", to: "off" }, { key: "stop.sourcing", to: "off" }], reason: "x" }, "human", at(2)).proposal_id;
    sign(db, both, 3);
    const slow: PauseChain = { ...chain, resume: (a) => { db.prepare("UPDATE settings SET updated_at = ? WHERE key = 'stop.sourcing'").run(at(4).toISOString()); return chain.resume(a); } };
    await expect(executePauseChange(db, both, slow, at(4))).rejects.toThrow(/ask for the lift again/);
    delete process.env.KIT11_AGENTS;
    expect([paused(db, "sourcing"), stopped(db, "sourcing"), row(db, both).status]).toEqual([true, true, "FAILED"]);
  });
});

describe("what the person signing a lift reads", () => {
  it("which stop it ends and since when, in English and Dutch", () => {
    const db = world();
    const pull = change(db, "on", 0);
    run(db, pull, 1);
    trip(db, 2);
    const t = JSON.parse(proposePolicyChange(db, { changes: [{ key: "freeze", to: "off" }, { key: "stop.sourcing", to: "off" }], reason: "x" }, "human", at(3)).terms_json) as Record<string, unknown>;
    expect(describeTerms(t, {}).rows).toEqual(expect.arrayContaining([
      ["Ends only this stop", expect.stringMatching(new RegExp(`emergency stop.*: signed as ${pull}, 24 Dec 2026, 10:01 UTC$`, "i"))],
      ["Ends only this stop", expect.stringMatching(/^Sourcing agent.*: stopped automatically, 24 Dec 2026, 10:02 UTC$/)],
    ]));
    expect(stopsLifted(t, "nl").map(([k, v]) => `${k}: ${v}`)).toEqual([
      expect.stringMatching(new RegExp(`^Heft alleen deze stop op: .*: getekend als ${pull}, 24 dec 2026, 10:01 UTC$`)),
      expect.stringMatching(/^Heft alleen deze stop op: .*: automatisch gestopt, 24 dec 2026, 10:02 UTC$/),
    ]);
  });

  it("says so when the lift names no stop, and adds nothing to a change that lifts none", () => {
    const c = (key: string, from: string, to: string) => ({ kind: "policy_change", reason: "x", changes: [{ key, label: "Emergency stop", from, to }] });
    expect(stopsLifted(c("freeze", "on", "off"))).toEqual([["Ends only this stop", "Emergency stop: not named, so this lift will be refused"]]);
    expect(stopsLifted(c("freeze", "off", "on"))).toEqual([]);
    expect(stopsLifted(c("eur_floor", "1.00", "2.00"))).toEqual([]);
  });
});
