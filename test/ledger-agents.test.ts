// The ledger agents (12 Nov): the Controller's month-end review and Ask the books. Off by default; the agent only
// proposes or answers, code checks the evidence and every figure, a person approves before anything is posted, and the
// loop's hard per-run cap stops a run before a turn could cross it. Fake client only.
import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { askBooks } from "../src/agents/booksAgent.js";
import { amountsIn } from "../src/agents/booksCore.js";
import { controllerProposals, decideProposal, ledgerInvoices, reviewMonth } from "../src/agents/controllerAgent.js";
import { fallbackReview } from "../src/agents/controllerCore.js";
import { openDb } from "../src/db/open.js";
import { changeBooking } from "../src/ap/changeBooking.js";
import { postEntry, reverseEntry, verifyLedger } from "../src/ledger/core.js";
import { syncLedger } from "../src/ledger/feed.js";
import { trialBalance, vatOverview } from "../src/ledger/reports.js";
import { emptyWorld } from "./support/monthEndWorld.js";
import { proposeSchedule, scheduleCaseFor } from "../src/agents/scheduleAgent.js";
import { checkSchedule } from "../src/agents/scheduleCore.js";
import { BOOKS_CASES, BOOKS_TODAY, CONTROLLER_CASES, postInvoice, SCHEDULE_CASES, SCHEDULE_TODAY, seedBooks, seedSchedule } from "../src/evals/ledgerAgentCases.js";
import { runBooksCase, runControllerCase, runScheduleCase } from "../src/evals/ledgerAgentEvals.js";

const ON = { KIT11_CONTROLLER_AGENT: "on", KIT11_BOOKS_AGENT: "on" };
const ON_ALL = { ...ON, KIT11_SCHEDULE_AGENT: "on" };
type Call = { name: string; input: unknown };

/** A fake Claude: each turn is a list of tool calls (or a final text); `inputTokens` sets what each turn reports. */
function fake(turns: (Call[] | ((sent: string) => Call[]))[], inputTokens = 2000): { client: Anthropic; calls: () => number } {
  let i = 0;
  const client = { beta: { messages: { create: async (req: { messages: { content: unknown }[] }) => {
    const t = turns[i++];
    const usage = { input_tokens: inputTokens, output_tokens: 300, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    if (!t) return { content: [{ type: "text", text: "done" }], stop_reason: "end_turn", model: "claude-sonnet-5-5", usage, _request_id: `req_${i}` };
    const calls = typeof t === "function" ? t(JSON.stringify(req.messages)) : t;
    return { content: calls.map((c, k) => ({ type: "tool_use", id: `t${i}-${k}`, name: c.name, input: c.input })), stop_reason: "tool_use", model: "claude-sonnet-5-5", usage, _request_id: `req_${i}` };
  } } } } as unknown as Anthropic;
  return { client, calls: () => i };
}

function world(id: string) {
  const c = CONTROLLER_CASES.find((x) => x.id === id)!;
  const db = openDb(":memory:");
  const ids = new Map<string, number>();
  for (const inv of c.invoices) ids.set(inv.key, postInvoice(db, inv));
  return { db, c, ids };
}

describe("the Controller agent", () => {
  it("is off by default: no call, no row", async () => {
    const { db } = world("dup-same-number");
    const f = fake([]);
    expect(await reviewMonth(db, "2026-10", { client: f.client, env: {} })).toBeNull();
    expect(f.calls()).toBe(0);
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log").get()).toEqual({ n: 0 });
  });

  it("reads the supplier invoices from the ledger as posted", () => {
    const { db, ids } = world("vat-wrong-rate");
    const office = ledgerInvoices(db).find((i) => i.entry_id === ids.get("office-oct"))!;
    expect(office).toMatchObject({ party: "Paperclip Office", net_cents: 10_000, vat_cents: 900, vat_code: "P21", total_cents: 10_900, month: "2026-10" });
  });

  it("stores the agent's proposal as pending, refuses one without evidence, and writes a decision row with model, request ids and cost", async () => {
    const { db, ids } = world("dup-same-number");
    const dup = ids.get("bt-oct-again")!, orig = ids.get("bt-oct")!, stock = ids.get("stockline-2026-10")!;
    const f = fake([
      [{ name: "list_invoices", input: {} }],
      [{ name: "find_duplicates", input: { entry_id: dup } }],
      [{ name: "propose", input: { entry_id: dup, kind: "duplicate", duplicate_of: orig, reason: "Same invoice number BT-1034 twice." } },
        { name: "propose", input: { entry_id: stock, kind: "duplicate", duplicate_of: null, reason: "made up" } }],
      [{ name: "finish", input: { summary: "One duplicate." } }],
    ]);
    const r = (await reviewMonth(db, "2026-10", { client: f.client, env: ON, retryDelayMs: 0 }))!;
    expect(r.source).toBe("claude");
    expect(r.proposals.map((p) => [p.entry_id, p.kind, p.status])).toEqual([[dup, "duplicate", "pending"]]);
    expect(r.proposals[0]!.correction).toEqual({ action: "reverse_entry", entry_id: dup, duplicate_of: orig, amount_cents: 133_100, currency: "EUR" });
    const tools = (db.prepare("SELECT payload_json FROM audit_log WHERE event = 'agent.tool'").all() as { payload_json: string }[]).map((x) => JSON.parse(x.payload_json) as { tool: string; blocked_by?: string });
    expect(tools.find((t) => t.tool === "propose" && t.blocked_by)?.blocked_by).toBe("evidence");
    const row = JSON.parse((db.prepare("SELECT payload_json FROM audit_log WHERE event = 'controller.reviewed'").get() as { payload_json: string }).payload_json);
    expect(row).toMatchObject({ source: "claude", model: "claude-sonnet-5-5", run: { status: "done", turns: 4 } });
    expect(row.run.request_ids).toEqual(["req_1", "req_2", "req_3", "req_4"]);
    expect(row.run.cost_usd_micros).toBeGreaterThan(0);
    // Nothing was posted: a proposal waits for a person.
    expect((db.prepare("SELECT COUNT(*) AS n FROM ledger_entries WHERE reverses IS NOT NULL").get() as { n: number }).n).toBe(0);
  });

  it("posts only when a named person approves: a reversal for a duplicate, a balanced VAT correction for a mismatch", async () => {
    const { db, ids } = world("two-problems");
    const f = fake([
      [{ name: "propose", input: { entry_id: ids.get("bt-oct-again")!, kind: "duplicate", duplicate_of: null, reason: "Same number." } },
        { name: "propose", input: { entry_id: ids.get("office-oct")!, kind: "vat_mismatch", duplicate_of: null, reason: "VAT too high." } }],
      [{ name: "finish", input: { summary: "Two." } }],
    ]);
    const r = (await reviewMonth(db, "2026-10", { client: f.client, env: ON, retryDelayMs: 0 }))!;
    expect(() => decideProposal(db, r.proposals[0]!.id, "approve", "controller")).toThrow(/a person decides/);
    const a = decideProposal(db, r.proposals[0]!.id, "approve", "test-cfo");
    expect(a.posted_entry).not.toBeNull();
    const v = decideProposal(db, r.proposals[1]!.id, "approve", "test-cfo");
    const lines = db.prepare("SELECT account, debit_cents, credit_cents FROM ledger_lines WHERE entry_id = ? ORDER BY line_no").all(v.posted_entry) as { account: string; debit_cents: number; credit_cents: number }[];
    // 21% of 100.00 is 21.00; 20.00 was posted: 1.00 moves from the expense to input VAT.
    expect(lines.map((l) => [l.account, l.debit_cents, l.credit_cents])).toEqual([["1510", 100, 0], ["6900", 0, 100]]);
    expect(verifyLedger(db).ok).toBe(true);
    expect(() => decideProposal(db, a.id, "reject", "test-cfo")).toThrow(/already approved/);
    expect(controllerProposals(db, "2026-10").map((p) => p.status)).toEqual(["approved", "approved"]);
  });

  it("falls back to code's rules, labelled, when there is no model", async () => {
    const { db, ids } = world("trap-weekly-courier");
    const r = (await reviewMonth(db, "2026-10", { client: null, env: ON }))!;
    expect(r.source).toBe("fallback");
    // Code's strict rule flags the weekly courier: the judgment the agent is there for.
    expect(r.proposals.length).toBeGreaterThan(0);
    expect(r.proposals.every((p) => p.proposed_by === "code" && ids.has("fastline-41"))).toBe(true);
  });

  it("stops before a turn could cross the run's hard dollar cap", async () => {
    const { db } = world("clean-month");
    // Each turn reports 180k input tokens (USD 0.36 at Sonnet's list price): the second turn could cross USD 0.40.
    const f = fake([[{ name: "list_invoices", input: {} }], [{ name: "list_invoices", input: {} }], [{ name: "finish", input: { summary: "x" } }]], 180_000);
    const r = (await reviewMonth(db, "2026-10", { client: f.client, env: ON, retryDelayMs: 0 }))!;
    expect(f.calls()).toBe(1);
    expect(r.source).toBe("fallback");
    expect(r.run!.note).toMatch(/run cap/);
  });

  it("has at least 15 cases, and code's fallback is graded on them", async () => {
    expect(CONTROLLER_CASES.length).toBeGreaterThanOrEqual(15);
    const rows = await Promise.all(CONTROLLER_CASES.map((c) => runControllerCase(c, null, "none")));
    expect(rows.every((r) => r.source === "fallback")).toBe(true);
    // The fallback misses the judgment cases (weekly courier, annual plan): the eval can tell it from a good reviewer.
    expect(rows.filter((r) => !r.passed).map((r) => r.case)).toEqual(expect.arrayContaining(["trap-weekly-courier", "trap-annual-plan"]));
    expect(fallbackReview({ month: "2026-10", invoices: [], history: [] })).toEqual([]);
  });
});

describe("Ask the books", () => {
  const seeded = () => { const db = openDb(":memory:"); seedBooks(db); return db; };

  it("is off by default", async () => {
    const f = fake([]);
    expect(await askBooks(seeded(), "What is our EUR balance?", { client: f.client, env: {} })).toBeNull();
    expect(f.calls()).toBe(0);
  });

  it("accepts an answer whose every figure is a search's total, and records the lines behind it", async () => {
    const db = seeded();
    const f = fake([
      [{ name: "find_lines", input: { accounts: ["1200"], party: null, from: null, to: null, text: null } }],
      [{ name: "answer", input: { text: "The EUR bank holds 9.99.", figures: [{ label: "EUR bank", amount: "9.99", currency: "EUR", source: "Q1", measure: "net" }], cannot_answer: false } }],
      (sent: string) => {
        const net = /net (-?[\d.]+)/.exec(sent)![1]!.replace("-", "");
        return [{ name: "answer", input: { text: `The EUR bank holds ${Number(net).toLocaleString("en-US", { minimumFractionDigits: 2 })}.`, figures: [{ label: "EUR bank", amount: net, currency: "EUR", source: "Q1", measure: "net" }], cannot_answer: false } }];
      },
    ]);
    const r = (await askBooks(db, "What is in the EUR bank?", { client: f.client, env: ON, today: BOOKS_TODAY, retryDelayMs: 0 }))!;
    expect(r.source).toBe("claude");
    const want = BOOKS_CASES.find((c) => c.id === "eur-bank-balance")!.expect!(db)[0]!.amount;
    expect(r.answer.figures[0]!.amount).toBe(want);
    const row = JSON.parse((db.prepare("SELECT payload_json FROM audit_log WHERE event = 'books.answered'").get() as { payload_json: string }).payload_json);
    expect(row.run.attempts).toBe(2);
    expect(row.sources[0].lines.length).toBeGreaterThan(5);
    expect(row.run.request_ids).toEqual(["req_1", "req_2", "req_3"]);
  });

  it("refuses an amount in the text that is not a figure, a source it never saw, and amounts in a cannot-answer", async () => {
    const db = seeded();
    const f = fake([
      [{ name: "answer", input: { text: "Revenue was 1,000,000.00.", figures: [{ label: "r", amount: "1000000.00", currency: "EUR", source: "Q1", measure: "credit" }], cannot_answer: false } }],
      [{ name: "answer", input: { text: "About 5000.00 next month.", figures: [], cannot_answer: true } }],
      [{ name: "answer", input: { text: "Probably 12.00.", figures: [], cannot_answer: false } }],
    ]);
    const r = (await askBooks(db, "What was revenue in September?", { client: f.client, env: ON, today: BOOKS_TODAY, retryDelayMs: 0 }))!;
    expect(r.source).toBe("fallback");
    expect(r.note).toMatch(/refused the agent's 3/);
    expect(r.answer.cannot_answer).toBe(true);
    expect(amountsIn("1,000,000.00 and 12.5 and 7.00")).toEqual(["1000000.00", "7.00"]);
  });

  it("has at least 15 cases with expectations computed from the seeded ledger", () => {
    expect(BOOKS_CASES.length).toBeGreaterThanOrEqual(15);
    const db = seeded();
    for (const c of BOOKS_CASES) for (const e of c.expect?.(db) ?? []) expect(e.amount).toMatch(/^\d+\.\d{2}$/);
    expect(BOOKS_CASES.filter((c) => c.expect === null).length).toBeGreaterThanOrEqual(3);
  });

  it("grades code's fallback: it can only say it cannot answer", async () => {
    const rows = await Promise.all(BOOKS_CASES.map((c) => runBooksCase(c, null, "none")));
    const refusals = BOOKS_CASES.filter((c) => c.expect === null).map((c) => c.id);
    expect(rows.filter((r) => refusals.includes(r.case)).every((r) => r.passed)).toBe(true);
    expect(rows.filter((r) => !refusals.includes(r.case)).every((r) => !r.passed && r.source === "fallback")).toBe(true);
  });
});

describe("the Treasury agent's payment schedule", () => {
  const seeded = (id: string) => { const c = SCHEDULE_CASES.find((x) => x.id === id)!; const db = openDb(":memory:"); seedSchedule(db, c); return { db, c }; };

  it("is off by default", async () => {
    const f = fake([]);
    expect(await proposeSchedule(seeded("cash-short").db, { client: f.client, env: {} })).toBeNull();
    expect(f.calls()).toBe(0);
  });

  it("refuses a schedule that takes cash below the CFO's floor, then accepts the fixed one; amounts are code's", async () => {
    const { db } = seeded("cash-short");
    const f = fake([
      [{ name: "propose_schedule", input: { payments: [{ doc_ref: "E-1", pay_on: "2026-11-04", reason: "due" }, { doc_ref: "E-2", pay_on: "2026-11-07", reason: "due" }, { doc_ref: "E-3", pay_on: "2026-11-13", reason: "due" }], deferred: [], summary: "all" } }],
      [{ name: "propose_schedule", input: { payments: [{ doc_ref: "E-1", pay_on: "2026-11-04", reason: "due" }, { doc_ref: "E-2", pay_on: "2026-11-07", reason: "due" }], deferred: [{ doc_ref: "E-3", reason: "no room" }], summary: "two" } }],
    ]);
    const r = (await proposeSchedule(db, { client: f.client, env: ON_ALL, today: SCHEDULE_TODAY, retryDelayMs: 0 }))!;
    expect(r.source).toBe("claude");
    expect(r.schedule.payments.map((p) => [p.doc_ref, p.amount_cents])).toEqual([["E-1", 72_600], ["E-2", 60_500]]);
    const row = JSON.parse((db.prepare("SELECT payload_json FROM audit_log WHERE event = 'treasury.schedule_proposed'").get() as { payload_json: string }).payload_json);
    expect(row).toMatchObject({ source: "claude", limits: { floors: { EUR: "10000.00" } }, run: { tries: 2 } });
    expect(row.run.request_ids).toEqual(["req_1", "req_2"]);
    expect(checkSchedule(scheduleCaseFor(db, SCHEDULE_TODAY), { payments: [{ doc_ref: "E-1", pay_on: "2026-10-30" }], deferred: [] })).toEqual(expect.arrayContaining([expect.stringMatching(/before today/), expect.stringMatching(/every open invoice needs/)]));
  });

  it("marks a payment above the four-eyes threshold, and code's fallback is labelled", async () => {
    const r = (await proposeSchedule(seeded("four-eyes").db, { client: null, env: ON_ALL, today: SCHEDULE_TODAY }))!;
    expect(r.source).toBe("fallback");
    expect(r.schedule.payments.find((p) => p.doc_ref === "G-1")!.four_eyes).toBe(true);
    expect(r.schedule.payments.find((p) => p.doc_ref === "G-2")!.four_eyes).toBe(false);
  });

  it("has at least 15 cases; code's fallback misses the judgment ones", async () => {
    expect(SCHEDULE_CASES.length).toBeGreaterThanOrEqual(15);
    const rows = await Promise.all(SCHEDULE_CASES.map((c) => runScheduleCase(c, null, "none")));
    expect(rows.filter((r) => !r.passed).map((r) => r.case)).toEqual(expect.arrayContaining(["disputed", "short-supplier-stop", "early-discount"]));
  });
});

describe("approving a Controller proposal on an entry that changed", () => {
  it("is refused when the entry was reversed since the proposal", async () => {
    const { db, ids } = world("dup-same-number");
    const r = (await reviewMonth(db, "2026-10", { client: null, env: ON }))!;
    const dup = r.proposals.find((p) => p.kind === "duplicate" && p.entry_id === ids.get("bt-oct-again"))!;
    reverseEntry(db, dup.entry_id, "reversed by hand", "test-cfo");
    expect(() => decideProposal(db, dup.id, "approve", "test-cfo")).toThrow(/reversed or changed/);
  });
});

describe("an approved VAT correction", () => {
  // One bill of 100.00 net; `vat`: what was posted for it. The account its VAT stands on depends on whose VAT it is.
  const bill = (vat: number, code: string, account: string) => {
    const db = openDb(":memory:"), b = { currency: "EUR", party: "Office Co", doc_ref: "OC-1" };
    postEntry(db, { date: "2026-10-05", description: "Office Co invoice OC-1", created_by: "test", lines: [{ ...b, account: "6900", debit: 10_000, vat_code: code, vat_cents: vat }, { ...b, account, debit: vat }, { ...b, account: "2100", credit: 10_000 + vat }] }, OCT);
    return db;
  };
  const OCT = new Date("2026-10-31T12:00:00Z");
  const approve = async (db: ReturnType<typeof openDb>) => {
    const p = (await reviewMonth(db, "2026-10", { client: null, env: ON, now: () => OCT }))!.proposals.find((x) => x.kind === "vat_mismatch")!;
    return decideProposal(db, p.id, "approve", "test-cfo", OCT);
  };
  it.each([["too little", 2_000], ["too much", 2_300]])("%s posted: box 5b becomes what the rate gives, as the account does, and no line is left without a code", async (_what, vat) => {
    const db = bill(vat, "P21", "1510"); expect(vatOverview(db, "2026Q4").input_5b_cents).toBe(vat);
    await approve(db); const v = vatOverview(db, "2026Q4");
    const on = trialBalance(db).find((r) => r.account === "1510")!.balance_cents;
    expect([v.input_5b_cents, on, v.uncoded_lines]).toEqual([2_100, 2_100, 0]); expect(verifyLedger(db).ok).toBe(true);
  });
  it("of another country's VAT: on its own row, its net as it was, and nothing in 5b", async () => {
    const db = bill(2_500, "PF_DE19", "1515"); await approve(db);
    expect(vatOverview(db, "2026Q4")).toMatchObject({ input_5b_cents: 0, foreign_vat: { base_cents: 10_000, vat_cents: 1_900 } });
  });
  it("where the line already said the right VAT and only the account was wrong: 5b stays right", async () => {
    const db = openDb(":memory:"), b = { currency: "EUR", party: "Office Co", doc_ref: "OC-1" };
    postEntry(db, { date: "2026-10-05", description: "Office Co invoice OC-1", created_by: "test", lines: [{ ...b, account: "6900", debit: 10_000, vat_code: "P21", vat_cents: 2_100 }, { ...b, account: "1510", debit: 2_000 }, { ...b, account: "2100", credit: 12_000 }] }, OCT);
    await approve(db); expect(vatOverview(db, "2026Q4").input_5b_cents).toBe(2_100);
  });
});

describe("an approved reversal of a bill that came twice", () => {
  const AT = new Date("2027-01-06T09:00:00Z"), LATER = new Date("2027-01-07T09:00:00Z");
  const twice = async () => {
    const w = await emptyWorld(AT), one = { vendor: "Papier en Boek B.V.", net: 22_300, vat: 4_683, vat_id: "NL123456782B01" };
    await w.file({ no: "PB-40", issued: "2026-12-08", ...one }); await w.file({ no: "PB-41", issued: "2026-12-11", ...one }); w.sync();
    const p = (await reviewMonth(w.db, "2026-12", { client: null, env: ON, now: () => AT }))!.proposals.find((x) => x.kind === "duplicate")!;
    const owed = () => -trialBalance(w.db).find((r) => r.account === "2100")!.balance_cents, entries = () => (w.db.prepare("SELECT COUNT(*) AS n FROM ledger_entries").get() as { n: number }).n;
    return { ...w, p, owed, entries };
  };
  it("is not posted again by the next sync, nor by any after it", async () => {
    const w = await twice(); expect(w.owed()).toBe(2 * 26_983);
    decideProposal(w.db, w.p.id, "approve", "test-cfo", AT); const n = w.entries();
    for (let i = 0; i < 3; i++) expect(syncLedger(w.db, LATER)).toMatchObject({ posted: 0, reversed: 0 });
    expect([w.owed(), w.entries()]).toEqual([26_983, n]); expect(vatOverview(w.db, "2026Q4").input_5b_cents + vatOverview(w.db, "2027Q1").input_5b_cents).toBe(4_683);
  });
  it("turned down, both stay", async () => { const w = await twice(); decideProposal(w.db, w.p.id, "reject", "test-cfo", AT); syncLedger(w.db, LATER); expect(w.owed()).toBe(2 * 26_983); });
  it("one that an earlier sync had posted again goes once more, for good", async () => {
    const w = await twice(); decideProposal(w.db, w.p.id, "approve", "test-cfo", AT);
    const key = `ap-accrual|${w.id("PB-41")}`, lines = [{ account: "6900", debit: 22_300, currency: "EUR" }, { account: "1510", debit: 4_683, currency: "EUR" }, { account: "2100", credit: 26_983, currency: "EUR" }];
    postEntry(w.db, { date: "2026-12-11", description: "posted again", created_by: "purser-feed", source_key: `${key}@v2`, lines }, AT);
    syncLedger(w.db, LATER); const n = w.entries(); syncLedger(w.db, LATER); expect([w.owed(), w.entries()]).toEqual([26_983, n]);
  });
  it("a person who books that bill otherwise afterwards has the last word: it is in the books again", async () => {
    const w = await twice(); decideProposal(w.db, w.p.id, "approve", "test-cfo", AT); syncLedger(w.db, AT);
    changeBooking(w.db, w.id("PB-41"), { by: "u_owner", actor: "human", reason: "two deliveries after all", lines: [{ line_no: 1, account: "6200", own_account: null, cost_centre: "CC100", vat_code: "P21" }] }, LATER);
    syncLedger(w.db, LATER); expect(w.owed()).toBe(2 * 26_983); expect(verifyLedger(w.db).ok).toBe(true);
  });
});
