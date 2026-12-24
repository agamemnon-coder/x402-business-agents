// Which payment requests of an invoice may have paid it already, from every request and not only the newest
// (cloud/src/billState.ts). The head line, the thread, the invoices' list and Home say "not paid" or "waits for a signature"
// only when this answer is empty. Every state an older request can be in, beside a new one that waits.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as here from "../cloud/src/billState.js";
import * as engine from "../src/policy/blocked.js";
import { homeFigures } from "../cloud/src/portalHome.js";
import { TenantDb, type Table } from "../cloud/src/tenant.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant, B: TestTenant, n = 0, seq = 0;
beforeAll(async () => { c = testCloud({}); A = await c.tenant("northwind"); B = await c.tenant("other-co"); });
afterAll(() => c.close());
type Ev = [event: string, subject: string, payload?: object];
const AT = "2026-12-24T10:00:00.000Z", SHA = "ab".repeat(32);
/** An invoice with these rows of the audit log and these payouts, as a push writes them. */
async function bill(now: { status: string; proposal: string | null }, evs: Ev[], pays: { id: string; status: string; proposal: string }[] = []) {
  const id = `AP-${++n}`, db = new TenantDb(c.env.sql, A.id), put = (t: Table, r: Parameters<TenantDb["insert"]>[1]) => c.env.sql.batch([db.insert(t, r)]), of = (s: string) => (s === "AP" ? id : `${s}-${n}`), body = (o: object) => ({ version: 1, body_json: JSON.stringify(o), body_sha256: SHA });
  const pid = now.proposal && of(now.proposal);
  await put("invoices", { id, vendor: "V", invoice_no: id, due_date: "2026-12-30", currency: "EUR", total: "10.00", status: now.status, doc_sha256: SHA, received_at: AT, updated_at: AT, ...body({ status: now.status, proposal_id: pid }) });
  for (const [event, s, p] of evs) { const o = { ...p } as Record<string, unknown>; if (typeof o.proposal_id === "string") o.proposal_id = of(o.proposal_id);
    await put("audit_rows", { seq: ++seq, ts: AT, actor: "system", event, subject: of(s), payload_json: JSON.stringify(o), prev_hash: "0", row_hash: `h${seq}` }); }
  for (const p of pays) {
    await put("payments", { id: `${p.id}-${n}`, invoice_id: id, status: p.status, updated_at: AT, ...body({}) });
    await put("transactions", { id: `transfer:${p.id}-${n}`, sort_key: `${AT}${n}${p.id}`, at: AT, rail: "awx", direction: "out", currency: "EUR", moved: 0, reconciliation: "none", ...body({ approval: { proposal_id: of(p.proposal) } }) });
  }
  const inv = { id, status: now.status, proposal_id: pid }, why = (await here.unsettledOf(db, [inv])).get(id)!.map((x) => `${x.proposal_id.split("-")[0]} ${x.why}`);
  expect((await here.unsettledOf(new TenantDb(c.env.sql, B.id), [inv])).get(id)!.map((x) => x.why), "another company finds none of these rows").toEqual(pid ? ["unread"] : []);
  return { id, why, home: await homeFigures(db, new Date(AT)) };
}
const filed = (p: string): Ev[] => [["proposal.created", p, { terms_sha256: SHA }], ["ap.status", "AP", { from: "ready", to: "waiting_cfo", proposal_id: p }]];
const back: Ev = ["ap.status", "AP", { from: "waiting_cfo", to: "ready" }];
const block = (check: string): Ev => ["execution.blocked", "P", { check, reason: `r ${check}` }];

describe("every request of an invoice, an older one beside a new one that waits", () => {
  const OPEN: [string, Ev[], { id: string; status: string; proposal: string }[], string[]][] = [
    ["rejected or never signed", [["proposal.expired", "P"], back], [], []],
    ["signed, cancelled before it ran", [["proposal.approved", "P"], ["proposal.cancelled", "P"], back], [], []],
    ["began, then given back by the engine with nothing out", [["proposal.executing", "P"], ["proposal.failed", "P"], back], [], []],
    ["began, and nobody said how it ended", [["proposal.executing", "P"]], [], ["P sent"]],
    ["its answer was lost", [["proposal.executing", "P"], ["proposal.failed", "P"]], [{ id: "r1", status: "submitting", proposal: "P" }], ["P sent"]],
    ["its answer was lost, and then its time was over", [["proposal.executing", "P"], ["proposal.failed", "P"], ["proposal.expired", "P"]], [{ id: "r1", status: "submitting", proposal: "P" }], ["P sent"]],
    ["its answer was lost, and the register has no row", [["proposal.executing", "P"], ["proposal.failed", "P"], ["proposal.expired", "P"]], [], ["P sent"]],
    ["at the bank, whatever the invoice says since", [["proposal.executing", "P"], ["proposal.executed", "P"], back], [{ id: "r1", status: "sent", proposal: "P" }], ["P sent"]],
    ["paid by the bank, and the invoice does not say so", [["proposal.executing", "P"], ["proposal.executed", "P"], back], [{ id: "r1", status: "paid", proposal: "P" }], ["P sent"]],
    ["refused by the bank", [["proposal.executing", "P"], ["proposal.executed", "P"]], [{ id: "r1", status: "failed", proposal: "P" }], []],
    ["refused, and sent once more", [["proposal.executing", "P"], ["proposal.executed", "P"]], [{ id: "r1", status: "cancelled", proposal: "P" }, { id: "r2", status: "processing", proposal: "P" }], ["P sent"]],
    ["in a file for the company's own bank", [["proposal.executing", "P"], ["proposal.executed", "P", { status: "FILED" }]], [], ["P sent"]],
    ...["already_paid", "payout_underway", "filed_at_own_bank", "paid_before_restore"].map((k): [string, Ev[], [], string[]] => [`a check found another payment (${k}), and it was cancelled`, [["proposal.approved", "P"], block(k), ["proposal.cancelled", "P"], back], [], ["P another"]]),
    ["another payment was found, and a later look-up found none", [["proposal.approved", "P"], block("filed_at_own_bank"), ["execution.lookup_clear", "P", { ends: ["filed_at_own_bank"] }], back], [], []],
    ["stopped by a check that says nothing of another payment", [["proposal.approved", "P"], block("eur_floor"), back], [], []],
  ];
  it.each(OPEN)("%s", async (_name, evs, pays, want) => {
    const r = await bill({ status: "waiting_cfo", proposal: "Q" }, [...filed("P"), ...evs, ...filed("Q")], pays);
    expect(r.why).toEqual(want);
    // Home and all that reads its record: nobody is asked to sign over a payment that may be out.
    expect([r.home.stands[r.id], r.home.terms[r.id]]).toEqual(want.length ? ["unfinished", undefined] : [undefined, SHA]);
    // The same request as the newest one: nothing of it is told as waiting for a signature either.
    const own = await bill({ status: "waiting_cfo", proposal: "P" }, [...filed("P"), ...evs.filter((e) => e !== back)], pays);
    if (want.length) expect(own.home.stands[own.id], "told as decided").toBeDefined();
  });
  it("uses the engine's own words", () => { expect([here.BLOCKED_EVENT, here.LOOKUP_CLEAR_EVENT, here.ANOTHER_PAYMENT]).toEqual([engine.BLOCKED_EVENT, engine.LOOKUP_CLEAR_EVENT, engine.ANOTHER_PAYMENT]); });
  it("a request nobody read a word of is not a known one; no request at all is", async () => {
    expect((await bill({ status: "waiting_cfo", proposal: "P" }, [])).why).toEqual(["P unread"]);
    expect((await bill({ status: "ready", proposal: null }, [])).why).toEqual([]);
  });
  it("an expired request after a lost answer keeps its signature and is not over", async () => {
    const r = await bill({ status: "waiting_cfo", proposal: "P" }, [...filed("P"), ["proposal.approved", "P"], ["proposal.executing", "P"], ["proposal.failed", "P"], ["proposal.expired", "P"]]);
    expect(r.home.stands[r.id]).toBe("unfinished");
  });
});
