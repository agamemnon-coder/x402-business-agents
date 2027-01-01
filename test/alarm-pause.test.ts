// The alarm pause (X-PLAN-053, the owner's decision of 10 Dec 2026; src/policy/alarmPause.ts, docs/security/alarm-pause.md):
// a critical alarm pauses every payment automatically for at most one hour, asked wherever the CFO's emergency stop is
// asked; it ends by itself; lifting it earlier takes the owner's passkey; it is re-armed at most three times a day; and it
// never sets or clears the CFO's emergency stop. Refusals first, as CLAUDE.md asks of the money path. No network: the
// owner's alert channel is a fake fetch.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { proposePolicyChange, executePolicyChange } from "../src/executors/policyChange.js";
import { holdReason as invoiceHoldReason } from "../src/executors/invoicePayment.js";
import { holdReason as supplierHoldReason } from "../src/executors/supplierPayment.js";
import { fxHoldReason } from "../src/executors/fxConversion.js";
import { bankFileHoldReason } from "../src/payouts/bankFile.js";
import { STOP_SUPPORT } from "../src/guard/plan.js";
import { runnerGuardPass, settleAlarmPauses, wireGuardSignals } from "../src/guard/runner.js";
import { selfTestRandom } from "../src/crypto/random.js";
import { ownerChannels } from "../src/ops/alarmNotice.js";
import { health } from "../src/ops/health.js";
import { decide } from "../src/policy/approvals.js";
import {
  activeAlarmPause, ALARM_PAUSE_EVENTS, ALARM_PAUSE_KEY, ALARM_PAUSE_MS, ALARM_PAUSE_TRIGGERS, ALARM_PAUSES_PER_DAY, armAlarmPause, liftAlarmPauseByOwner, recordAlarmPauseExpiries, type AlarmIn,
} from "../src/policy/alarmPause.js";
import { policyAllowsCard } from "../src/policy/cards.js";
import { railStop, stopState, STOP_KEY } from "../src/policy/emergencyStop.js";
import { reserveSpend, stopRefusal } from "../src/policy/holds.js";
import { loosens } from "../src/policy/loosens.js";
import { capRefusal, frozen, halt, halted, policyValue } from "../src/policy/rules.js";
import { approveSigned } from "./support/signedApproval.js";
import type { PasskeyProof } from "../src/guard/undo.js";
import { executePauseChange, type PauseChain } from "../src/policy/pause.js";
import { runDetectors } from "../src/guard/detectors.js";
import { toGuardEvent } from "../src/guard/types.js";
import { wake, type AgentProfile } from "../src/autonomy/runtime.js";
import { publish } from "../src/autonomy/bus.js";
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";

import { proposeInvoicePayment, seedTreasury } from "../src/agents/euroBill.js";
import { parseInvoiceFallback } from "../src/agents/invoice.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { FakeAirwallex } from "./fakes/airwallex.js";

const MIN = 60_000;
// The lift is checked against the wall clock (policyValue), so the pauses here are armed at the real time.
const T0 = new Date(Math.floor(Date.now() / 1000) * 1000);
const at = (minutes: number) => new Date(T0.getTime() + minutes * MIN);

const alarm = (minutes = 0, trigger: AlarmIn["trigger"] = "pq-verify-disagreement"): AlarmIn =>
  ({ trigger, alarm_at: at(minutes - 1).toISOString(), finding: `f-${trigger}-${minutes}`, reason: "test: the post-quantum verifiers disagreed", by: "purser-guard" });
const setting = (db: DB, key: string) => (db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined)?.value;
const events = (db: DB, event: string) => (db.prepare("SELECT subject, payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(event) as { subject: string; payload_json: string }[]);
const pullStop = (db: DB) => {
  const p = proposePolicyChange(db, { changes: [{ key: STOP_KEY, to: "on" }], reason: "incident" }, "human", T0);
  approveSigned(db, p.proposal_id, T0);
  executePolicyChange(db, p.proposal_id, T0);
};

const TENANT = "t_alarmco";
/** The proof the Worker hands down after an owner's fresh passkey assertion (src/guard/undo.ts PasskeyProof). */
const ownerProof = (o: Partial<PasskeyProof> = {}): PasskeyProof => ({ kind: "passkey", tenant: TENANT, person: "u_owner", verified_at: at(0).toISOString(), role: "owner", ...o });

const invoiceTerms = { beneficiary_name: "Bergtex Textil GmbH" } as unknown as Parameters<typeof invoiceHoldReason>[1];
const supplierTerms = { beneficiary_name: "Bergtex Textil GmbH" } as unknown as Parameters<typeof supplierHoldReason>[1];
const bankFileTerms = { creditor: { name: "Bergtex Textil GmbH" } } as unknown as Parameters<typeof bankFileHoldReason>[1];

/** Not held by the stop or the pause: no refusal, or a refusal of its own (the supplier payment's account check here). */
const clear = (why: string | null) => why === null || !/alarm_paused|emergency stop|frozen_by_cfo|^halted$|^not allowed$/.test(why);

/** Every asker this test can reach directly, at `now`: each answers why nothing is paid, or null. */
function askers(db: DB, now: Date): Record<string, string | null> {
  return {
    "halt (src/policy/rules.ts)": halt(db, now) ? "halted" : null,
    "capRefusal: an agent's Metal payment before signing": capRefusal(db, "support", 100, now),
    "reserveSpend: an agent's card purchase": reserveSpend(db, { agent: "sourcing", rail: "card", cents: 100, ref: `card-${now.getTime()}`, now }),
    "stopRefusal: a reserved card payment resumed": stopRefusal(db, "sourcing", "card", undefined, now),
    "stopRefusal: a reserved Metal payment resumed": stopRefusal(db, "support", "metal", undefined, now),
    "the invoice payment executor (refuseIfHeld)": invoiceHoldReason(db, invoiceTerms, now),
    "the supplier payment executor (refuseIfHeld)": supplierHoldReason(db, supplierTerms, now),
    "the FX conversion executor": fxHoldReason(db, { buy_currency: "USD", sell_currency: "EUR" }, now),
    "the bank file": bankFileHoldReason(db, bankFileTerms, now),
    "the rail, immediately before a create (railStop)": railStop(db, () => now)("transfer", `req-${now.getTime()}`),
    "a card's policy (policyAllowsCard)": policyAllowsCard(db, "sourcing", now) ? null : "not allowed",
  };
}

describe("refused while paused, at every asker of the emergency stop", () => {
  it("a critical alarm pauses every payment: each asker refuses, saying it is the alarm pause, and the rail's refusal is audited", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    for (const [name, why] of Object.entries(askers(db, at(1)))) expect(clear(why), `${name}: ${why}`).toBe(true);
    const r = armAlarmPause(db, alarm(), T0);
    expect(r.outcome).toBe("armed");
    for (const [name, why] of Object.entries(askers(db, at(1)))) {
      expect(why, name).not.toBeNull();
      if (!["halt (src/policy/rules.ts)", "a card's policy (policyAllowsCard)"].includes(name)) expect(why, name).toMatch(/^alarm_paused: a critical alarm \(pq-verify-disagreement\)/);
    }
    expect(events(db, "transfer.held_before_create").map((e) => JSON.parse(e.payload_json).reason)).toEqual([expect.stringMatching(/^alarm_paused:/)]);
    // The agents' Metal path speaks of the pause too, not of the CFO's stop.
    expect(capRefusal(db, "treasury", 1, at(2))).not.toMatch(/frozen_by_cfo/);
  });

  it("allowed again 60 minutes after it was armed, by itself: refused at 59:59, every asker clear at 60:00", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    armAlarmPause(db, alarm(), T0);
    for (const [name, why] of Object.entries(askers(db, new Date(at(60).getTime() - 1000)))) expect(why, name).not.toBeNull();
    for (const [name, why] of Object.entries(askers(db, at(60)))) expect(clear(why), `${name}: ${why}`).toBe(true);
    expect(halted(db, at(61))).toBe(false);
  });

  it("nothing stored can lengthen it: the end is the armed row's own time plus one hour, whatever its payload says", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    // A row that claims a ten-hour expiry (written around armAlarmPause): it still ends one hour after it was armed.
    audit(db, "purser-guard", ALARM_PAUSE_EVENTS.armed, "ap-forged", { trigger: "csprng-failure", alarm_at: at(-1).toISOString(), expires_at: at(600).toISOString(), reason: "x" }, T0);
    expect(activeAlarmPause(db, at(59))?.until).toBe(at(60).toISOString());
    expect(halted(db, at(60))).toBe(false);
    // A newer alarm while it stands extends nothing: it is recorded against the standing pause.
    const db2 = permitTypedApprovals(openDb(":memory:"));
    const first = armAlarmPause(db2, alarm(0), T0);
    const again = armAlarmPause(db2, alarm(30), at(30));
    expect(again.outcome).toBe("already_on");
    expect(again.outcome === "already_on" && first.outcome === "armed" && again.pause.until === first.pause.until).toBe(true);
    expect(events(db2, ALARM_PAUSE_EVENTS.notExtended)).toHaveLength(1);
    expect(halted(db2, at(60))).toBe(false);
    // ...and that alarm, handled during the pause, does not arm a second one after it ends.
    expect(armAlarmPause(db2, alarm(30), at(61)).outcome).toBe("seen");
    expect(halted(db2, at(61))).toBe(false);
  });

  it("only listed critical alarms arm it", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    expect(() => armAlarmPause(db, { ...alarm(), trigger: "signature-burst" as AlarmIn["trigger"] }, T0)).toThrow(/not an alarm that pauses payments/);
    expect(halted(db, at(1))).toBe(false);
  });
});

describe("lifting it before it ends takes the owner's passkey", () => {
  it("refused: a lift approved without a passkey (a typed hash), by code, or naming a pause that does not stand", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const r = armAlarmPause(db, alarm(), T0);
    const id = r.outcome === "armed" ? r.pause.id : "";
    expect(policyValue(db, ALARM_PAUSE_KEY)).toBe(id);
    const lift = proposePolicyChange(db, { changes: [{ key: ALARM_PAUSE_KEY, to: "off" }], reason: "false alarm" }, "human", T0);
    expect(JSON.parse(lift.terms_json).changes[0]).toMatchObject({ key: ALARM_PAUSE_KEY, from: id, to: "off" });
    // No passkey enrolled: decide() accepts a typed hash prefix; the lift still refuses it.
    decide(db, { proposalId: lift.proposal_id, decision: "APPROVED", typedPrefix: lift.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, T0);
    expect(() => executePolicyChange(db, lift.proposal_id, T0)).toThrow(/only the owner's passkey approves that/);
    expect(activeAlarmPause(db)).not.toBeNull();
    expect(events(db, ALARM_PAUSE_EVENTS.lifted)).toHaveLength(0);
    // Code or an agent cannot propose to switch it on or to anything but off; nothing is proposed when none stands.
    expect(() => proposePolicyChange(db, { changes: [{ key: ALARM_PAUSE_KEY, to: "on" }], reason: "x" }, "purser-guard", T0)).toThrow(/must be one of off/);
    const db2 = permitTypedApprovals(openDb(":memory:"));
    expect(() => proposePolicyChange(db2, { changes: [{ key: ALARM_PAUSE_KEY, to: "off" }], reason: "x" }, "human", T0)).toThrow(/no change/);
    // A lift is always a loosening (the phone cannot approve it as a tightening).
    expect(loosens({ key: ALARM_PAUSE_KEY, from: id, to: "off" })).toBe(true);
  });

  it("refused: a signed lift of a pause that has ended is never applied to a newer one", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const first = armAlarmPause(db, alarm(-5), at(-5));
    expect(first.outcome).toBe("armed");
    // The owner signs a lift of the first pause...
    const lift = proposePolicyChange(db, { changes: [{ key: ALARM_PAUSE_KEY, to: "off" }], reason: "false alarm" }, "human", T0);
    approveSigned(db, lift.proposal_id, T0);
    // ...which ends another way first (Purser Cloud's owner undo), and a new critical alarm arms a second pause.
    expect(liftAlarmPauseByOwner(db, { pause_id: first.outcome === "armed" ? first.pause.id : "", proof: ownerProof(), tenant: TENANT }, T0)).toEqual({ ok: true });
    const second = armAlarmPause(db, alarm(1), T0);
    expect(second.outcome).toBe("armed");
    // The signed lift names the first: it does not lift the second.
    expect(() => executePolicyChange(db, lift.proposal_id, T0)).toThrow(/is now ap-.*, not ap-/);
    expect(activeAlarmPause(db)?.id).toBe(second.outcome === "armed" ? second.pause.id : "");
  });

  it("Purser Cloud's lift: refused without an owner's fresh passkey proof of this company naming the standing pause; with one it ends that pause only, never the stop", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    pullStop(db);
    const r = armAlarmPause(db, alarm(), T0);
    const id = r.outcome === "armed" ? r.pause.id : "";
    const lift = (proof: PasskeyProof | null, pauseId = id, tenant = TENANT) => liftAlarmPauseByOwner(db, { pause_id: pauseId, proof, tenant }, at(1));
    const refusals: [string, ReturnType<typeof lift>][] = [
      ["no proof", lift(null)],
      ["a stale proof (six minutes old)", lift(ownerProof({ verified_at: at(-5).toISOString() }))],
      ["a proof dated in the future", lift(ownerProof({ verified_at: at(2).toISOString() }))],
      ["another company's proof", lift(ownerProof({ tenant: "t_other" }))],
      ["an admin, not an owner", lift(ownerProof({ role: "admin" }))],
      ["a proof that names nobody", lift(ownerProof({ person: "a b" }))],
      ["an engine that does not know its company", lift(ownerProof(), id, "")],
      ["a pause id that does not stand", lift(ownerProof(), "ap-999999")],
    ];
    for (const [why, out] of refusals) expect(out.ok, why).toBe(false);
    expect(activeAlarmPause(db, at(1))?.id).toBe(id);
    expect(events(db, ALARM_PAUSE_EVENTS.lifted)).toHaveLength(0);
    expect(lift(ownerProof())).toEqual({ ok: true });
    expect(activeAlarmPause(db, at(1))).toBeNull();
    expect(JSON.parse(events(db, ALARM_PAUSE_EVENTS.lifted)[0]!.payload_json)).toMatchObject({ pause_id: id, approver: "u_owner" });
    // An ended pause cannot be lifted (nothing stands), and the CFO's stop is untouched throughout.
    expect(lift(ownerProof())).toMatchObject({ ok: false, reason: expect.stringMatching(/does not stand/) });
    expect(frozen(db)).toBe(true);
  });

  it("accepted: a lift approved with the owner's passkey ends the pause at once, audited, and leaves the emergency stop as it was", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    pullStop(db);
    expect(frozen(db)).toBe(true);
    armAlarmPause(db, alarm(), T0);
    const lift = proposePolicyChange(db, { changes: [{ key: ALARM_PAUSE_KEY, to: "off" }], reason: "false alarm" }, "human", T0);
    expect(approveSigned(db, lift.proposal_id, T0)).toBe("APPROVED");
    executePolicyChange(db, lift.proposal_id, T0);
    expect(activeAlarmPause(db)).toBeNull();
    const lifted = events(db, ALARM_PAUSE_EVENTS.lifted);
    expect(lifted).toHaveLength(1);
    expect(JSON.parse(lifted[0]!.payload_json)).toMatchObject({ proposal_id: lift.proposal_id, method: "passkey" });
    // The CFO's stop still holds: lifting the pause never lifts it.
    expect(frozen(db)).toBe(true);
    expect(setting(db, STOP_KEY)).toBe("on");
    expect(halt(db)).toEqual({ by: "freeze" });
    // No setting row is made for the pause.
    expect(setting(db, ALARM_PAUSE_KEY)).toBeUndefined();
  });
});

describe("the re-arm limit", () => {
  it(`at most ${ALARM_PAUSES_PER_DAY} pauses in 24 hours; past it a critical alarm pauses nothing (alert and proposal only), and the limit frees up after a day`, () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const outcomes: string[] = [];
    for (let i = 0; i < ALARM_PAUSES_PER_DAY; i++) {
      const when = at(i * 70);
      outcomes.push(armAlarmPause(db, alarm(i * 70), when).outcome);
      expect(halted(db, new Date(when.getTime() + 59 * MIN))).toBe(true);
      expect(halted(db, new Date(when.getTime() + ALARM_PAUSE_MS))).toBe(false);
    }
    expect(outcomes).toEqual(Array(ALARM_PAUSES_PER_DAY).fill("armed"));
    const next = armAlarmPause(db, alarm(ALARM_PAUSES_PER_DAY * 70), at(ALARM_PAUSES_PER_DAY * 70));
    expect(next).toEqual({ outcome: "limited", armed_24h: ALARM_PAUSES_PER_DAY, window_ends: at(24 * 60).toISOString() });
    expect(halted(db, at(ALARM_PAUSES_PER_DAY * 70 + 1))).toBe(false);
    expect(events(db, ALARM_PAUSE_EVENTS.limited)).toHaveLength(1);
    // The same alarm again is handled already: no second limited row, no pause.
    expect(armAlarmPause(db, alarm(ALARM_PAUSES_PER_DAY * 70), at(ALARM_PAUSES_PER_DAY * 70 + 5)).outcome).toBe("seen");
    // A day after the first pause, one more may arm.
    expect(armAlarmPause(db, alarm(24 * 60 + 1), at(24 * 60 + 1)).outcome).toBe("armed");
  });
});

describe("the pause never sets or clears the CFO's emergency stop", () => {
  it("arming, expiring and recording the end leave the freeze setting untouched, off or on", () => {
    const off = permitTypedApprovals(openDb(":memory:"));
    armAlarmPause(off, alarm(), T0);
    expect(setting(off, STOP_KEY)).toBeUndefined();
    expect(frozen(off)).toBe(false);
    expect(stopState(off).on).toBe(false);
    expect(recordAlarmPauseExpiries(off, at(61))).toHaveLength(1);
    expect(setting(off, STOP_KEY)).toBeUndefined();
    expect(events(off, "policy.changed")).toHaveLength(0);

    const on = permitTypedApprovals(openDb(":memory:"));
    pullStop(on);
    armAlarmPause(on, alarm(), T0);
    recordAlarmPauseExpiries(on, at(61));
    expect(frozen(on)).toBe(true);
    // Once the pause ended, the stop still refuses, in its own words.
    expect(invoiceHoldReason(on, invoiceTerms, at(61))).toMatch(/the CFO pulled the emergency stop/);
    expect(events(on, "policy.changed").map((e) => e.subject)).toEqual([STOP_KEY]);
  });

  it("no code of the pause writes the stop's key", () => {
    const src = readFileSync("src/policy/alarmPause.ts", "utf8");
    expect(src).not.toMatch(/\bfreeze\b.*settings|settings.*\bfreeze\b|STOP_KEY|policy\.changed/);
    expect(src).not.toMatch(/INSERT INTO settings|UPDATE settings/);
  });
});

describe("what arms it, and the owner told at once", () => {
  it("its triggers are exactly the critical findings that make Sentinel Guard propose the emergency stop", () => {
    expect(Object.keys(ALARM_PAUSE_TRIGGERS).sort()).toEqual([...STOP_SUPPORT.kinds].sort());
    expect(STOP_SUPPORT.min).toBe("critical");
  });

  it("Sentinel Guard's pass on a critical alarm pauses payments, tells the owner on ntfy, proposes the stop, and never pulls it", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    audit(db, "system", "pq.verify_disagreement", null, { code: "pq.verify_disagreement", alg: "ML-DSA-65", where: "approval" }, at(-2));
    const sent: { url: string; title: string | null; priority: string | null }[] = [];
    const notify = ownerChannels({ UPTIME_NTFY_URL: "https://ntfy.example.test/purser-owner" }, async (url, init) => {
      const h = new Headers(init.headers);
      sent.push({ url, title: h.get("title"), priority: h.get("priority") });
      return new Response("ok", { status: 200 });
    });
    const r = await runnerGuardPass(db, { now: T0, notify, recordsPath: "/nonexistent/guard-records" });
    expect(r.report.tenants[0]!.pause).toBe("armed");
    expect(halted(db, at(1))).toBe(true);
    expect(sent).toEqual([{ url: "https://ntfy.example.test/purser-owner", title: expect.stringMatching(/every payment paused by a critical alarm/), priority: "urgent" }]);
    const told = events(db, ALARM_PAUSE_EVENTS.notified).map((e) => JSON.parse(e.payload_json));
    expect(told[0]).toMatchObject({ delivered: [{ channel: "ntfy", ok: true, status: 200 }] });
    // No URL or token in the audit log (invariant 7).
    expect(JSON.stringify(told)).not.toContain("ntfy.example.test");
    // The stop: proposed for the CFO's passkey, not pulled.
    expect(frozen(db)).toBe(false);
    expect(db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE kind = 'policy_change' AND created_by = 'purser-guard' AND status = 'PENDING_APPROVAL'").get()).toEqual({ n: 1 });
    // The next pass sees the same alarm handled: nothing new.
    const again = await runnerGuardPass(db, { now: at(5), notify, recordsPath: "/nonexistent/guard-records" });
    expect(again.report.tenants[0]!.pause).toBe("seen");
    expect(sent).toHaveLength(1);
    // /health raises it (503 while it stands) beside the stop.
    expect(health(db, at(6)).alerts.map((a) => a.code)).toContain("alarm_pause");
    expect(health(db, at(6)).metrics.alarm_pause).toBe(1);
    // At its end, the next pass records it and tells the owner payments may run again.
    expect(await settleAlarmPauses(db, at(61), notify)).toBe(1);
    expect(sent.at(-1)!.title).toMatch(/ended by itself/);
    expect(events(db, ALARM_PAUSE_EVENTS.expired)).toHaveLength(1);
    expect(health(db, at(61)).metrics.alarm_pause).toBe(0);
  });

  it("the process's own CSPRNG alarm pauses payments at once, before the guard's next pass", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const off = wireGuardSignals(db);
    try {
      expect(() => selfTestRandom(() => {})).toThrow(/all zero/);
    } finally { off(); }
    expect(events(db, "csprng.health_failed")).toHaveLength(1);
    expect(activeAlarmPause(db)?.trigger).toBe("csprng-failure");
    expect(frozen(db)).toBe(false);
  });

  it("with no alert channel set, nothing is sent and the audit row says so; the pause holds all the same", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    audit(db, "system", "csprng.health_failed", null, { code: "all_zero" }, at(-1));
    const r = await runnerGuardPass(db, { now: T0, notify: ownerChannels({}, async () => { throw new Error("no network in tests"); }), recordsPath: "/nonexistent/guard-records" });
    expect(r.report.tenants[0]!.pause).toBe("armed");
    expect(JSON.parse(events(db, ALARM_PAUSE_EVENTS.notified)[0]!.payload_json)).toMatchObject({ delivered: [], note: expect.stringMatching(/no alert channel is set/) });
    expect(halted(db, at(1))).toBe(true);
  });
});

// --- A pause armed mid-operation, at the executors, and the lift's other path --------------------------------------------

type Call = { name: string; input: unknown };
/** A scripted model for the autonomous agents' wake (as test/autonomy-runtime.test.ts's). */
function scriptedClient(turns: Call[][]): Anthropic {
  let i = 0;
  return { beta: { messages: { create: async () => {
    const t = turns[i++];
    const usage = { input_tokens: 100, output_tokens: 20 };
    if (!t) return { content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", model: "claude-haiku-5-5", usage };
    return { content: t.map((c, k) => ({ type: "tool_use", id: `t${i}-${k}`, name: c.name, input: c.input })), stop_reason: "tool_use", model: "claude-haiku-5-5", usage };
  } } } } as unknown as Anthropic;
}

describe("a pause armed while an operation is under way holds it (fail closed on a later arming)", () => {
  it("a pause armed after the asker's clock stands for that asker, and still ends an hour after its own time", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    armAlarmPause(db, alarm(5), at(5));
    for (const m of [0, 4, 64]) expect(halted(db, at(m)), `at +${m} min`).toBe(true);
    expect(halted(db, at(65))).toBe(false);
  });

  it("an agent's wake that started before the pause: the next tool call after it is armed is blocked, and the wake ends idle", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    publish(db, "supplier.notice", { new_price: "0.04" }, "sourcing", "system", T0);
    const looked: string[] = [];
    const profile: AgentProfile = {
      name: "sourcing", display: "the Sourcing agent", model: "claude-haiku-5-5", goal: "keep stock data fresh", rules: "Alta enforces your mandate.",
      observe: async () => "Supplier A 0.03.", tickMs: 600_000, fallback: async () => "code kept the buy policy",
      tools: () => [{ name: "market", description: "d", input: z.strictObject({}), run: async () => {
        looked.push("x");
        // A critical alarm arms the pause while the agent thinks: 30 seconds after the wake's own clock.
        armAlarmPause(db, alarm(1), new Date(T0.getTime() + 30_000));
        return { text: "looked" };
      } }],
    };
    const client = scriptedClient([[{ name: "market", input: {} }], [{ name: "market", input: {} }, { name: "send_message", input: { to: "treasury", text: "raise my cap" } }], [{ name: "finish", input: { summary: "done" } }]]);
    const w = await wake(db, profile, { client, now: T0 });
    expect(looked).toEqual(["x"]);
    // Since X-591-008 the kill switch, checked before each turn and each tool call, stops the run at the next step with
    // the pause's own words: whether a call is blocked or the turn never starts, nothing more runs.
    expect(JSON.stringify(w!.run)).toMatch(/alarm_paused:/);
    expect(w!.run!.calls.filter((c) => !c.blocked).map((c) => c.tool)).toEqual(["market"]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM agent_messages").get()).toEqual({ n: 0 });
    expect(w!.source).toBe("idle");
  });

  it("an approved payment during the pause makes no create at the bank, and is paid once the hour is over", async () => {
    // The wall clock moves with the story (the fake bank's quotes and the proposal's expiry read it).
    const clock = (m: number) => vi.setSystemTime(at(m));
    vi.useFakeTimers({ toFake: ["Date"], now: at(50) });
    try {
      const db = permitTypedApprovals(openDb(":memory:"));
      const awx = new FakeAirwallex();
      await seedTreasury(db, awx, awx);
      const bill = readFileSync("fixtures/bergtex-invoice-BTX-2026-11.txt", "utf8");
      // Filed and approved 50 minutes into the story, before the alarm (nothing is filed while it stands): its quote
      // holds 15 minutes, so it can still run after the hour.
      const out = await proposeInvoicePayment(db, awx, parseInvoiceFallback(bill), bill, at(50));
      if (out.kind !== "proposed") throw new Error(out.reason);
      const id = out.proposal.proposal_id;
      decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: out.proposal.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, at(50));
      // The pause was armed at T0: it stands until T0 + 60 minutes.
      armAlarmPause(db, alarm(), T0);
      const creates = () => awx.calls.filter((c) => /^create(Conversion|Transfer|PayoutTransfer)/.test(c));
      clock(55);
      await expect(executeInvoicePayment(db, awx, awx, id, () => at(55))).rejects.toThrow(/alarm_paused/);
      expect(creates()).toEqual([]);
      expect(awx.transfers).toEqual([]);
      // Nothing is under way at the bank: no payout row left counting as money sent.
      expect((db.prepare("SELECT status FROM transfers").all() as { status: string }[]).filter((r) => r.status !== "CANCELLED")).toEqual([]);
      // The hour is over: the same approved payment runs, once.
      clock(61);
      await executeInvoicePayment(db, awx, awx, id, () => at(61));
      expect(awx.transfers).toHaveLength(1);
    } finally { vi.useRealTimers(); }
  });

  it("refused: a lift riding along a pause or resume of an agent, approved without a passkey (executePauseChange)", async () => {
    process.env.KIT11_AGENTS = "on";
    try {
      const db = permitTypedApprovals(openDb(":memory:"));
      armAlarmPause(db, alarm(), T0);
      const calls: string[] = [];
      const chain: PauseChain = {
        revoke: async (agent) => { calls.push(`revoke ${agent}`); return { tx: "0xtx", credential_hash: "0xold" }; },
        resume: async (agent) => { calls.push(`resume ${agent}`); return { tx: "0xtx", credential_hash: "0xnew" }; },
      };
      const p = proposePolicyChange(db, { changes: [{ key: "pause.support", to: "on" }, { key: ALARM_PAUSE_KEY, to: "off" }], reason: "x" }, "human", T0);
      decide(db, { proposalId: p.proposal_id, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, T0);
      await expect(executePauseChange(db, p.proposal_id, chain, T0)).rejects.toThrow(/only the owner's passkey approves that/);
      expect(calls).toEqual([]);
      expect(activeAlarmPause(db)).not.toBeNull();
    } finally {
      delete process.env.KIT11_AGENTS;
    }
  });
});

describe("each alarm is handled once, and the limit alert goes out once per window", () => {
  const ev = (kind: string, minutes: number, id: string) => toGuardEvent({ id, tenant: "t_runner", at: at(minutes).toISOString(), source: "audit", kind })!;

  it("an injection campaign's alarm is its canary trip: cheap injection flags after it neither re-arm nor re-page", () => {
    const findings = runDetectors([ev("canary.tripped", -10, "audit:1"), ev("document.injection_flagged", -2, "audit:2"), ev("document.injection_flagged", -1, "audit:3")], T0);
    const f = findings.find((x) => x.kind === "injection-campaign")!;
    expect(f).toMatchObject({ severity: "critical", at: at(-1).toISOString(), alarm_at: at(-10).toISOString() });
    const db = permitTypedApprovals(openDb(":memory:"));
    expect(armAlarmPause(db, { trigger: "injection-campaign", alarm_at: f.alarm_at!, finding: f.id, reason: "x", by: "purser-guard" }, T0).outcome).toBe("armed");
    // After the pause ended, more flags (no new canary trip): the same alarm, handled already.
    const later = runDetectors([ev("canary.tripped", -10, "audit:1"), ev("document.injection_flagged", 70, "audit:9")], at(71)).find((x) => x.kind === "injection-campaign")!;
    expect(armAlarmPause(db, { trigger: "injection-campaign", alarm_at: later.alarm_at!, finding: later.id, reason: "x", by: "purser-guard" }, at(71)).outcome).toBe("seen");
    expect(halted(db, at(71))).toBe(false);
  });

  it("an alarm dated in the future is taken as now: it does not shadow a real alarm after the pause ends", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    expect(armAlarmPause(db, { ...alarm(), alarm_at: at(24 * 60).toISOString() }, T0).outcome).toBe("armed");
    expect(JSON.parse(events(db, ALARM_PAUSE_EVENTS.armed)[0]!.payload_json).alarm_at).toBe(T0.toISOString());
    expect(armAlarmPause(db, alarm(70), at(70)).outcome).toBe("armed");
  });

  it("the limit path: nothing paused, the emergency stop proposed for the CFO's passkey, and the owner alerted once per window", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    for (const m of [-200, -130, -60]) expect(armAlarmPause(db, alarm(m), at(m)).outcome).toBe("armed");
    audit(db, "system", "pq.verify_disagreement", null, { code: "pq.verify_disagreement", alg: "ML-DSA-65", where: "approval" }, at(-1));
    const sent: string[] = [];
    const notify = ownerChannels({ UPTIME_NTFY_URL: "https://ntfy.example.test/purser-owner" }, async (_url, init) => { sent.push(new Headers(init.headers).get("title") ?? ""); return new Response("ok", { status: 200 }); });
    const r = await runnerGuardPass(db, { now: T0, notify, recordsPath: "/nonexistent/guard-records" });
    expect(r.report.tenants[0]!.pause).toBe("limited");
    expect(r.report.tenants[0]!.proposals.map((p) => p.kind)).toEqual(["emergency_stop"]);
    expect(halted(db, at(1))).toBe(false);
    expect(frozen(db)).toBe(false);
    expect(db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE kind = 'policy_change' AND created_by = 'purser-guard' AND status = 'PENDING_APPROVAL'").get()).toEqual({ n: 1 });
    const limited = () => sent.filter((t) => /NOT paused/.test(t));
    expect(limited()).toHaveLength(1);
    // A newer critical alarm in the same window: recorded as limited again, but no second page.
    audit(db, "system", "pq.self_test_failed", null, { code: "pq.self_test_failed", alg: "ML-DSA-65", where: "self-test" }, at(2));
    const again = await runnerGuardPass(db, { now: at(3), notify, recordsPath: "/nonexistent/guard-records" });
    expect(again.report.tenants[0]!.pause).toBe("limited");
    expect(events(db, ALARM_PAUSE_EVENTS.limited)).toHaveLength(2);
    expect(limited()).toHaveLength(1);
  });
});

// --- Every asker of the stop asks the pause: the list held complete ----------------------------------------------------

const ROOTS = ["src", "cloud/src"];
function tsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? tsFiles(p) : p.endsWith(".ts") ? [p] : []; });
}
const code = (f: string) => readFileSync(f, "utf8").split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");

/** Files that may read the CFO's stop alone, and why: none of them lets money leave. */
const STOP_READERS: Readonly<Record<string, string>> = {
  "src/policy/rules.ts": "frozen() itself, and halt(), which asks it and the pause",
  "src/policy/emergencyStop.ts": "stopState: the CFO's stop as it stands (the pause has its own state)",
  "src/ops/health.ts": "the emergency_stop alert and metric; the pause has its own (alarm_pause)",
  "src/guard/runner.ts": "proposes the stop unless the CFO's stop already stands",
  "src/dashboard/snapshot.ts": "shows who pulled the CFO's stop and why",
  "src/gameday/stolenCheckpointKey.ts": "a game day checks the CFO's stop was pulled",
  "src/e2e/stopDrill.ts": "the drill checks the CFO's stop itself",
  "src/e2e/checkpointDrill.ts": "the drill checks the CFO's stop itself",
  "src/e2e/governanceLive.ts": "the drill checks the CFO's stop itself",
};

/** Every way money leaves that asked the stop before the pause existed (10 Dec 2026): each asks halt() now. */
const ASKERS = [
  "src/policy/holds.ts", "src/policy/emergencyStop.ts", "src/policy/payeeCooling.ts", "src/policy/cards.ts", "src/policy/quarantine.ts",
  "src/policy/authorityMap.ts", "src/executors/invoicePayment.ts", "src/executors/supplierPayment.ts", "src/executors/fxConversion.ts",
  "src/payouts/bankFile.ts", "src/payouts/plan.ts", "src/mcpFirewall/firewall.ts", "src/ap/pay.ts", "src/agents/invoice.ts", "src/agents/railChoice.ts",
  "src/agents/askPurser.ts", "src/agents/profiles.ts", "src/icc/purchase.ts", "src/airi/purchase.ts", "src/autonomy/runtime.ts", "src/hub/runs.ts",
  "src/treasury/advisor.ts", "src/dashboard/tower.ts", "cloud/src/engine/hostWorker.ts", "cloud/src/engine/node.ts",
];

describe("every asker of the emergency stop asks the alarm pause too", () => {
  const files = ROOTS.flatMap(tsFiles).map((f) => relative(process.cwd(), f).split("\\").join("/"));

  it("no file outside the stop's own readers asks frozen() alone", () => {
    const callers = files.filter((f) => /\bfrozen\(\s*(db|w\.db|this|d\b)/.test(code(f)));
    expect(callers.filter((f) => !Object.hasOwn(STOP_READERS, f))).toEqual([]);
  });

  it("no file reads the stop's setting around frozen()", () => {
    const readers = files.filter((f) => f !== "src/policy/rules.ts" && /policyValue\([^)]*["']freeze["']\)|settings WHERE key = ['"]freeze/.test(code(f)));
    expect(readers).toEqual([]);
  });

  it("every other read of the stop (the engine status's emergency_stop.on, stopState, a synced freeze row) asks the pause too, or only shows the stop", () => {
    const OTHER = /emergency_stop\??\.on\b|\bstopState\(|subject = ['"]freeze['"]/;
    /** Reads that let nothing spend: what shows, proposes or tells about the CFO's stop. */
    const SHOWS: Readonly<Record<string, string>> = {
      "src/policy/emergencyStop.ts": "stopState itself",
      "src/ops/health.ts": "when the stop was pulled, for its alert",
      "src/engine/host.ts": "the engine's status, and whether the CFO's stop is already as asked before it is proposed",
      "cloud/src/engine/routes.ts": "tells the owners the stop changed after an approval",
      "cloud/src/consoleSettingsPage.ts": "the console's stop bar and its card in Settings",
      // 21 Dec 2026, the portal: its stop button and the Security centre show the stop (and the alarm pause); they let nothing spend.
      "cloud/src/consoleOverviewPlus.ts": "the Overview's folded figures: says the stop is on",
      "cloud/src/consoleShell.ts": "the stop button's state on every page",
      // 22 Dec 2026: a held payment's card names no time while a stop stands; it asks all three stops, and lets nothing spend.
      "cloud/src/consoleHeld.ts": "the held card's \"it goes out at\" line: the CFO's stop, a person's stop and the alarm pause",
      "cloud/src/consoleSecurity.ts": "the Security centre's first part: shows the stop, and the alarm pause beside it",
      // 13 Dec 2026, Headless Purser: the CFO app's Stats and brief show the stop and the alarm pause; they let nothing spend.
      "cloud/src/headless/stats.ts": "the CFO app's Stats and Daily brief: shows the stop, and the alarm pause beside it",
      "cloud/src/pilotProgress.ts": "counts the emergency_stop.on security event for the pilot's walkthrough step; reads no stop",
      // 16 Dec 2026: the words for that walkthrough step ("cs.ob.k.emergency_stop.on"): a dictionary key, no code, reads no stop.
      "src/ui/i18n.ts": "the label of the pilot walkthrough's emergency-stop step; words only",
    };
    const readers = files.filter((f) => OTHER.test(code(f)) && !Object.hasOwn(SHOWS, f));
    // The card desk's stop (POST /v1/cards/actions and its /sign): it asks the engine's alarm_pause, or the runner's synced one.
    expect(readers).toEqual(["cloud/src/app.ts"]);
    expect(code("cloud/src/app.ts")).toMatch(/st\.emergency_stop\?\.on \? STOP_ON : st\.person_stop \? PERSON_ON : st\.alarm_pause \? PAUSE_ON/);
    expect(code("cloud/src/app.ts")).toMatch(/return runnerPauseRefusal\(c(?:, tenantId)?\);/);
  });

  it("each way money leaves asks halt() (or a helper that does: haltWords, capRefusal, policyAllowsCard, railStop)", () => {
    for (const f of ASKERS) expect(code(f), f).toMatch(/\bhalt(ed|Words)?\(|\bhaltRefusal\(|\bhaltCardWords\(/);
    // The helpers themselves ask halt().
    expect(code("src/policy/rules.ts")).toMatch(/export function capRefusal[\s\S]*?halt\(db, now\)/);
    expect(code("src/policy/emergencyStop.ts")).toMatch(/export function railStop[\s\S]*?haltWords\(db, now\(\)\)/);
    // The held card asks all three, so it never names a time while one of them stands.
    expect(code("cloud/src/consoleHeld.ts")).toMatch(/goesNever=[^;]*eng\.emergency_stop\.on\|\|eng\.person_stop\|\|eng\.alarm_pause/);
    // The rail of Purser Cloud's engine is handed companyStop (a closed company or a pilot past its end first, then railStop), and its
    // sandbox payout halted().
    expect(code("cloud/src/engine/awxWire.ts")).toMatch(/export function companyStop[\s\S]*?const stop = railStop\(db, now\);[\s\S]*?if \(!words\) return stop\(what, ref\);/);
    for (const f of ["cloud/src/engine/hostWorker.ts", "cloud/src/engine/node.ts"]) {
      expect(code(f), f).toMatch(/stop: companyStop\(db, async \(\) => await closedWords\([^)]*\) \?\? await over\(\) \?\? await otherLedger\(\)\)/);
      expect(code(f), f).not.toMatch(/stopped: \(\) => frozen\(db\)/);
    }
  });
});
