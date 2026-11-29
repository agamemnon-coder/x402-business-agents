// Mutation testing, 29 November (docs/evidence/mutation-testing.md, group holds): the gaps the surviving mutants of
// src/policy/holds.ts showed. Breaks if a mandate cap the ledger cannot read is taken as some other figure (or a
// whole-unit cap as no cap), an outside agent is counted the treasury's sweeps, the identity check stops asking the rail's
// own currency (USDZ on Metal, EUR on a card) or the card's payee, the stop check's card branch stops refusing or says it
// the Metal way, the budget refusals misstate what is left or the shared total stops counting what the ledger spent, our
// agents' velocity limits are skipped, the let-through's hold skips its identity, stop or velocity checks, a refusal over a
// changed log stops saying it is for a payment, a card purchase outside its hours is not recorded as refused, a card
// refusal keeps its code, a released reason is stored unbounded, or the restart's recovery misreads a ledger row's outcome
// or records nothing of what it did.
import { afterEach, describe, expect, it } from "vitest";
import { AUDIT_GUARDS } from "../src/audit/intact.js";
import { writeCheckpoint } from "../src/audit/checkpointer.js";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { principal } from "../src/policy/principals.js";
import { chargeUnderHold, heldCents, holdBeyondCap, ledgerSpent, recoverHolds, releaseHold, reserveSpend, spendLimits, stopRefusal } from "../src/policy/holds.js";
import type { CardTransaction } from "../src/airwallex/issuing.js";
import { useCheckpointKey, type CheckpointFixture } from "./support/checkpointKey.js";

const now = new Date("2026-11-25T10:00:00Z"); // a Wednesday
const saturday = new Date("2026-11-28T10:00:00Z");

const bind = (db: DB, agent: string, payload: { cap: string | number; budget: string }) => audit(db, "owner-signer", "mandate.bound", agent, payload, now);
const set = (db: DB, key: string, value = "on") => db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, now.toISOString());
/** The agent's identity with some of its capabilities narrowed (as a revoke-and-reissue would leave it). */
function narrow(db: DB, agent: string, caps: Partial<{ rails: string[]; currencies: string[]; payees: string[] }>): void {
  const p = principal(db, agent, now)!;
  db.prepare("UPDATE principals SET capabilities_json = ? WHERE principal_id = ?").run(JSON.stringify({ ...JSON.parse(p.capabilities_json), ...caps }), agent);
}
const sweep = (db: DB, id: string, cents: number, outcome: string) =>
  db.prepare("INSERT INTO sweeps (payment_id, amount_cents, outcome, created_at) VALUES (?, ?, ?, ?)").run(id, cents, outcome, now.toISOString());
const holdRow = (db: DB, ref: string) => db.prepare("SELECT agent, rail, cents, status, reason FROM holds WHERE ref = ?").get(ref) as { status: string; reason: string | null } | undefined;
const approvedTx = (cents: number): CardTransaction => ({ approved: true, amountCents: cents } as unknown as CardTransaction);

describe("the mandate's figures as the ledger reads them", () => {
  it("reads a cap or budget it cannot read exactly as none, without throwing (a number, a unit after it, text before it)", () => {
    const db = openDb(":memory:");
    bind(db, "support", { cap: 5, budget: "4.00" });
    expect(spendLimits(db, "support")).toEqual({ capCents: null, budgetCents: 400, spentCents: 0 });
    bind(db, "support", { cap: "1.00 USDZ", budget: "x4.00" });
    expect(spendLimits(db, "support")).toEqual({ capCents: null, budgetCents: null, spentCents: 0 });
  });

  it("never takes a whole-unit cap for no cap: a 6.00 refund under a cap of \"5\" is not reserved", () => {
    const db = openDb(":memory:");
    bind(db, "support", { cap: "5", budget: "40.00" });
    let out: string | null;
    try { out = reserveSpend(db, { agent: "support", rail: "metal", cents: 600, ref: "r1", now }); } catch (e) { out = (e as Error).message; }
    expect(out).toMatch(/not a two-decimal amount|mandate_cap_exceeded/);
    expect(heldCents(db, "support")).toBe(0);
  });

  it("counts nothing spent for an agent that is not ours, whatever the treasury swept", () => {
    const db = openDb(":memory:");
    sweep(db, "s1", 300, "PAID");
    expect(ledgerSpent(db, "treasury")).toBe(300);
    expect(ledgerSpent(db, "ext:acme")).toBe(0);
    expect(spendLimits(db, "ext:acme").spentCents).toBe(0);
  });
});

describe("the identity check asks the rail's own currency", () => {
  it("an agent without USDZ is refused on Metal and may still buy by card in EUR", () => {
    const db = openDb(":memory:");
    narrow(db, "support", { currencies: ["EUR"] });
    expect(reserveSpend(db, { agent: "support", rail: "metal", cents: 10, ref: "m", now })).toBe("capability_denied: the support agent may not pay in USDZ");
    expect(reserveSpend(db, { agent: "support", rail: "card", cents: 10, ref: "c", now, payee: "merchants" })).toBeNull();
    expect(stopRefusal(db, "support", "metal", undefined, now)).toBe("capability_denied: the support agent may not pay in USDZ");
    expect(stopRefusal(db, "support", "card", "merchants", now)).toBeNull();
  });

  it("an agent without EUR is refused by card and may still pay on Metal in USDZ", () => {
    const db = openDb(":memory:");
    narrow(db, "support", { currencies: ["USDZ"] });
    expect(reserveSpend(db, { agent: "support", rail: "card", cents: 10, ref: "c", now, payee: "merchants" })).toBe("capability_denied: the support agent may not pay in EUR");
    expect(reserveSpend(db, { agent: "support", rail: "metal", cents: 10, ref: "m", now })).toBeNull();
    expect(stopRefusal(db, "support", "card", "merchants", now)).toBe("capability_denied: the support agent may not pay in EUR");
    expect(stopRefusal(db, "support", "metal", undefined, now)).toBeNull();
  });

  it("the stop check asks the payee too", () => {
    const db = openDb(":memory:");
    narrow(db, "support", { payees: ["customer"] });
    expect(stopRefusal(db, "support", "card", "merchants", now)).toBe("capability_denied: the support agent may not pay a merchants");
  });
});

describe("the stop check (stopRefusal), card and Metal apart", () => {
  it("refuses a card purchase under the emergency stop, a pause and a velocity stop, each in the card's words", () => {
    const db = openDb(":memory:");
    set(db, "stop.support");
    expect(stopRefusal(db, "support", "card", "merchants", now)).toBe("stopped_by_velocity: the support agent was stopped automatically (velocity limit); it buys nothing until the CFO lifts the stop with Face ID");
    set(db, "pause.support");
    expect(stopRefusal(db, "support", "card", "merchants", now)).toBe("paused_by_cfo: the support agent is paused by the CFO; it buys nothing until the CFO resumes it with Face ID");
    set(db, "freeze");
    expect(stopRefusal(db, "support", "card", "merchants", now)).toBe("frozen_by_cfo: the CFO stopped every agent payment (emergency stop); the support agent buys nothing until the CFO lifts it with Face ID");
    expect(stopRefusal(db, "ext:acme", "card", "merchants", now)).toBe("frozen_by_cfo: the CFO stopped every agent payment (emergency stop); the ext:acme agent buys nothing until the CFO lifts it with Face ID");
  });

  it("asks the CFO policy's stop, in its words, for our agent on Metal", () => {
    const db = openDb(":memory:");
    set(db, "freeze");
    expect(stopRefusal(db, "support", "metal", undefined, now)).toMatch(/^frozen_by_cfo: .* signs nothing$/);
  });
});

describe("the budget refusals", () => {
  it("say what the mandate has left, spent and held", () => {
    const db = openDb(":memory:");
    bind(db, "support", { cap: "0.10", budget: "0.25" });
    sweep(db, "unrelated", 50, "PAID");
    expect(reserveSpend(db, { agent: "support", rail: "metal", cents: 10, ref: "r1", now })).toBeNull();
    expect(reserveSpend(db, { agent: "support", rail: "metal", cents: 10, ref: "r2", now })).toBeNull();
    expect(reserveSpend(db, { agent: "support", rail: "metal", cents: 10, ref: "r3", now })).toBe("budget_exceeded: the support mandate has 0.05 of 0.25 left (spent and held), not 0.10");
  });

  it("count what the ledger spent for every agent in the shared total, and say what is left of it", () => {
    const db = openDb(":memory:");
    bind(db, "treasury", { cap: "6.00", budget: "30.00" });
    db.prepare("INSERT INTO upstream_purchases (price_cents, outcome, created_at) VALUES (1500, 'PAID', ?)").run(now.toISOString());
    expect(reserveSpend(db, { agent: "treasury", rail: "metal", cents: 600, ref: "t1", now })).toBe("total_budget_exceeded: the agents together have 5.00 of 20.00 left (spent and held), not 6.00");
    expect(heldCents(db)).toBe(0);
  });

  it("apply our agents' velocity limits to a Metal payment", () => {
    const db = openDb(":memory:");
    for (let i = 0; i < 5; i++) expect(reserveSpend(db, { agent: "treasury", rail: "metal", cents: 10, ref: `v${i}`, now })).toBeNull();
    expect(reserveSpend(db, { agent: "treasury", rail: "metal", cents: 10, ref: "v5", now })).toMatch(/^velocity_exceeded: 6 payments in a minute, the limit is 5/);
    expect(heldCents(db, "treasury")).toBe(50);
  });
});

describe("the let-through's hold (holdBeyondCap)", () => {
  const beyond = (db: DB, o: Partial<{ cents: number; ref: string; payee: "supplier" | "customer" }> = {}) =>
    holdBeyondCap(db, { agent: "sourcing", cents: o.cents ?? 10, ref: o.ref ?? "lt", payee: o.payee ?? "supplier", now });

  it("refuses under the emergency stop, and holds nothing", () => {
    const db = openDb(":memory:");
    set(db, "freeze");
    expect(beyond(db)).toMatch(/^frozen_by_cfo: /);
    expect(holdRow(db, "lt")).toBeUndefined();
  });

  it("asks the agent's identity: the payee, the Metal rail and USDZ", () => {
    const db = openDb(":memory:");
    expect(beyond(db, { payee: "customer", ref: "a" })).toBe("capability_denied: the sourcing agent may not pay a customer");
    narrow(db, "sourcing", { rails: ["card"] });
    expect(beyond(db, { ref: "b" })).toBe("capability_denied: the sourcing agent may not pay on metal");
    narrow(db, "sourcing", { rails: ["metal", "card"], currencies: ["EUR"] });
    expect(beyond(db, { ref: "c" })).toBe("capability_denied: the sourcing agent may not pay in USDZ");
    expect(heldCents(db, "sourcing")).toBe(0);
  });

  it("applies the velocity limits", () => {
    const db = openDb(":memory:");
    expect(beyond(db, { cents: 401 })).toMatch(/^velocity_exceeded: 4\.01 USDZ in an hour, the limit is 4\.00 USDZ/);
    expect(holdRow(db, "lt")).toBeUndefined();
  });
});

describe("a changed audit log", () => {
  let fx: CheckpointFixture | undefined;
  afterEach(() => { fx?.restore(); fx = undefined; });
  const cut = (db: DB) => {
    for (const n of AUDIT_GUARDS) db.exec(`DROP TRIGGER IF EXISTS ${n}`);
    db.prepare("DELETE FROM audit_log WHERE seq = (SELECT MAX(seq) FROM audit_log)").run();
  };

  it("refuses a reservation and a let-through's hold, saying it is a payment that waits", () => {
    fx = useCheckpointKey();
    const db = openDb(":memory:");
    bind(db, "support", { cap: "0.10", budget: "4.00" });
    audit(db, "system", "note", null, { n: 1 }, now);
    expect(writeCheckpoint(db)).toMatchObject({ ok: true });
    cut(db);
    expect(reserveSpend(db, { agent: "support", rail: "metal", cents: 10, ref: "r", now })).toMatch(/^audit_checkpoint_mismatch: .*; no payment until a person has checked it/);
    expect(holdBeyondCap(db, { agent: "sourcing", cents: 10, ref: "lt", payee: "supplier", now })).toMatch(/^audit_checkpoint_mismatch: .*; no payment until a person has checked it/);
  });
});

describe("a card purchase under a hold", () => {
  const card = (db: DB, agent: string, hours: string | null) =>
    db.prepare("INSERT INTO cards (agent, cardholder_id, card_id, last4, nickname, currency, per_tx_cents, monthly_cents, status, synced_at, created_at, hours) VALUES (?, 'ch', ?, '0000', 'test', 'EUR', 10000, 100000, 'ACTIVE', ?, ?, ?)")
      .run(agent, `card-${agent}`, now.toISOString(), now.toISOString(), hours);

  it("outside the card's hours charges nothing and records the refusal with its amount and merchant", async () => {
    const db = openDb(":memory:");
    card(db, "support", "Mon-Fri 09:00-17:00 UTC");
    let charged = false;
    await expect(chargeUnderHold(db, "support", 500, saturday, async () => { charged = true; return approvedTx(500); })).rejects.toThrow(/^outside_card_hours: /);
    expect(charged).toBe(false);
    const row = db.prepare("SELECT payload_json FROM audit_log WHERE event = 'card.purchase_refused'").get() as { payload_json: string };
    expect(JSON.parse(row.payload_json)).toMatchObject({ merchant: "merchants", amount: "5.00", currency: "EUR" });
    expect(db.prepare("SELECT COUNT(*) AS n FROM holds").get()).toEqual({ n: 0 });
  });

  it("asks whether the agent may pay merchants, and throws the refusal without its code", async () => {
    const db = openDb(":memory:");
    narrow(db, "support", { payees: ["customer"] });
    let charged = false;
    await expect(chargeUnderHold(db, "support", 500, now, async () => { charged = true; return approvedTx(500); })).rejects.toThrow(/^the support agent may not pay a merchants$/);
    expect(charged).toBe(false);
    narrow(db, "support", { payees: ["customer", "merchants"] });
    set(db, "stop.support");
    await expect(chargeUnderHold(db, "support", 500, now, async () => approvedTx(500))).rejects.toThrow(/^the support agent was stopped automatically \(velocity limit\); it buys nothing until the CFO lifts the stop with Face ID$/);
  });

  it("holds under a reference naming the agent, the time and a short id", async () => {
    const db = openDb(":memory:");
    await chargeUnderHold(db, "support", 500, now, async () => approvedTx(500));
    const { ref } = db.prepare("SELECT ref FROM holds").get() as { ref: string };
    expect(ref).toMatch(new RegExp(`^card:support:${now.toISOString()}:[0-9a-f]{8}$`));
  });
});

describe("releasing and recovering holds", () => {
  it("stores at most 300 characters of a release's reason", () => {
    const db = openDb(":memory:");
    expect(reserveSpend(db, { agent: "treasury", rail: "metal", cents: 10, ref: "r", now })).toBeNull();
    releaseHold(db, "r", "x".repeat(400), now);
    expect(holdRow(db, "r")).toMatchObject({ status: "RELEASED", reason: "x".repeat(300) });
  });

  it("settles a hold whose sweep is pending or held on chain, keeps one only planned, releases a refused one, and records it", () => {
    const db = openDb(":memory:");
    for (const [ref, outcome] of [["pending", "PENDING"], ["held", "HELD"], ["planned", "PLANNED"], ["refused", "REFUSED"]] as const) {
      expect(reserveSpend(db, { agent: "treasury", rail: "metal", cents: 10, ref, now })).toBeNull();
      sweep(db, ref, 10, outcome);
    }
    expect(recoverHolds(db, now)).toEqual({ settled: 2, released: 1, open: 1 });
    expect(holdRow(db, "pending")?.status).toBe("SETTLED");
    expect(holdRow(db, "held")?.status).toBe("SETTLED");
    expect(holdRow(db, "planned")?.status).toBe("HELD");
    expect(holdRow(db, "refused")).toMatchObject({ status: "RELEASED", reason: "refused (found on restart)" });
    const rec = db.prepare("SELECT actor, subject, payload_json FROM audit_log WHERE event = 'holds.recovered'").all() as { actor: string; subject: string; payload_json: string }[];
    expect(rec).toHaveLength(1);
    expect(rec[0]).toMatchObject({ actor: "treasury", subject: "holds" });
    expect(JSON.parse(rec[0]!.payload_json)).toEqual({ settled: 2, released: 1, open: 1 });
  });
});
