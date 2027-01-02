// Whenever the bank holds money for a bill, nothing that Purser shows, sends or answers says that nothing was paid. Who believes that pays it
// twice. Asked of every page, message and program at once (test/support/saidOfPayment.ts), over records nobody wrote by hand:
//   - real lives: the engine's own code, with a stand-in bank, crashes, lost answers, retries and ledgers put back to an older copy
//     (test/support/paymentLife.ts), and what the cloud gets of it through the push itself;
//   - made lives: every other kind of row the engine writes about a payment (batches, files for the own bank, alarms), in random orders that a
//     small model of the bank allows.
// The bank of the test decides, never the record. FC_SEED=<seed> replays, NEVER_UNPAID_FIRST=1 shows the first failure unshortened; longer: NEVER_UNPAID_RUNS=500 npx vitest run test/payment-never-said-unpaid.test.ts
import { readdirSync, readFileSync, writeSync } from "node:fs";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { billOfPayout } from "../src/ap/bill.js";
import { apInvoices } from "../src/ap/store.js";
import { FAULTS } from "../src/chaos/standInAirwallex.js";
import type { DB } from "../src/db/open.js";
import { keepSent, paymentsWithoutPayout } from "../src/payouts/sentBeforeRestore.js";
import { pdfOf } from "./fakes/pdf.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { BILLS, billText, start, T0, World, type Act, type Op, type Start } from "./support/paymentLife.js";
import { ledgerOf, MadeLife } from "./support/madeLife.js";
import { push } from "./support/pushed.js";
import { saysOf, type Says } from "./support/saidOfPayment.js";

const RUNS = Number(process.env.NEVER_UNPAID_RUNS || 25);
/** What is said of a payment that may be out, and of no other. */
const MAY_BE = /may (?:already )?have been paid|may already be out|may be out|kan al betaald zijn|misschien al betaald|not certain|onzeker|betaling van Purser weg/i;
let from: Start, c: TestCloud;
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(T0);
  from = await start(await Promise.all(BILLS.map((b) => pdfOf(billText(b))))); c = testCloud();
}, 120_000);
afterAll(() => { c.close(); vi.useRealTimers(); });

/** The database's statements are freed on a turn of the event loop, and a look over a database in memory never gives one. */
const tidy = () => new Promise<void>((ok) => { setImmediate(ok); });
/** How often a state was reached with money out, so that lives that never get there do not pass for lives that hold. */
const reached: Record<string, number> = {};

/** The bills for which the bank holds money, by invoice: of a request this ledger names, or of one that it was found to be behind
 *  (transfer.ledger_behind). One it forgot whole is in the host's register, which tells it once the bill is filed again (test/support/madeLife.ts `held`). */
function heldFor(w: World): Set<string> {
  const db = w.db, invoices = apInvoices(db), billOf = billOfPayout(db, invoices), out = new Set<string>();
  for (const t of w.held()) {
    const p = db.prepare("SELECT json_extract(terms_json, '$.invoice_no') AS no, terms_sha256 AS sha FROM proposals WHERE json_extract(terms_json, '$.transfer_request_id') = ?").get(t.requestId) as { no: string; sha: string } | undefined
      ?? db.prepare("SELECT json_extract(p.terms_json, '$.invoice_no') AS no, p.terms_sha256 AS sha FROM audit_log a JOIN proposals p ON p.terms_sha256 = json_extract(a.payload_json, '$.approval_sha256') WHERE a.event = 'transfer.ledger_behind' AND json_extract(a.payload_json, '$.later') = ?").get(t.requestId) as { no: string; sha: string } | undefined;
    const i = p && billOf({ invoice_no: p.no, approval_sha256: p.sha }); if (i) out.add(i.id);
  }
  return out;
}
/** What the cloud has of this ledger: the push itself, into a company that had nothing; or `more`, onto what an earlier push of the same ledger left there, as the push takes no row away. */
let into: TestTenant | null = null;
async function copyOf(db: DB, more = false): Promise<string> {
  into ??= await c.tenant("one-life");
  if (!more) for (const t of ["audit_rows", "payments", "transactions", "invoices", "object_history", "ledger_entries", "ledger_lines"]) await c.env.sql.run(`DELETE FROM ${t} WHERE tenant_id = ?`, [into.id]);
  await push(c, db, into); return into.id;
}
async function look(w: World): Promise<void> {
  // The engine asks its host's own record what went out, each time it opens (cloud/src/engine/payoutsKept.ts).
  const sent = new Set(w.sent()); keepSent(w.db, paymentsWithoutPayout(w.db).filter((p) => sent.has(p.request_id)), new Date(w.now));
  const held = heldFor(w); if (!held.size) return;
  const id = await copyOf(w.db); await tidy();
  for (const bill of held) {
    const says = await saysOf(c.env.sql, id, bill, new Date(w.now)); const key = says[0]!.what.split(":")[0]!; reached[key] = (reached[key] ?? 0) + 1;
    const wrong = says.filter((s) => !s.out);
    if (wrong.length) throw new Error(`the bank holds money for ${bill}, and it is said:\n${wrong.map((s) => `  ${s.who}: ${s.what}`).join("\n")}\nafter:\n${w.log.join("\n")}`);
  }
}
const act = (a: Act): Op => ({ op: "act", act: a });
const billNo = fc.constantFrom(1, 1, 1, 1, 2), signs = fc.record({ do: fc.constant("sign" as const), p: fc.nat(2), key: fc.constant("A" as const), over: fc.constant("terms" as const) });
const work = fc.oneof<fc.Arbitrary<Act>[]>(signs, fc.record({ do: fc.constant("retry" as const), p: fc.nat(3) }), fc.constantFrom<Act>({ do: "resume" }, { do: "reconcile" }, { do: "sync" }, { do: "drain" }), fc.record({ do: fc.constant("propose" as const), i: billNo }));
const anyOp: fc.Arbitrary<Op> = fc.oneof(
  { weight: 10, arbitrary: work.map(act) },
  { weight: 5, arbitrary: fc.record({ op: fc.constant("fault" as const), fault: fc.constantFrom(...FAULTS), path: fc.constantFrom("create" as const, "after_create" as const, "after_create" as const, "any" as const), times: fc.integer({ min: 1, max: 12 }) }) },
  { weight: 3, arbitrary: fc.record({ op: fc.constant("crash" as const), at: fc.constantFrom("write" as const, "call" as const), n: fc.integer({ min: 1, max: 30 }), act: work }) },
  { weight: 2, arbitrary: fc.record({ op: fc.constant("bank" as const), t: fc.nat(3), to: fc.constantFrom("SENT" as const, "PAID" as const, "FAILED" as const) }) },
  { weight: 3, arbitrary: fc.record({ op: fc.constant("tick" as const), minutes: fc.constantFrom(5, 61, 24 * 60) }) },
  { weight: 2, arbitrary: fc.constant<Op>({ op: "copy" }) },
  { weight: 2, arbitrary: fc.record({ op: fc.constant("restore" as const), k: fc.nat(3) }) },
);
const first: Op[] = [act({ do: "file", i: 1 }), act({ do: "propose", i: 0 }), { op: "copy" }];

/** Rows about a payment that change nothing of whether money is out, or that stand beside one that is made here and says it. */
const BESIDE = ["fx.rate_checked", "fx.converted", "fx.adopted", "airwallex.quote", "airwallex.transfer", "airwallex.simulated", "airwallex.payout_skipped", "airwallex.unavailable", "transfer.fee", "transfer.fee_over_reserve", "transfer.fee_over_ceiling", "transfer.retry", "transfer.retry_stopped",
  "transfer.payee_unconfirmed", "transfer.follow_failed", "transfer.left_to_follow_up", "transfer.maybe_paid_twice", "bank_file.account_set", "bank_statement.unknown_end_to_end_id", "bank_statement.imported", "bank_statement.refused", "batch.line_removed",
  // Asked for, or read again: the row that follows says what was found. And a replacement that was not sent.
  "transfer.adopt_requested", "transfer.recheck_requested", "transfer.rechecked", "transfer.replace_stopped",
  // Of a batch at Airwallex: no answer about a draft (asked again), a line of somebody else's in it, and one that is paid line by line.
  "awx_batch.draft_unsure", "awx_batch.item_not_signed", "awx_batch.line_by_line"];
it("the made lives hold every kind of row the engine writes about a payment", () => {
  const of = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8"), made = of("./support/madeLife.ts").replace(/"(amount_mismatch|currency_mismatch|iban_mismatch|duplicate_booking|booked_before_file|conflicting_restatement|pending|booked|returned|return_reversed)"/g, '"bank_statement.$1"');
  const listed = [...of("../src/engine/events.ts").matchAll(/^ {2}"((?:proposal|transfer|bank_file|bank_statement|batch|payment|execution|airwallex|fx)\.[a-z_]+)"/gm)].map((m) => m[1]!), alarms = [...of("../src/payouts/rowConflict.ts").matchAll(/'((?:transfer|bank_statement)\.[a-z_]+)'/g)].map((m) => m[1]!);
  // And all that the executors and the payouts' own code name, in the list of the engine's events or not: a batch at Airwallex is in no such list.
  const code = ["executors", "payouts"].flatMap((d) => readdirSync(new URL(`../src/${d}/`, import.meta.url)).map((f) => of(`../src/${d}/${f}`))).join("\n"), named = [...code.matchAll(/"((?:awx_batch|transfer|payment|execution|batch)\.[a-z_]+)"/g)].map((m) => m[1]!);
  expect(listed.length).toBeGreaterThan(50); expect(named.filter((e) => e.startsWith("awx_batch.")).length).toBeGreaterThan(10);
  expect([...new Set([...listed, ...alarms, ...named])].filter((e) => !made.includes(`"${e}"`) && !BESIDE.includes(e))).toEqual([]);
  expect(BESIDE.filter((e) => made.includes(`"${e}"`)), "named as left out, and made").toEqual([]);
});

describe("a bill for which the bank holds money is never said to be unpaid", () => {
  it("over the engine's own lives", async () => {
    await fc.assert(fc.asyncProperty(fc.boolean(), fc.array(anyOp, { minLength: 3, maxLength: 12, size: "max" }), async (sandbox, ops) => {
      const w = new World(from, sandbox, (ms) => { vi.setSystemTime(ms); });
      try { for (const o of [...first, ...ops]) { await w.apply(o); await look(w); } } finally { w.close(); }
    }), { numRuns: RUNS });
    if (process.env.NEVER_UNPAID_RUNS) writeSync(2, `reached ${JSON.stringify(reached)}\n`);
    for (const k of ["unfinished", "signed"]) expect(reached[k] ?? 0, JSON.stringify(reached)).toBeGreaterThan(0);
  }, 7_200_000);

  // Found by seed 14: a file that an owner threw away had been uploaded after all, and the file made after it came back from the bank.
  it.each([["the later file's money was sent back", ["its bank sends it back"]], ["the later file was taken", []]] as const)("a file thrown away was paid all the same: %s", async (_how, more) => {
    const m = new MadeLife(), file = (x: number) => { m.take("file", x); m.take("approve"); m.take("its file is made"); };
    file(5); m.take("the file is thrown away"); file(5);
    m.take("somebody took the file, and the bank carried it out"); if (more.length) m.take("the statement says so", 2);
    m.take("found after it was closed"); for (const s of more) m.take(s);
    expect(m.held()).toContain("rid");
    const { db, bill } = await ledgerOf(m);
    try { const says = await saysOf(c.env.sql, await copyOf(db), bill, new Date(T0 + 864e5 * 20)); expect(says.filter((s) => !s.out)).toEqual([]); } finally { db.close(); }
  });

  // Found by seed 20261202: the bank sent it back, took that back again, and the ledger was put back to a copy from in between.
  it("sent back, and the return taken back: a ledger put back to the day between knows only of the return", async () => {
    const m = new MadeLife(); m.take("file", 5); for (const s of ["approve", "guard holds", "its file is made", "somebody took the file, and the bank carried it out", "the statement says so", "its bank sends it back", "a copy is kept", "the return is taken back", "the ledger is put back"]) m.take(s, s === "the statement says so" ? 2 : 0);
    expect(m.held()).toContain("rid");
    const { db, bill } = await ledgerOf(m);
    try { const says = await saysOf(c.env.sql, await copyOf(db), bill, new Date(T0 + 864e5 * 20)); expect(says.filter((s) => !s.out)).toEqual([]); } finally { db.close(); }
  });

  // Found by seed 20270101: the own bank paid it, and a payment of it before that is in a batch whose end nobody saw.
  it("paid by the own bank, while another payment of it may be out: both are said, so that somebody looks whether it was paid twice", async () => {
    const m = new MadeLife(); m.take("file", 1); m.take("approve"); m.take("it is in a batch nobody here knows"); m.take("nobody told"); m.take("its time is over", 0); m.take("the checks hold it"); m.take("that batch is booked, and then no longer listed"); m.take("let go"); m.take("file", 5); m.take("approve"); m.take("a check stops it", 8); m.take("its file is made"); m.take("somebody took the file, and the bank carried it out"); m.take("the statement says so", 2);
    expect(m.held().length).toBe(2);
    const { db, bill } = await ledgerOf(m);
    try { const says = await saysOf(c.env.sql, await copyOf(db), bill, new Date(T0 + 864e5 * 20)); expect(says.filter((s) => !s.out)).toEqual([]); for (const who of ["Ask Purser, en: is it paid", "Ask Purser, nl: is it paid", "Copilot: get_invoice", "Copilot: route_money_out", "the pane in Office, nl"]) expect(says.find((s) => s.who === who)!.what, who).toMatch(/whether it was paid twice|of hij twee keer betaald is/); } finally { db.close(); }
  });

  it("over every kind of row it writes about a payment, in the orders the bank allows; and once the bank has nothing and said so, no page says that it may have been paid", async () => {
    const steps: Record<string, number> = {}, stood: Record<string, number> = {};
    await fc.assert(fc.asyncProperty(fc.array(fc.tuple(fc.nat(9_999), fc.nat(9_999)), { minLength: 4, maxLength: 26, size: "max" }), async (ops) => {
      const m = new MadeLife(); let more = false;
      for (const [k, x] of ops) {
        m.step(k, x); more &&= m.did.at(-1) !== "the ledger is put back";
        const held = m.held().length > 0, settled = m.settled(); if (!held && !settled) continue;
        const { db, bill } = await ledgerOf(m); let says: Says[];
        try { says = await saysOf(c.env.sql, await copyOf(db, more), bill, new Date(T0 + 864e5 * 20)); more = true; } finally { db.close(); }
        const wrong = held ? says.filter((s) => !s.out) : says.filter((s) => MAY_BE.test(s.what)), key = held ? says[0]!.what.split(":")[0]! : "settled"; stood[key] = (stood[key] ?? 0) + 1; await tidy();
        if (wrong.length) throw new Error(`the bank holds ${held ? `money for it (${m.held().join(", ")})` : "nothing of it, and said so"}, and it is said:\n${wrong.map((s) => `  ${s.who}: ${s.what}`).join("\n")}\nafter: ${m.did.join("; ")}\n${m.r.log.map((l) => `  = ${l.event} ${l.subject} ${JSON.stringify(l.payload)}`).join("\n")}\n  = ${m.r.status} ${m.r.pid} ${JSON.stringify([m.r.payouts, m.r.batches, m.r.word])}`);
      }
      for (const d of m.did) steps[d] = (steps[d] ?? 0) + 1;
    }), { numRuns: RUNS * 6, endOnFailure: process.env.NEVER_UNPAID_FIRST === "1" });
    if (process.env.NEVER_UNPAID_RUNS) writeSync(2, `reached ${JSON.stringify([stood, steps])} ${Math.round(process.memoryUsage().rss / 1e6)} MB\n`);
    expect(Object.keys(stood).length, JSON.stringify(stood)).toBeGreaterThan(4); expect(stood.settled).toBeGreaterThan(RUNS);
  }, 7_200_000);
});
