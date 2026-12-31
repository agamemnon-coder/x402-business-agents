// Whenever the bank holds money for a bill, nothing that Purser shows, sends or answers says that nothing was paid. Who believes that pays it
// twice. Asked of every page, message and program at once (test/support/saidOfPayment.ts), over records nobody wrote by hand:
//   - real lives: the engine's own code, with a stand-in bank, crashes, lost answers, retries and ledgers put back to an older copy
//     (test/support/paymentLife.ts), and what the cloud gets of it through the push itself;
//   - made lives: every other kind of row the engine writes about a payment (batches, files for the own bank, alarms), in random orders that a
//     small model of the bank allows.
// The bank of the test decides, never the record. FC_SEED=<seed> replays; longer: NEVER_UNPAID_RUNS=500 npx vitest run test/payment-never-said-unpaid.test.ts
import { readFileSync, writeSync } from "node:fs";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { billOfPayout } from "../src/ap/bill.js";
import { apInvoices } from "../src/ap/store.js";
import { FAULTS } from "../src/chaos/standInAirwallex.js";
import { batchesFor } from "../src/cloudsync/client.js";
import type { DB } from "../src/db/open.js";
import { keepSent, paymentsWithoutPayout } from "../src/payouts/sentBeforeRestore.js";
import { pdfOf } from "./fakes/pdf.js";
import { testCloud, type TestCloud } from "./support/cloud.js";
import { BILLS, billText, start, T0, World, type Act, type Op, type Start } from "./support/paymentLife.js";
import { BILL, MadeLife } from "./support/madeLife.js";
import { saysOf } from "./support/saidOfPayment.js";

const RUNS = Number(process.env.NEVER_UNPAID_RUNS || 25);
let from: Start, c: TestCloud, n = 0;
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(T0);
  from = await start(await Promise.all(BILLS.map((b) => pdfOf(billText(b))))); c = testCloud(); await c.tenant("life-0");
}, 120_000);
afterAll(() => { c.close(); vi.useRealTimers(); });

/** The database's statements are freed on a turn of the event loop, and a look over a database in memory never gives one. */
const tidy = () => new Promise<void>((ok) => { setImmediate(ok); });
/** How often a state was reached with money out, so that lives that never get there do not pass for lives that hold. */
const reached: Record<string, number> = {};

/** The bills for which the bank holds money, by invoice: of a request this ledger names. One it forgot whole, and nobody filed again, is on no record. */
function heldFor(w: World): Set<string> {
  const db = w.db, invoices = apInvoices(db), billOf = billOfPayout(db, invoices), out = new Set<string>();
  for (const t of w.held()) {
    const p = db.prepare("SELECT json_extract(terms_json, '$.invoice_no') AS no, terms_sha256 AS sha FROM proposals WHERE json_extract(terms_json, '$.transfer_request_id') = ?").get(t.requestId) as { no: string; sha: string } | undefined;
    const i = p && billOf({ invoice_no: p.no, approval_sha256: p.sha }); if (i) out.add(i.id);
  }
  return out;
}
/** What the cloud has of this ledger: the push itself, into a company of its own. */
async function copyOf(db: DB): Promise<string> {
  const t = await c.tenant(`life-${++n}`);
  for (const b of batchesFor(db, { audit: { seq: 0, hash: null }, ledger: { entry_id: 0, hash: null }, documents: [] } as never)) { const r = await c.req("POST", "/v1/sync", { key: t.key, body: b }); if (r.status !== 200) throw new Error(`the push: ${r.status} ${JSON.stringify(r.json)}`); }
  return t.id;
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
/** The same for a record that no engine wrote, as a push would write it (./support/madeLife.ts). */
async function copyOfMade(m: MadeLife): Promise<string> {
  const id = `t_made${String(++n).padStart(8, "0")}`, sql = c.env.sql, at = "2026-11-10T09:00:00.000Z", sha = "ab".repeat(32), { r } = m;
  await sql.run("INSERT INTO tenants (id, slug, name, created_at) VALUES (?, ?, 'Made', ?)", [id, id.replace("_", "-"), at]);
  const kept = `${JSON.stringify({ id: BILL, vendor: "Molen De Hoop", invoice_no: "MH-24", currency: "EUR", total: "240.00", due_date: "2026-11-02", received_at: at, status: r.status, proposal_id: r.pid, doc_kind: "invoice",
    findings: ["blocked", "needs_review", "needs_vendor"].includes(r.status) ? [{ code: "duplicate", level: "block", detail: "x" }] : [], ...(r.own ? { own_bank: { ...r.own, filed_at: at } } : {}), ...(r.paidAt ? { paid_at: at } : {}) })}`;
  await sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, 'Molen De Hoop', 'MH-24', '2026-11-02', 'EUR', '240.00', ?, '', ?, ?, 1, ?, 'x')", [id, BILL, r.status, at, at, kept]);
  await sql.batch([
    ...r.log.map((l, k) => ({ sql: "INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, ?, ?, ?, ?, 'x', ?)", params: [id, k + 1, at, l.actor, l.event, l.subject, JSON.stringify(l.payload), `${String(k + 1).padStart(16, "0")}`] })),
    ...r.payouts.flatMap((p) => { const status = p.odd && p.status !== "PAID" ? "CONFLICT" : p.status, moved = ["SENT", "PAID"].includes(p.status), tx = { id: `transfer:${p.rid}`, at, rail: "airwallex_transfer", direction: "out", counterparty: "Molen De Hoop", description: "Invoice MH-24", amount: "240.00", currency: "EUR", moved, status: p.status, invoice: { ap_id: BILL }, approval: { required: true, decision: "APPROVED", method: "passkey", proposal_id: p.pid, terms_sha256: sha, approved_at: at }, booking: { entry_ids: [], booked: null }, proof: null };
      return [{ sql: "INSERT INTO payments (tenant_id, id, invoice_id, status, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, ?, ?, 1, ?, 'x')", params: [id, p.rid, BILL, status.toLowerCase(), at, JSON.stringify({ request_id: p.rid, transfer_id: p.transfer_id, status })] },
        ...(p.status === "UNKNOWN" ? [] : [{ sql: "INSERT INTO transactions (tenant_id, id, sort_key, at, rail, direction, currency, moved, reconciliation, version, body_json, body_sha256) VALUES (?, ?, ?, ?, 'airwallex_transfer', 'out', 'EUR', ?, 'not_applicable', 1, ?, 'x')", params: [id, tx.id, `${at}|${tx.id}`, at, moved ? 1 : 0, JSON.stringify(tx)] }])]; }),
  ]);
  return id;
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

/** Rows about a payment that change nothing of whether money is out, or that say it beside one that is made here. */
const BESIDE = ["fx.rate_checked", "fx.converted", "fx.adopted", "airwallex.quote", "airwallex.transfer", "airwallex.simulated", "airwallex.payout_skipped", "airwallex.unavailable", "transfer.fee", "transfer.fee_over_reserve", "transfer.fee_over_ceiling", "transfer.retry", "transfer.retry_stopped",
  "transfer.held_before_create", "transfer.payee_unconfirmed", "transfer.follow_failed", "transfer.left_to_follow_up", "transfer.maybe_paid_twice", "bank_file.account_set", "bank_statement.unknown_end_to_end_id", "bank_statement.imported", "bank_statement.refused", "batch.line_removed"];
it("the made lives hold every kind of row the engine writes about a payment", () => {
  const of = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8"), made = of("./support/madeLife.ts").replace(/`(bank_statement)\.\$\{odd[^`]*`/, "").replace(/"(amount_mismatch|currency_mismatch|iban_mismatch|duplicate_booking|booked_before_file|conflicting_restatement|pending|booked)"/g, '"bank_statement.$1"');
  const written = [...of("../src/engine/events.ts").matchAll(/^ {2}"((?:proposal|transfer|bank_file|bank_statement|batch|airwallex|fx)\.[a-z_]+)"/gm)].map((m) => m[1]!), alarms = [...of("../src/payouts/rowConflict.ts").matchAll(/'((?:transfer|bank_statement)\.[a-z_]+)'/g)].map((m) => m[1]!);
  expect(written.length).toBeGreaterThan(50); expect([...written, ...alarms, "transfer.sent_before_restore"].filter((e) => !made.includes(`"${e}"`) && !BESIDE.includes(e))).toEqual([]);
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

  it("over every kind of row it writes about a payment, in the orders the bank allows", async () => {
    const steps: Record<string, number> = {}, stood: Record<string, number> = {};
    await fc.assert(fc.asyncProperty(fc.array(fc.tuple(fc.nat(9_999), fc.nat(9_999)), { minLength: 4, maxLength: 26, size: "max" }), async (ops) => {
      const m = new MadeLife();
      for (const [k, x] of ops) {
        m.step(k, x);
        if (!m.held().length) continue;
        const made = await copyOfMade(m), says = await saysOf(c.env.sql, made, BILL, new Date(T0)), wrong = says.filter((s) => !s.out), key = says[0]!.what.split(":")[0]!; stood[key] = (stood[key] ?? 0) + 1;
        await tidy(); for (const t of ["audit_rows", "payments", "transactions", "invoices"]) await c.env.sql.run(`DELETE FROM ${t} WHERE tenant_id = ?`, [made]);
        if (wrong.length) throw new Error(`the bank holds money for it, and it is said:\n${wrong.map((s) => `  ${s.who}: ${s.what}`).join("\n")}\nafter: ${m.did.join("; ")}\n${m.r.log.map((l) => `  = ${l.event} ${l.subject} ${JSON.stringify(l.payload)}`).join("\n")}\n  = ${m.r.status} ${JSON.stringify(m.r.payouts)}`);
      }
      for (const d of m.did) steps[d] = (steps[d] ?? 0) + 1;
    }), { numRuns: RUNS * 6 });
    if (process.env.NEVER_UNPAID_RUNS) writeSync(2, `reached ${JSON.stringify([stood, steps])} ${Math.round(process.memoryUsage().rss / 1e6)} MB\n`);
    expect(Object.keys(stood).length).toBeGreaterThan(3);
  }, 7_200_000);
});
