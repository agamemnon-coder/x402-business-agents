// Purser Cloud's answers to Claude about payments and policy (cloud/src/claude/insight.ts): a payment in plain words for
// each direction, with or without an invoice, an approval given or still missing, a booking or none, flags and proof;
// and the CFO policy from the company's own rows: each agent's card as issued with a raise on top, settings, decisions.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { auditTrail, cfoPolicy, explain, spendBy } from "../cloud/src/claude/insight.js";
import { dashboard } from "../cloud/src/dashboard.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

type Tx = Parameters<typeof explain>[0];
const tx = (over: Partial<Tx> = {}): Tx => ({
  id: "transfer:req-1", at: "2026-11-02T10:00:00Z", direction: "out", amount: "1850.00", currency: "EUR", counterparty: "Bergtex Textil GmbH", rail: "airwallex_transfer", rail_label: "Airwallex transfer",
  status: "PAID", status_words: "paid", description: "Invoice BTX-1", moved: true,
  approval: { required: true, authority: "the CFO's approval of the exact terms", proposal_id: "P-0004", terms_sha256: "b6a6c04e4d8b45066c114ba3", decision: "APPROVED", method: "passkey", approved_at: "2026-11-02T09:59:00Z" },
  booking: { booked: "-1850.00", entry_ids: [7, 8], accounts: ["2100", "1200"] }, reconciliation: "matched", reconciliation_words: "booked and matched", flags: [], proof: "tr_1",
  invoice: { ap_id: "inv_1", supplier_no: "BTX-1", vendor: "Bergtex Textil GmbH", document: null },
  ...over,
} as unknown as Tx);
const trail = { payment: { id: "x" }, steps: [], books: [] };

describe("a payment in plain words", () => {
  it("money out for an invoice, approved with Face ID, booked in two entries, with its proof", () => {
    const e = explain(tx(), trail);
    expect(e.sentence).toBe("The company paid Bergtex Textil GmbH EUR 1,850.00 on 2 Nov 2026 for invoice BTX-1 (inv_1) via Airwallex transfer; paid.");
    expect(e.lines).toEqual([
      "The CFO approved P-0004 on 2 Nov 2026 by signing its exact terms with Face ID (terms b6a6c04e4d8b…).",
      "Booked in ledger entries 7, 8 (accounts 2100, 1200).",
      "Reconciliation: Booked for the same amount.",
      "Proof at the rail: tr_1.",
    ]);
  });

  it("money in with no invoice, an approval still missing, one not needed, one booking, flags and no proof", () => {
    const inn = explain(tx({ direction: "in", counterparty: "Ridgeline Outfitters", invoice: null, description: "a deposit", booking: { entry_ids: [3], accounts: ["1200"] } as never, proof: null, flags: ["no_proof"], reconciliation_words: undefined, reconciliation: "missing_rail_record" } as never), trail);
    expect(inn.sentence).toBe("Ridgeline Outfitters paid the company EUR 1,850.00 on 2 Nov 2026 for a deposit via Airwallex transfer; paid.");
    expect(inn.lines).toEqual(["The CFO approved P-0004 on 2 Nov 2026 by signing its exact terms with Face ID (terms b6a6c04e4d8b…).", "Booked in ledger entry 3 (accounts 1200).", "Reconciliation: missing_rail_record; flags: no_proof."]);
    const waiting = explain(tx({ approval: { required: true, authority: "the CFO's approval of the exact terms", proposal_id: null, approved_at: null } as never }), trail);
    expect(waiting.lines[0]).toBe("It needs the CFO's Face ID and has none yet (the CFO's approval of the exact terms).");
    const typed = explain(tx({ approval: { required: true, authority: "a", proposal_id: null, approved_at: "2026-11-02T09:59:00Z", method: "cli", terms_sha256: null } as never }), trail);
    expect(typed.lines[0]).toBe("The CFO approved it on 2 Nov 2026 by signing its exact terms.");
    const own = explain(tx({ direction: "internal", invoice: null, description: "", approval: { required: false, authority: "own accounts: the treasury agent's sweep rule" } as never, booking: null as never, rail_label: undefined, status_words: undefined, reconciliation_words: undefined, reconciliation: undefined } as never), trail);
    expect(own.sentence).toBe("EUR 1,850.00 moved between the company's own accounts on 2 Nov 2026 via airwallex_transfer; PAID.");
    expect(own.lines.slice(0, 3)).toEqual(["No CFO approval was needed: own accounts: the treasury agent's sweep rule.", "Not booked yet.", "Reconciliation: unknown."]);
    const noNo = explain(tx({ invoice: { ap_id: null, supplier_no: null, vendor: "x", document: null } } as never), trail);
    expect(noNo.sentence).toMatch(/ for invoice via Airwallex transfer; paid\.$/);
  });
});

describe("the CFO policy from the company's rows", () => {
  let c: TestCloud, t: TestTenant, db: TenantDb, seq = 0;
  const row = (actor: string, event: string, subject: string | null, payload: Record<string, unknown>, ts = "2026-11-01T10:00:00Z") => {
    seq++;
    return db.insert("audit_rows", { seq, ts, actor, event, subject, payload_json: JSON.stringify(payload), prev_hash: "0", row_hash: `h${seq}` });
  };
  beforeEach(async () => { c = testCloud(); t = await c.tenant("acme"); db = new TenantDb(c.env.sql, t.id); seq = 0; });
  afterEach(() => c.close());

  it("each card as issued with a raise on top, the newest value of each setting, every policy version and the decisions", async () => {
    await db.apply([
      row("system", "card.issued", "sourcing", { agent: "sourcing", limits: "30.00 / 100.00", last4: "2222" }),
      row("system", "card.issued", null, { agent: "support", limits: "60.00 / 150.00", currency: "EUR", last4: "1111" }),
      row("system", "card.issued", null, {}),
      row("system", "card.issued", "treasury", { agent: "treasury", limits: "" }),
      row("human", "card.limit_changed", "sourcing", { agent: "sourcing", per_purchase: "40.00" }, "2026-11-02T10:00:00Z"),
      row("human", "card.limit_changed", "payer", { agent: "payer", per_purchase: "1.00" }),
      row("human", "card.limit_changed", "support", { agent: "support" }),
      row("human", "setting.changed", "eur_floor", { after: "500.00" }),
      row("treasury", "setting.changed", "eur_floor", { after: "600.00" }, "2026-11-03T10:00:00Z"),
      row("system", "policy.version", null, { version: 1, sha256: "a", changed: "start" }),
      row("system", "policy.version", null, { version: 2, sha256: "b", changed: "card.sourcing.per_tx" }, "2026-11-02T10:00:00Z"),
      row("human", "proposal.approved", "P-1", {}),
      row("human", "proposal.rejected", "P-2", {}),
      row("system", "proposal.expired", "P-3", {}),
    ]);
    const p = await cfoPolicy(db) as { agent_cards: { agent: string; per_purchase: string; per_month: string; currency: string; since: string }[]; settings: { setting: string; value: string }[]; policy_version: { version: number }; policy_history: unknown[]; decisions: Record<string, number>; rules: string[] };
    expect(p.agent_cards.map((x) => [x.agent, x.per_purchase, x.per_month, x.currency])).toEqual([["sourcing", "40.00", "100.00", "EUR"], ["support", "60.00", "150.00", "EUR"]]);
    expect(p.agent_cards[0]!.since).toBe("2026-11-02T10:00:00Z");
    expect(p.settings).toEqual([expect.objectContaining({ setting: "eur_floor", value: "600.00" })]);
    expect(p.policy_version).toMatchObject({ version: 2 });
    expect(p.policy_history).toHaveLength(2);
    expect(p.decisions).toEqual({ approved: 1, rejected: 1, expired: 1 });
    expect(p.rules.some((r) => /cannot approve, pay, change a limit or write to the books/.test(r))).toBe(true);
  });

  it("a company with no rows has the fixed rules and nothing else", async () => {
    const p = await cfoPolicy(db) as { agent_cards: unknown[]; settings: unknown[]; policy_version: unknown; decisions: Record<string, number> };
    expect(p).toMatchObject({ agent_cards: [], settings: [], policy_version: null, decisions: { approved: 0, rejected: 0, expired: 0 } });
  });

  const LIMIT = { key: "ap.alone_eur", proposal_id: "P-LIM", to: "500.00" };
  const TRY_DEFAULT = () => row("system", "policy.system_default", "ap.alone_eur", { value: "250.00", label: "system default of a /try test company (TRY_ALONE_LIMIT), not signed by the CFO" });
  const signedLimit = () => db.apply([
    row("human", "proposal.created", "P-LIM", { kind: "policy_change", terms_sha256: "ab" }), row("human", "proposal.approved", "P-LIM", { method: "passkey", terms_sha256: "ab" }),
    row("human", "proposal.executing", "P-LIM", {}), row("human", "policy.changed", "ap.alone_eur", LIMIT), row("human", "proposal.executed", "P-LIM", {})]);

  it("the first rule names the limit in force and who set it; with none, or one nobody signed for, the CFO signs every invoice", async () => {
    const first = async () => (await cfoPolicy(db) as { rules: string[] }).rules[0]!;
    const EVERY = "Every supplier invoice is paid only after the CFO signs its exact terms (payee, account, amount, currency) with Face ID. A changed term needs a new signature.";
    expect(await first()).toBe(EVERY);
    // A change that names no signed proposal is no limit.
    await db.apply([row("human", "policy.changed", "ap.alone_eur", { ...LIMIT, proposal_id: "P-NO" })]);
    expect(await first()).toBe(EVERY);
    await signedLimit();
    expect(await first()).toMatch(/Up to EUR 500\.00 Purser's code may pay a supplier invoice alone.*a limit the CFO signed, P-LIM.*Above it.*the CFO signs its exact terms/);
    expect(await first()).not.toMatch(/Every supplier invoice/);
    // A default written after a person's change is no limit either (src/lib/aloneRule.ts).
    await db.apply([TRY_DEFAULT()]);
    expect(await first()).toBe(EVERY);
  });

  it("a test company's own default is named as a limit nobody signed", async () => {
    await db.apply([TRY_DEFAULT()]);
    expect((await cfoPolicy(db) as { rules: string[] }).rules[0]).toMatch(/Up to EUR 250\.00 .*(not signed|nobody signed)/i);
  });

  it("an invoice Purser paid within the limit is never counted as one the CFO approved, in the breakdown and on the dashboard", async () => {
    const put = (id: string, amount: string, approval: Record<string, unknown>) => db.insert("transactions", { id, sort_key: id, at: "2026-11-10T00:00:00Z", rail: "airwallex_transfer", direction: "out", currency: "EUR", moved: 1, reconciliation: "matched", version: 1, body_sha256: "",
      body_json: JSON.stringify(tx({ id, at: "2026-11-10T00:00:00Z", amount, fee: null, approval: approval as never })) });
    await db.apply([put("t1", "1850.00", { required: true, authority: "the CFO's approval of the exact terms" }), put("t2", "484.00", { required: false, authority: "Purser's code, within the limit to pay alone" })]);
    const want = [{ key: "invoices", label: "Supplier invoices, CFO-approved", amount: "1850.00", count: 1 }, { key: "invoices_alone", label: "Supplier invoices, paid by Purser within the limit", amount: "484.00", count: 1 }];
    expect((await spendBy(db, "agent", null, null) as { items: unknown[] }).items).toMatchObject(want);
    expect((await dashboard(db) as { spend: unknown[] }).spend).toMatchObject(want);
  });

  it("a payment's trail: each row that names it, the bank's words for its own steps, and its bookings", async () => {
    await db.apply([
      row("awx-executor", "transfer.created", "tr_1", { amount: "EUR 1850.00" }),
      row("awx-executor", "transfer.fee", "tr_1", { fee: "EUR 13.41", fee_max: "EUR 20.00" }),
      row("awx-executor", "transfer.fee", "tr_1", { fee: "EUR 13.41" }),
      row("awx-executor", "transfer.status", "tr_1", { status: "PAID" }),
      row("system", "proposal.executing", "P-0004", {}),
      row("treasury", "ap.review_note", "inv_1", { by: "code", status: "ready_to_pay" }),
      row("human", "ap.review_note", "inv_1", { status: "on_hold" }),
      row("human", "something.else_happened", "P-0004", {}),
      row("human", "unrelated.row", "P-9999", {}),
    ]);
    const tr = await auditTrail(db, tx({ booking: { entry_ids: [], accounts: [] } as never })) as { steps: { event: string; who: string; text: string }[]; books: unknown[]; payment: { status: string } };
    const text = Object.fromEntries(tr.steps.map((s, i) => [`${i}:${s.event}`, s.text]));
    expect(tr.steps.map((s) => s.event)).not.toContain("unrelated.row");
    expect(text["0:transfer.created"]).toBe("Transfer tr_1 created at the bank");
    expect(text["1:transfer.fee"]).toBe("The bank's fee: EUR 13.41 (at most EUR 20.00 was approved)");
    expect(text["2:transfer.fee"]).toBe("The bank's fee: EUR 13.41");
    expect(text["3:transfer.status"]).toBe("Transfer tr_1 is paid");
    expect(text["4:proposal.executing"]).toBe("P-0004 being carried out");
    expect(text["5:ap.review_note"]).toBe("Checked by Purser's code; status ready to pay");
    expect(text["6:ap.review_note"]).toBe("Checked by a person; status on hold");
    expect(text["7:something.else_happened"]).toBe("something else happened");
    expect(tr.steps.find((s) => s.event === "transfer.status")!.who).toBe("Purser (Airwallex)");
    expect(tr.steps.find((s) => s.event === "something.else_happened")!.who).toBe("The CFO");
    expect(tr.books).toEqual([]);
    expect(tr.payment.status).toBe("paid");
  });
});
