// Which payment requests of an invoice may have paid it already, from every request and not only the newest
// (cloud/src/billState.ts). The head line, the thread, the invoices' list and Home say "not paid" or "waits for a signature"
// only when this answer is empty. Every state an older request can be in, beside a new one that waits.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as here from "../cloud/src/billState.js";
import { ownAnswer } from "../cloud/src/ask/own.js";
import type { Caller } from "../cloud/src/auth.js";
import { pendingApprovals, withStands } from "../cloud/src/claude/insight.js";
import { mcpAnswer } from "../cloud/src/claude/mcp.js";
import * as engine from "../src/policy/blocked.js";
import { homeFigures } from "../cloud/src/portalHome.js";
import { TenantDb, type Table } from "../cloud/src/tenant.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { saysOf } from "./support/saidOfPayment.js";

let c: TestCloud, A: TestTenant, B: TestTenant, n = 0, seq = 0;
beforeAll(async () => { c = testCloud({}); A = await c.tenant("northwind"); B = await c.tenant("other-co"); });
afterAll(() => c.close());
type Ev = [event: string, subject: string, payload?: object];
const AT = "2026-12-24T10:00:00.000Z", SHA = "ab".repeat(32);
/** An invoice with these rows of the audit log and these payouts, as a push writes them. */
async function bill(now: { status: string; proposal: string | null }, evs: Ev[], pays: { id: string; status: string; proposal: string }[] = []) {
  const id = `AP-${++n}`, db = new TenantDb(c.env.sql, A.id), put = (t: Table, r: Parameters<TenantDb["insert"]>[1]) => c.env.sql.batch([db.insert(t, r)]), of = (s: string) => (s === "AP" ? id : `${s}-${n}`), body = (o: object) => ({ version: 1, body_json: JSON.stringify(o), body_sha256: SHA });
  const pid = now.proposal && of(now.proposal);
  await put("invoices", { id, vendor: "V", invoice_no: id, due_date: "2026-12-30", currency: "EUR", total: "10.00", status: now.status, doc_sha256: SHA, received_at: AT, updated_at: AT, ...body({ status: now.status, proposal_id: pid, due_date: "2026-12-30" }) });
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
    ["its payout was closed, and it was begun again since: nobody said how that ended", [["proposal.executing", "P"], ["proposal.failed", "P"], ["proposal.executing", "P"]], [{ id: "r1", status: "cancelled", proposal: "P" }], ["P sent"]],
    ["its payout was closed, it was begun again, and that run failed too", [["proposal.executing", "P"], ["proposal.failed", "P"], ["proposal.executing", "P"], ["proposal.failed", "P"]], [{ id: "r1", status: "cancelled", proposal: "P" }], []],
    ["its answer was lost, and then its time was over", [["proposal.executing", "P"], ["proposal.failed", "P"], ["proposal.expired", "P"]], [{ id: "r1", status: "submitting", proposal: "P" }], ["P sent"]],
    ["its answer was lost, and the register has no row", [["proposal.executing", "P"], ["proposal.failed", "P"], ["proposal.expired", "P"]], [], ["P sent"]],
    ["at the bank, whatever the invoice says since", [["proposal.executing", "P"], ["proposal.executed", "P"], back], [{ id: "r1", status: "sent", proposal: "P" }], ["P out"]],
    ["paid by the bank, and the invoice does not say so", [["proposal.executing", "P"], ["proposal.executed", "P"], back], [{ id: "r1", status: "paid", proposal: "P" }], ["P out"]],
    ["refused by the bank", [["proposal.executing", "P"], ["proposal.executed", "P"]], [{ id: "r1", status: "failed", proposal: "P" }], []],
    ["refused, and sent once more", [["proposal.executing", "P"], ["proposal.executed", "P"]], [{ id: "r1", status: "cancelled", proposal: "P" }, { id: "r2", status: "processing", proposal: "P" }], ["P out"]],
    ["in a file for the company's own bank", [["proposal.executing", "P"], ["proposal.executed", "P", { status: "FILED" }]], [], ["P sent"]],
    ["in a file for its own bank that a person took", [["proposal.executed", "P", { status: "FILED" }], ["bank_file.downloaded", "r1"]], [{ id: "r1", status: "filed", proposal: "P" }], ["P out"]],
    ["in a file nobody took yet", [["proposal.executed", "P", { status: "FILED" }]], [{ id: "r1", status: "filed", proposal: "P" }], ["P sent"]],
    ["in a file that was taken, and its bank sent the money back", [["proposal.executed", "P", { status: "FILED" }], ["bank_file.downloaded", "r1"], ["bank_statement.returned", "r1"]], [{ id: "r1", status: "filed", proposal: "P" }], ["P sent"]],
    ["in a file that was taken, and its bank did not pay it", [["proposal.executed", "P", { status: "FILED" }], ["bank_file.downloaded", "r1"], ["bank_statement.check_cleared", "P", { answer: "not_paid" }]], [{ id: "r1", status: "filed", proposal: "P" }], ["P sent"]],
    ["in a file that was taken, and a person says its bank paid it", [["proposal.executed", "P", { status: "FILED" }], ["bank_file.downloaded", "r1"], ["bank_statement.check_cleared", "P", { answer: "paid" }]], [{ id: "r1", status: "filed", proposal: "P" }], ["P out"]],
    ["at the bank in a state this code does not know", [["proposal.executed", "P"]], [{ id: "r1", status: "approval_recalled", proposal: "P" }], ["P sent"]],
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
  it("what a page says beside the button that signs: another request that is out first, then all that is not known", async () => {
    const U = (why: string, proposal_id = "P-1"): here.Unsettled => ({ proposal_id, why } as here.Unsettled);
    // Its own row says nothing yet: it was only just filed. It began, or paid: the company's records say more than the request does.
    expect([[], [U("unread", "Q")]].map((u) => here.earlierOf(u, "Q"))).toEqual([null, null]);
    expect((["out", "sent", "another"] as const).map((w) => here.earlierOf([U(w, "Q")], "Q"))).toEqual(["unknown", "unknown", "unknown"]);
    expect(here.earlierOf([U("out", "Q"), U("out")], "Q")).toBe("out");
    expect((["out", "sent", "another", "unread"] as const).map((w) => here.earlierOf([U(w)], "Q"))).toEqual(["out", "unknown", "unknown", "unknown"]);
    expect(here.earlierOf([U("unread"), U("out", "P-2"), U("sent", "Q")], "Q")).toBe("out");
  });
  it("the proposals a person signs carry it: one payment, and each line of a batch; another company's never", async () => {
    const r = await bill({ status: "waiting_cfo", proposal: "Q" }, [...filed("P"), ["proposal.executed", "P"], ...filed("Q")], [{ id: "r1", status: "sent", proposal: "P" }]), q = `Q-${n}`, db = new TenantDb(c.env.sql, A.id);
    const one = { id: q, kind: "invoice_payment", status: "PENDING_APPROVAL" }, batch = { id: "B", kind: "payment_batch", status: "PENDING_APPROVAL", batch_card: { lines: [{ id: q }, { id: "other" }] } }, none = async () => [];
    expect(await here.withEarlier(db, one, none)).toEqual({ ...one, earlier: [{ proposal_id: q, state: "out" }] });
    expect(await here.withEarlier(db, batch, none)).toEqual({ ...batch, earlier: [{ proposal_id: q, state: "out" }, { proposal_id: "other", state: "unknown" }] });
    // Filed a moment ago, and not in the company's copy yet: the engine names its invoice.
    expect(await here.withEarlier(db, { id: "new", kind: "supplier_payment", status: "PENDING_APPROVAL" }, async () => [{ id: r.id, proposal: { id: "new" } }])).toMatchObject({ earlier: [{ proposal_id: "new", state: "out" }] });
    expect(await here.withEarlier(db, { ...one, status: "APPROVED" }, none)).not.toHaveProperty("earlier");
    // Nobody names its invoice, as in another company: not known, and nothing of the first company's record.
    expect((await here.withEarlier(new TenantDb(c.env.sql, B.id), one, none)).earlier).toEqual([{ proposal_id: q, state: "unknown" }]);
    // What moves no money has no earlier payment.
    for (const kind of ["policy_change", "supplier_approval"]) expect(await here.withEarlier(db, { ...one, id: "PC", kind }, none)).not.toHaveProperty("earlier");
  });
  it("a request that waits, while the company's own copy says its invoice is paid or its file is made: not known", async () => {
    for (const status of ["paid", "bank_file"]) {
      await bill({ status, proposal: "Q" }, filed("Q")); const p = { id: `Q-${n}`, kind: "invoice_payment", status: "PENDING_APPROVAL" };
      expect((await here.withEarlier(new TenantDb(c.env.sql, A.id), p, async () => [])).earlier, status).toEqual([{ proposal_id: p.id, state: "unknown" }]);
    }
    await bill({ status: "waiting_cfo", proposal: "Q" }, filed("Q")); const p = { id: `Q-${n}`, kind: "invoice_payment", status: "PENDING_APPROVAL" };
    expect(await here.withEarlier(new TenantDb(c.env.sql, A.id), p, async () => [])).toEqual(p);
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

describe("what Purser says in words, here and to another AI, over a payment that may be out", () => {
  beforeEach(() => c.env.sql.run("DELETE FROM invoices WHERE tenant_id = ?", [A.id]));
  const db = () => new TenantDb(c.env.sql, A.id), now = new Date("2027-01-15T10:00:00.000Z"), MAYBE = /may have been paid already|kan al betaald zijn/;
  const ask = async (q: string, l: "en" | "nl" = "en") => (await ownAnswer({ sql: c.env.sql, tenantId: A.id, owner: true, now, origin: "https://app.example" }, q, l, null))!.text;
  const route = async (id: string) => { const r = await mcpAnswer({ origin: "https://app.example", company: "N", demo: false, engine: {} as never, now, db: db(), caller: { tenantId: A.id, kind: "key", principal: "k", scopes: new Set(["read"]) as Caller["scopes"], user: null, purpose: "claude-propose" } },
    JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "route_money_out", arguments: { invoice_id: id } } }), new Headers({ "mcp-protocol-version": "2025-11-25" }));
    return (r.body as { result: { content: { text: string }[]; structuredContent: { route: string; next_tool: string | null } } }).result; };
  const lineOf = (text: string, id: string) => text.split("\n").find((x) => x.includes(`[${id}]`)) ?? "";
  for (const status of ["ready", "needs_review", "rejected", "waiting_cfo"]) it(`${status}: never ready to pay, never "nothing waits", and no second one is filed`, async () => {
    const r = await bill({ status, proposal: status === "waiting_cfo" ? "Q" : null }, [...filed("P"), ["proposal.approved", "P"], block("paid_before_restore"), ["proposal.cancelled", "P"], back, ...(status === "waiting_cfo" ? filed("Q") : [])]);
    expect(r.why).toEqual(["P another"]);
    for (const l of ["en", "nl"] as const) {
      expect(await ask(l === "en" ? `Is ${r.id} paid?` : `Is ${r.id} betaald?`, l)).toMatch(MAYBE);
      expect(lineOf(await ask(l === "en" ? "What waits for me?" : "Wat wacht op mij?", l), r.id)).toMatch(MAYBE);
    }
    if (status !== "rejected") expect(lineOf(await ask("Which invoices are overdue?"), r.id)).toMatch(MAYBE);
    const [i] = await withStands(db(), [{ id: r.id, status, proposal_id: status === "waiting_cfo" ? `Q-${n}` : null }]);
    expect(i).toMatchObject({ payment: "unfinished" }); expect(i!.status_words).toMatch(MAYBE);
    const p = await pendingApprovals(db(), "https://app.example") as { invoices: { id: string }[]; held: { id: string; state: string }[] };
    expect(p.invoices.some((x) => x.id === r.id)).toBe(false); expect(p.held.find((x) => x.id === r.id)).toMatchObject({ state: "unfinished" });
    const m = await route(r.id); expect(m.structuredContent).toMatchObject({ route: "held", next_tool: "get_invoice" }); expect(m.content[0]!.text).toMatch(MAYBE); expect(m.content[0]!.text).not.toMatch(/can be filed|waits for the CFO/);
  });
  it("a supplier's open invoices: one that may be out is named as that, not left out and not called open", async () => {
    const r = await bill({ status: "ready", proposal: null }, [...filed("P"), block("already_paid"), back]);
    await c.env.sql.run("UPDATE invoices SET vendor = 'Bergtex', body_json = ? WHERE tenant_id = ? AND id = ?", [JSON.stringify({ vendor: "Bergtex", invoice_no: "BTX-9", currency: "EUR", total: "10.00", status: "ready" }), A.id, r.id]);
    const en = await ask("What did I pay Bergtex?"), nl = await ask("Wat heb ik aan Bergtex betaald?", "nl");
    expect(en).toMatch(/BTX-9.*may have been paid already/); expect(nl).toMatch(/BTX-9.*kan al betaald zijn/); expect(en + nl).not.toMatch(/Still open|Nog open/);
  });
  it("an ordinary invoice keeps its own words", async () => {
    const r = await bill({ status: "ready", proposal: null }, []);
    expect(await ask(`Is ${r.id} paid?`)).toMatch(/Every check passed/); expect((await route(r.id)).structuredContent).toMatchObject({ route: "propose", next_tool: "propose_invoice_payment" });
    const f = await bill({ status: "bank_file", proposal: "P" }, [...filed("P"), ["proposal.approved", "P"], ["proposal.executed", "P", { status: "FILED" }]], [{ id: "r1", status: "filed", proposal: "P" }]);
    expect((await route(f.id)).structuredContent.route).toBe("bank_file"); expect(await ask(`Is ${f.id} paid?`)).toMatch(/only your bank's statement/);
  });
  it("a batch that was stopped over another payment, and its line: only what came after that answers it", async () => {
    const at = async (...evs: Ev[]) => { const b = `B-${n + 1}`; return (await bill({ status: "waiting_cfo", proposal: "P" }, [...filed("P"), ["proposal.approved", "P", { batch: { id: b } }], ...evs], [{ id: "r1", status: "failed", proposal: "P" }])).why; };
    const stop: Ev = ["execution.blocked", "B", { check: "paid_before_restore", reason: "r" }], clear: Ev = ["execution.lookup_clear", "P", { ends: ["paid_before_restore"] }], went: Ev[] = [["proposal.executing", "P"], ["proposal.executed", "P"]];
    expect(await at(stop)).toEqual(["P another"]);
    // Looked up and not found, or sent after all and failed at the bank: nothing of it is out.
    expect(await at(stop, clear)).toEqual([]); expect(await at(stop, ...went)).toEqual([]);
    // Stopped after that: that is not answered yet.
    expect(await at(clear, stop)).toEqual(["P another"]); expect(await at(...went, stop)).toEqual(["P another"]);
  });
  it("what the record shows did not go out is not said to be uncertain: a line of a batch that never began, and a payout the bank marked failed", async () => {
    const batch: Ev[] = [["proposal.approved", "B"], ["proposal.executing", "B"], ["proposal.failed", "B"]], signed: Ev = ["proposal.approved", "P", { batch: { id: "B" } }], sent: Ev[] = [["proposal.executing", "P"], ["proposal.failed", "P"]];
    const line = async (...more: Ev[]) => { const at = `B-${n + 1}`; return bill({ status: "waiting_cfo", proposal: "P" }, [...filed("P"), [signed[0], signed[1], { batch: { id: at } }], ...batch, ...more]); };
    const second = await line(), first = await line(...sent), bank = await bill({ status: "waiting_cfo", proposal: "P" }, [...filed("P"), ["proposal.approved", "P"], ...sent], [{ id: "r1", status: "FAILED", proposal: "P" }]);
    expect([second.why, first.why, bank.why]).toEqual([[], ["P sent"], []]);
    expect([second, first, bank].map((r) => r.home.stands[r.id])).toEqual(["nothing_out", "unfinished", "nothing_out"]);
    for (const r of [second, bank]) for (const [l, re] of [["en", /not paid: the payment did not go through/], ["nl", /niet betaald: de betaling is niet doorgegaan/]] as const) {
      const said = await ask(l === "en" ? `Is ${r.id} paid?` : `Is ${r.id} betaald?`, l); expect(said).toMatch(re); expect(said).not.toMatch(MAYBE);
    }
    const [i] = await withStands(db(), [{ id: bank.id, status: "waiting_cfo", proposal_id: `P-${n}` }]); expect(i).toMatchObject({ payment: "nothing_out" }); expect(i!.status_words).toMatch(/Not paid/);
    // Another request of the same bill of which the record says nothing: then it is not certain.
    const other = await bill({ status: "waiting_cfo", proposal: "P" }, [["ap.status", "AP", { from: "ready", to: "waiting_cfo", proposal_id: "O" }], ...filed("P"), ["proposal.approved", "P"], ...sent], [{ id: "r1", status: "FAILED", proposal: "P" }]);
    expect([other.why, other.home.stands[other.id]]).toEqual([["O unread"], "unfinished"]);
  });
  it("a bill that a person closed, because it was paid already: that other payment is answered for; one of its own that may be out is not", async () => {
    for (const status of ["rejected", "paid_elsewhere"]) {
      const over = await bill({ status, proposal: "P" }, [...filed("P"), ["proposal.approved", "P"], block("already_paid"), ["proposal.cancelled", "P"]]);
      const lost = await bill({ status, proposal: "P" }, [...filed("P"), ["proposal.approved", "P"], ["proposal.executing", "P"], ["proposal.failed", "P"]], [{ id: "r1", status: "submitting", proposal: "P" }]);
      expect([over.why, lost.why], status).toEqual([[], ["P sent"]]);
      const said = await ask(`Is ${over.id} paid?`); expect(said).not.toMatch(MAYBE);
      // A payment before the ledger was put back is on no other record: a no of a person does not answer that.
      const before = await bill({ status, proposal: "P" }, [...filed("P"), ["proposal.approved", "P"], block("paid_before_restore"), ["proposal.cancelled", "P"]]);
      expect(before.why, status).toEqual(status === "rejected" ? ["P another"] : []);
    }
  });
  it("a bill that a person closed as paid another way counts as paid everywhere; that Purser may have paid it too is said beside it, while it may be so", async () => {
    const evs: Ev[] = [...filed("P"), ["proposal.approved", "P"], ["proposal.executing", "P"], ["proposal.failed", "P"], back, ["ap.paid_elsewhere", "AP"]], TWICE = /paid twice|twee keer betaald/, NOT_CERTAIN = /not certain|onzeker|may have been paid|kan al betaald zijn/i;
    const said = async (status: string) => { const r = await bill({ status: "paid_elsewhere", proposal: null }, evs, [{ id: "r1", status, proposal: "P" }]); return { r, says: await saysOf(c.env.sql, A.id, r.id, new Date(AT)) }; };
    const may = await said("conflict"), of = (s: typeof may, who: RegExp) => s.says.filter((x) => who.test(x.who)).map((x) => x.what);
    expect(may.r.why).toEqual(["P sent"]);
    expect(may.r.home.stands[may.r.id], "the first screen counts it as no question about paying it").toBeUndefined();
    const ASKED = /AI client's list|is it paid|route_money_out|head line|supplier's list|pane in Office/;
    expect(of(may, ASKED).length).toBeGreaterThanOrEqual(8); for (const w of of(may, ASKED)) { expect(w).toMatch(TWICE); expect(w).not.toMatch(NOT_CERTAIN); }
    expect(of(may, /monthly report/)).toEqual(["elsewhere"]);
    const over = await said("failed"); expect(over.r.why).toEqual([]);
    for (const x of over.says) { expect(x.what, x.who).not.toMatch(TWICE); expect(x.what, x.who).not.toMatch(NOT_CERTAIN); }
  });
  it("the bank holds something under a payout that the ledger closed: never that nothing is out, also not of an invoice that waits for a person", async () => {
    const closed: Ev[] = [...filed("P"), ["proposal.approved", "P"], ["proposal.executing", "P"], ["proposal.failed", "P"]], odd = [{ id: "r1", status: "conflict", proposal: "P" }];
    const waits = await bill({ status: "waiting_cfo", proposal: "P" }, closed, odd), held = await bill({ status: "needs_review", proposal: null }, [...closed, back, ["ap.status", "AP", { from: "ready", to: "needs_review" }]], odd);
    expect([waits.why, waits.home.stands[waits.id], held.why]).toEqual([["P sent"], "unfinished", ["P sent"]]);
    for (const r of [waits, held]) expect(await ask(`Is ${r.id} paid?`)).toMatch(MAYBE);
    // Rejected in Airwallex's own workflow is "not paid" only while that is what the bank holds.
    const there: Ev[] = [...filed("P"), ["proposal.approved", "P"], ["proposal.executing", "P"], ["proposal.executed", "P"], ["transfer.refused_at_airwallex", "P"]];
    const at = async (status: string) => { const r = await bill({ status: "waiting_cfo", proposal: "P" }, there, [{ id: "r1", status, proposal: "P" }]); return r.home.stands[r.id]; };
    expect([await at("approval_rejected"), await at("conflict")]).toEqual(["refused_there", "unfinished"]);
  });
  it("sent before the ledger was put back: may have been paid until a payout of it has an outcome, whatever else its record says", async () => {
    const sent: Ev = ["transfer.sent_before_restore", "P", { request_id: "r1" }], row = (status: string) => [{ id: "r1", status, proposal: "P" }], signed: Ev[] = [...filed("P"), ["proposal.approved", "P"]];
    const at = async (evs: Ev[], pays: { id: string; status: string; proposal: string }[] = []) => { const r = await bill({ status: "waiting_cfo", proposal: "P" }, evs, pays); return [r.why, r.home.stands[r.id], r.home.terms[r.id]]; };
    const may = [["P sent"], "unfinished", undefined];
    expect(await at([...signed, sent], row("submitting")), "put back, and not looked up yet").toEqual(may);
    expect(await at([...signed, sent, block("eur_floor")], row("submitting")), "and then stopped by a check").toEqual(may);
    expect(await at([...filed("P"), sent]), "not signed again").toEqual(may);
    expect(await at([...filed("P"), ["proposal.approved", "P", { batch: { id: "B" } }], sent]), "a line of a batch, with no payout on record").toEqual(may);
    expect(await at([...signed, sent], row("processing"))).toEqual([["P out"], "signed", SHA]);
    expect((await at([...signed, sent, ["proposal.failed", "P"]], row("cancelled"))).slice(0, 2)).toEqual([[], "nothing_out"]);
  });
  it("sent to Airwallex before the ledger was put back, and the request ended since: the payout of a later request under the same id answers it, and of a file for the own bank nothing does", async () => {
    const at = async (event: string, where: string | undefined, end: string, status: string, as = "r1") => (await bill({ status: "waiting_cfo", proposal: "Q" }, [...filed("P"), [event, "P", { request_id: `${as}-${n + 1}`, ...(where ? { where } : {}) }], [end, "P"], back,
      ...filed("Q"), ["proposal.approved", "Q"], ["proposal.executing", "Q"], ["proposal.failed", "Q"]], [{ id: "r1", status, proposal: "Q" }])).why;
    for (const [event, where] of [["transfer.sent_before_restore", undefined], ["payment.sent_before_restore", "airwallex"]] as const) for (const end of ["proposal.expired", "proposal.rejected"]) {
      expect(await at(event, where, end, "failed")).toEqual([]);
      expect(await at(event, where, end, "conflict"), "the bank may still have it").toEqual(["Q sent", "P sent"]);
      expect(await at(event, where, end, "failed", "r9"), "another request id").toEqual(["P sent"]);
    }
    // That it ended is no proof by itself; and a file that was made may have been uploaded, whatever became of a transfer.
    expect((await bill({ status: "rejected", proposal: "P" }, [...filed("P"), ["transfer.sent_before_restore", "P", { request_id: "r1" }], ["proposal.rejected", "P"]])).why).toEqual(["P sent"]);
    expect(await at("payment.sent_before_restore", "own_bank_file", "proposal.expired", "failed")).toEqual(["P sent"]);
  });
  it("a batch that is an invoice's own request as well: what stops it stops its line on another invoice too, asked together or alone", async () => {
    const id = `B-${n + 2}`, line = await bill({ status: "ready", proposal: null }, [...filed("P"), ["proposal.approved", "P", { batch: { id } }], back]);
    const whole = await bill({ status: "waiting_cfo", proposal: "B" }, [...filed("B"), ["proposal.approved", "B"], ["execution.blocked", "B", { check: "already_paid", reason: "r" }], ["proposal.cancelled", "B"]]);
    const db = new TenantDb(c.env.sql, A.id), one = { id: line.id, status: "ready", proposal_id: null }, two = { id: whole.id, status: "waiting_cfo", proposal_id: id };
    expect((await here.unsettledOf(db, [one])).get(line.id)!.map((x) => x.why)).toEqual(["another"]);
    const both = await here.unsettledOf(db, [one, two]); expect([both.get(line.id)!.map((x) => x.why), both.get(whole.id)!.map((x) => x.why)]).toEqual([["another"], ["another"]]);
  });
  it("a hold of the guard does not hide an answer that was lost", async () => {
    const lost: Ev[] = [...filed("P"), ["proposal.approved", "P"], ["proposal.executing", "P"], ["proposal.failed", "P"]], out = [{ id: "r1", status: "submitting", proposal: "P" }];
    for (const more of [["guard.hold_set", "P"], ["payment.held_unconfirmed", "P"], block("eur_floor")] as Ev[]) {
      const r = await bill({ status: "waiting_cfo", proposal: "P" }, [...lost, more], out);
      expect([r.home.stands[r.id], r.home.terms[r.id], r.home.stopped_by[r.id]], more[0]).toEqual(["unfinished", undefined, undefined]);
    }
    const g = await bill({ status: "waiting_cfo", proposal: "P" }, [...filed("P"), ["proposal.approved", "P"], ["guard.hold_set", "P"]]); expect(g.home.stands[g.id]).toBe("guard");
  });
});
