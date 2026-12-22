// "Stop all payments" by a person (22 Dec 2026; src/policy/personStop.ts, docs/security/person-stop.md): set at once with
// a session, asked wherever the emergency stop is asked, lifted only by an approval passkey over exactly that stop.
// Refusals first, as CLAUDE.md asks of the money path. No network.
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { proposeInvoicePayment, seedTreasury } from "../src/agents/euroBill.js";
import { parseInvoiceFallback } from "../src/agents/invoice.js";
import { verifyAuditChain } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { fxHoldReason } from "../src/executors/fxConversion.js";
import { executeInvoicePayment, holdReason as invoiceHoldReason } from "../src/executors/invoicePayment.js";
import { executePolicyChange, proposePolicyChange } from "../src/executors/policyChange.js";
import { holdReason as supplierHoldReason } from "../src/executors/supplierPayment.js";
import { health } from "../src/ops/health.js";
import { bankFileHoldReason } from "../src/payouts/bankFile.js";
import { decide } from "../src/policy/approvals.js";
import { activeAlarmPause, armAlarmPause } from "../src/policy/alarmPause.js";
import { policyAllowsCard } from "../src/policy/cards.js";
import { railStop, STOP_KEY } from "../src/policy/emergencyStop.js";
import { reserveSpend, stopRefusal } from "../src/policy/holds.js";
import { loosens } from "../src/policy/loosens.js";
import { keepPersonStop, PERSON_STOP_KEY, personStopRef, setPersonStop, standingPersonStop } from "../src/policy/personStop.js";
import { capRefusal, frozen, halt, policyValue } from "../src/policy/rules.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { approveSigned } from "./support/signedApproval.js";

const T0 = new Date(Math.floor(Date.now() / 1000) * 1000);
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);
const id = () => `ps-${randomBytes(16).toString("hex")}`;
const stop = (db: DB, now = T0) => setPersonStop(db, { id: id(), by: "Olga Owner", by_id: "u_owner" }, now).stop;
const askLift = (db: DB, now = T0) => proposePolicyChange(db, { changes: [{ key: PERSON_STOP_KEY, to: "off" }], reason: "all clear" }, "human", now);

function askers(db: DB, now: Date): Record<string, string | null> {
  return {
    halt: halt(db, now) ? "halted" : null,
    "an agent's Metal payment": capRefusal(db, "support", 100, now),
    "an agent's card purchase": reserveSpend(db, { agent: "sourcing", rail: "card", cents: 100, ref: `card-${now.getTime()}`, now }),
    "a reserved payment resumed": stopRefusal(db, "sourcing", "card", undefined, now),
    "the invoice payment executor": invoiceHoldReason(db, { beneficiary_name: "Bergtex Textil GmbH" } as never, now),
    "the supplier payment executor": supplierHoldReason(db, { beneficiary_name: "Bergtex Textil GmbH" } as never, now),
    "the FX conversion": fxHoldReason(db, { buy_currency: "USD", sell_currency: "EUR" }, now),
    "the bank file": bankFileHoldReason(db, { creditor: { name: "Bergtex Textil GmbH" } } as never, now),
    "the rail": railStop(db, () => now)("transfer", `req-${now.getTime()}`),
    "a card's policy": policyAllowsCard(db, "sourcing", now) ? null : "not allowed",
  };
}

describe("starting again, refused", () => {
  it("without an approval passkey: a typed hash, code, or a proposal nobody signed", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const s = stop(db);
    const lift = askLift(db);
    expect(() => executePolicyChange(db, lift.proposal_id, T0)).toThrow();
    // No passkey enrolled: decide() accepts a typed hash prefix; the lift refuses it all the same.
    decide(db, { proposalId: lift.proposal_id, decision: "APPROVED", typedPrefix: lift.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, T0);
    expect(() => executePolicyChange(db, lift.proposal_id, T0)).toThrow(/only an approval passkey approves that/);
    expect(standingPersonStop(db)).toEqual(s);
    expect(() => proposePolicyChange(db, { changes: [{ key: PERSON_STOP_KEY, to: "on" }], reason: "x" }, "purser-guard", T0)).toThrow(/must be one of off/);
    expect(loosens({ key: PERSON_STOP_KEY, from: personStopRef(s), to: "off" })).toBe(true);
    expect(() => askLift(permitTypedApprovals(openDb(":memory:")))).toThrow(/no change/);
  });

  it("with a signature for another stop, or one used before", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const first = stop(db);
    const early = askLift(db), used = askLift(db);
    approveSigned(db, early.proposal_id, T0);
    approveSigned(db, used.proposal_id, T0);
    executePolicyChange(db, used.proposal_id, T0);
    expect(standingPersonStop(db)).toBeNull();
    // A newer stop: neither the signature kept from the first one nor the used one lifts it.
    const second = stop(db, at(1));
    expect(second.id).not.toBe(first.id);
    expect(() => executePolicyChange(db, early.proposal_id, at(1))).toThrow(/is now ps-.*, not ps-/);
    expect(() => executePolicyChange(db, used.proposal_id, at(1))).toThrow();
    expect(standingPersonStop(db)?.id).toBe(second.id);
  });
});

describe("while it stands", () => {
  it("every asker of the emergency stop refuses, without the person's name; the CFO's stop and the alarm pause are other stops", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    stop(db);
    for (const [name, why] of Object.entries(askers(db, at(1)))) {
      expect(why, name).not.toBeNull();
      expect(why, name).not.toMatch(/Olga|u_owner/);
      if (!["halt", "a card's policy"].includes(name)) expect(why, name).toMatch(/^stopped_by_person: /);
    }
    expect(frozen(db)).toBe(false);
    expect(policyValue(db, STOP_KEY)).toBe("off");
    expect(activeAlarmPause(db, at(1))).toBeNull();
    expect(health(db, at(1)).alerts.map((a) => a.code)).toContain("person_stop");
    // Lifting it leaves the other two as they are.
    armAlarmPause(db, { trigger: "csprng-failure", alarm_at: T0.toISOString(), finding: "f", reason: "test", by: "purser-guard" }, T0);
    const lift = askLift(db);
    approveSigned(db, lift.proposal_id, T0);
    executePolicyChange(db, lift.proposal_id, T0);
    expect(halt(db, at(1))).toMatchObject({ by: "alarm_pause" });
    expect(verifyAuditChain(db).ok).toBe(true);
  });

  it("has no end of its own, and stopping twice is one stop", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const s = stop(db);
    expect(setPersonStop(db, { id: id(), by: "Carla CFO", by_id: "u_cfo" }, at(5))).toEqual({ stop: s, already: true });
    expect(halt(db, at(60 * 24 * 365))).toMatchObject({ by: "person" });
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'person_stop.set'").get()).toEqual({ n: 1 });
  });

  it("an approved payment that comes due makes no create at the bank; starting again pays nothing by itself, and nothing whose approval ran out", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: T0 });
    try {
      const db = permitTypedApprovals(openDb(":memory:")), awx = new FakeAirwallex();
      await seedTreasury(db, awx, awx);
      const bill = readFileSync("fixtures/bergtex-invoice-BTX-2026-11.txt", "utf8");
      const out = await proposeInvoicePayment(db, awx, parseInvoiceFallback(bill), bill, T0);
      if (out.kind !== "proposed") throw new Error(out.reason);
      const pid = out.proposal.proposal_id;
      approveSigned(db, pid, T0);
      stop(db, at(1));
      vi.setSystemTime(at(2));
      await expect(executeInvoicePayment(db, awx, awx, pid, () => at(2))).rejects.toThrow(/stopped_by_person/);
      expect(awx.calls.filter((c) => /^create(Conversion|Transfer|PayoutTransfer)/.test(c))).toEqual([]);
      const late = new Date(Date.parse((JSON.parse(out.proposal.terms_json) as { expires_at: string }).expires_at) + 60_000);
      vi.setSystemTime(late);
      const lift = askLift(db, late);
      approveSigned(db, lift.proposal_id, late);
      executePolicyChange(db, lift.proposal_id, late);
      expect(halt(db, late)).toBeNull();
      expect(awx.transfers).toEqual([]);
      await expect(executeInvoicePayment(db, awx, awx, pid, () => late)).rejects.toThrow(/expired|ran out|window|quote/i);
      expect(awx.transfers).toEqual([]);
    } finally { vi.useRealTimers(); }
  });
});

describe("a ledger restored to an earlier point", () => {
  it("takes a stop kept outside once, never one it knows as lifted, and never a made-up id", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const kept = { id: id(), at: at(-10).toISOString(), by: "", by_id: "u_owner" };
    expect(keepPersonStop(db, { ...kept, id: "ps-1" })).toBe(false);
    expect(keepPersonStop(db, kept, T0)).toBe(true);
    expect(keepPersonStop(db, kept, T0)).toBe(false);
    expect(standingPersonStop(db)).toEqual(kept);
    const lift = askLift(db);
    expect((JSON.parse(lift.terms_json) as { changes: { from: string }[] }).changes[0]!.from).toBe(`${kept.id}@${kept.at}`);
    approveSigned(db, lift.proposal_id, T0);
    executePolicyChange(db, lift.proposal_id, T0);
    expect(keepPersonStop(db, kept, T0)).toBe(false);
    expect(halt(db, T0)).toBeNull();
  });
});
