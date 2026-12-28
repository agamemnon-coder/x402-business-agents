// The console's value pages at their edges (cloud/src/valueRoutes.ts): a file over the most a company may hold, or with
// many bad rows, is refused whole with nothing written; records that do not parse are left out and counted, never guessed;
// only a person's own action counts as the company's decision; and an account that differs from the listed one is said.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { aloneLimitOf, amountCents, csvRows, fromCents, MARKS_MAX, SUPPLIERS_MAX, toCents } from "../cloud/src/valueRoutes.js";
import { stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant, B: TestTenant;
beforeEach(async () => { c = testCloud(); A = await c.tenant("alpha"); B = await c.tenant("bravo"); });
afterEach(() => c.close());

const H = (ch: string) => ch.repeat(64);
const IBAN = "NL91ABNA0417164300";
let seq = 0;
async function invoice(t: TestTenant, id: string, o: { vendor?: string; no?: string; currency?: string; total?: string; status?: string; at?: string; body?: unknown } = {}): Promise<void> {
  await c.env.sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, ?, '2026-12-31', ?, ?, ?, ?, ?, 'x', 1, ?, 'x')",
    [t.id, id, o.vendor ?? "Bergtex GmbH", o.no ?? id, o.currency ?? "EUR", o.total ?? "100.00", o.status ?? "ready", H("d"), o.at ?? "2026-11-02T09:00:00Z", typeof o.body === "string" ? o.body : JSON.stringify(o.body ?? {})]);
}
async function audit(t: TestTenant, actor: string, event: string, subject: string | null, payload: unknown): Promise<void> {
  await c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, '2026-11-03T10:00:00Z', ?, ?, ?, ?, 'p', 'h')",
    [t.id, ++seq, actor, event, subject, typeof payload === "string" ? payload : JSON.stringify(payload)]);
}
const marks = async (t: TestTenant) => c.env.sql.all<{ id: string; did: string; amount_cents: number | null; paid_on: string | null }>("SELECT id, did, amount_cents, paid_on FROM shadow_marks WHERE tenant_id = ? ORDER BY id", [t.id]);
const listed = async (t: TestTenant) => (await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM supplier_list WHERE tenant_id = ?", [t.id]))!.n;
const post = async (t: TestTenant, path: string, body: unknown) => c.req("POST", path, { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body });
const payments = (t: TestTenant, csv: string) => post(t, "/v1/shadow/import", { csv });
const suppliers = (t: TestTenant, csv: string) => post(t, "/v1/suppliers/import", { csv });
const fillMarks = (t: TestTenant, n: number) => c.env.sql.run(`WITH RECURSIVE k(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM k WHERE i < ${n})
  INSERT INTO shadow_marks (tenant_id, id, source, invoice_no, did, amount_cents, paid_on, by_user, at) SELECT ?, 'c_old_' || i, 'csv', 'OLD-' || i, 'paid', 100, '2026-10-01', 'u', '2026-10-02T00:00:00Z' FROM k`, [t.id]);

type Item = { invoice_id: string; would: string; why: string; did: string; match: string; mark: string | null; csv_amount_differs: boolean; currency: string | null; total_cents: number | null };
async function shadow(t: TestTenant) {
  const r = await c.req("GET", "/v1/shadow/decisions", { key: t.session });
  expect(r.status).toBe(200);
  const d = r.json as unknown as { items: Item[]; payments_file: Record<string, number>; limit: unknown };
  return { ...d, by: Object.fromEntries(d.items.map((i) => [i.invoice_id, i])) };
}

describe("amounts, as integer cents", () => {
  it("reads plain decimals only and writes them back the same, negative ones too", () => {
    expect([toCents("0.05"), toCents("-0.05"), toCents(" 12.3 "), toCents("1,309.00"), toCents(undefined), toCents("NaN")]).toEqual([5, -5, 1230, null, null, null]);
    expect([5, -5, 1230, -130950, 0].map(fromCents)).toEqual(["0.05", "-0.05", "12.30", "-1309.50", "0.00"]);
    expect([amountCents("12,5"), amountCents("12"), amountCents("-12"), amountCents("1.234,50"), amountCents("1,309")]).toEqual([1250, 1200, null, null, null]);
  });

  it("the limit to pay alone comes from its own row only, and from an amount that reads", () => {
    const map = (rows: { per_payment: string; under: string }[]) => ({ agents: [{ rows }] });
    expect(aloneLimitOf(map([{ per_payment: "EUR 9000.00", under: "card.per_tx" }, { per_payment: "EUR 250.00 (signed)", under: "ap.alone_eur" }]))).toEqual({ currency: "EUR", cents: 25000 });
    expect(aloneLimitOf(map([{ per_payment: "EUR 9000.00", under: "ap.alone_eur_draft" }]))).toBeNull();
  });
});

describe("a CSV", () => {
  it("reads either separator, any line ending, a byte order mark, and a quote inside a cell; empty lines are no rows", () => {
    expect(csvRows("\uFEFFname;iban\r\nA, B;1\r\r\n;\n\"C\"\"D\nE\";2")).toEqual([["name", "iban"], ["A, B", "1"], ["C\"D\nE", "2"]]);
    expect(csvRows("a,b\n5\" pipe,1\n")).toEqual([["a", "b"], ["5\" pipe", "1"]]);
    expect(csvRows("")).toEqual([]);
  });
});

describe("what the company did", () => {
  it("a second mark replaces the first; another company's invoice is not found; a full list takes no new mark but still a change", async () => {
    await invoice(A, "AP-1"); await invoice(A, "AP-2"); await invoice(B, "AP-9");
    expect((await post(A, "/v1/shadow/marks", { invoice_id: "AP-1", did: "paid" })).status).toBe(200);
    const other = await post(A, "/v1/shadow/marks", { invoice_id: "AP-9", did: "paid" });
    expect([other.status, other.json.code]).toEqual([404, "not_found"]);
    await fillMarks(A, MARKS_MAX - 1);
    const full = await post(A, "/v1/shadow/marks", { invoice_id: "AP-2", did: "paid" });
    expect([full.status, full.json.code]).toEqual([409, "marks_full"]);
    expect((await post(A, "/v1/shadow/marks", { invoice_id: "AP-1", did: "rejected" })).status).toBe(200);
    expect((await marks(A)).filter((m) => m.id.startsWith("m_"))).toEqual([{ id: "m_AP-1", did: "rejected", amount_cents: null, paid_on: null }]);
    // The payments file has no room either, and leaves nothing half written.
    const file = await payments(A, "invoice_no,amount,date\nN-1,10,2026-11-02\n");
    expect(file.status).toBe(400);
    expect(file.json.error).toMatch(/more than 1000 marks and payments; nothing was imported/);
    expect(await marks(A)).toHaveLength(MARKS_MAX);
    expect(await marks(B)).toEqual([]);
  });

  it("the payments file with many bad rows is refused whole, the first five named with their row", async () => {
    const r = await payments(A, "Invoice Number;Bedrag;Datum\nOK-1;10,50;2026-11-02\n;10;2026-11-02\n---;10;2026-11-02\nX;ten;2026-11-02\nX;10;2026-02-30\nX;10;\nX;-1;2026-11-02\n");
    expect(r.status).toBe(400);
    expect(r.json.error).toBe("row 3: no invoice number; row 4: no invoice number; row 5: the amount is digits with at most two decimals, like 1309.50; row 6: the date is YYYY-MM-DD; row 7: the date is YYYY-MM-DD; and 1 more; nothing was imported");
    expect(await marks(A)).toEqual([]);
    const many = await payments(A, `invoice_no,amount,date\n${Array.from({ length: MARKS_MAX + 1 }, (_, i) => `N-${i},1,2026-11-02`).join("\n")}`);
    expect(many.status).toBe(400);
    expect(many.json.error).toMatch(/at most 1000 payments/);
    expect(await marks(A)).toEqual([]);
  });

  it("a payment is matched by number to one invoice only; one that fits two, or none, decides nothing", async () => {
    await invoice(A, "AP-1", { no: "BT 1", total: "10.50" });
    await invoice(A, "AP-2", { no: "TW-2" }); await invoice(A, "AP-3", { no: "tw-2" });
    await invoice(A, "AP-4", { no: "", total: "x" }); await invoice(A, "AP-5", { no: "NT-5", total: "unread" });
    const r = await payments(A, "invoice;amount;paid\nbt1.;10,50;2026-11-02\nbt1.;10,50;2026-11-02\nTW-2;100;2026-11-02\nZZ-9;1;2026-11-02\nNT-5;7;2026-11-03\n");
    expect(r.json).toMatchObject({ rows: 5, added: 4, already: 1 });
    expect((await marks(A)).map((m) => m.amount_cents).sort()).toEqual([100, 10000, 1050, 700].sort());
    const d = await shadow(A);
    expect(d.payments_file).toEqual({ rows: 4, matched: 2, unmatched: 1, ambiguous: 1 });
    expect(d.by["AP-1"]).toMatchObject({ did: "csv_paid", csv_amount_differs: false });
    // A total that does not read is not said to differ.
    expect(d.by["AP-5"]).toMatchObject({ did: "csv_paid", csv_amount_differs: false, total_cents: null });
    for (const id of ["AP-2", "AP-3", "AP-4"]) expect(d.by[id], id).toMatchObject({ did: "open", match: "pending" });
  });

  it("counts a person's release and rejection in Purser, not the system's own, nor a row it cannot read", async () => {
    for (const id of ["AP-1", "AP-2", "AP-3", "AP-4", "AP-5", "AP-6"]) await invoice(A, id);
    await audit(A, "human", "ap.status", "AP-1", { from: "needs_review", to: "ready" });
    await audit(A, "human", "ap.words_released", "AP-2", {});
    await audit(A, "human", "ap.status", "AP-3", { from: "needs_review", to: "rejected" });
    await audit(A, "system", "ap.status", "AP-4", { from: "needs_review", to: "ready" });
    await audit(A, "human", "ap.status", "AP-5", "{broken");
    await audit(A, "human", "ap.status", null, { from: "needs_review", to: "ready" });
    // The same id in another company's log is not this company's decision.
    await audit(B, "human", "ap.status", "AP-6", { from: "needs_review", to: "rejected" });
    const d = await shadow(A);
    expect(Object.fromEntries(d.items.map((i) => [i.invoice_id, i.did]))).toEqual({ "AP-1": "released", "AP-2": "released", "AP-3": "rejected", "AP-4": "open", "AP-5": "open", "AP-6": "open" });
  });

  it("an authority map that does not read states no limit, so every invoice needs the CFO", async () => {
    await invoice(A, "AP-1", { currency: "euro", total: "5.00", body: "{broken" });
    await c.env.sql.run("INSERT INTO authority_maps (tenant_id, id, at, policy_sha256, body_json, body_sha256, received_at) VALUES (?, 'm1', '2026-11-01T00:00:00Z', ?, '{broken', 'x', '2026-11-01T00:00:00Z')", [A.id, H("a")]);
    const d = await shadow(A);
    expect(d.limit).toBeNull();
    expect(d.by["AP-1"]).toMatchObject({ would: "needs_cfo", currency: null });
  });
});

describe("the approvals register", () => {
  const register = (q = "") => c.req("GET", `/v1/approvals/register${q}`, { key: A.session });
  it("shows what a row holds and no more: a row that does not read has no amount, no hash and the actor as who", async () => {
    await invoice(A, "AP-1", { currency: "eur", total: "10.00", body: { proposal_id: "P-1" } });
    await invoice(A, "AP-2", { total: "about ten", body: { proposal_id: "P-2" } });
    await audit(A, "human", "proposal.approved", "P-1", { terms_sha256: H("1"), approver: "CFO", method: "passkey", policy_version: "v2", batch: { id: "B-1" } });
    await audit(A, "human", "proposal.approved", "P-2", { approver: "CFO", amount: "12.345", currency: "EUR" });
    await audit(A, "system", "proposal.within_limit", null, "{broken");
    const items = (await register()).json.items as Record<string, unknown>[];
    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({ who: "Purser's code", method: null, proposal_id: null, terms_sha256: null, amount: null, amount_source: null, invoice_id: null });
    // Neither the row's malformed amount nor the invoice's unread total becomes a figure.
    expect(items[1]).toMatchObject({ who: "CFO", invoice_id: "AP-2", currency: "EUR", amount: null, amount_cents: null, amount_source: null });
    expect(items[2]).toMatchObject({ invoice_id: "AP-1", currency: null, amount: null, amount_cents: null, policy_version: "v2", batch: "B-1" });
  });

  it("refuses a limit that is not a number, and keeps one within 1 to 200", async () => {
    for (const bad of ["?limit=-1", "?limit=ten", "?limit=1e3", "?limit=", "?before=1.5"]) expect((await register(bad)).status, bad).toBe(400);
    for (let i = 0; i < 3; i++) await audit(A, "human", "proposal.approved", `P-${i}`, {});
    const one = (await register("?limit=0")).json as unknown as { items: { seq: number }[]; more: boolean; next_before: number };
    expect(one.items).toHaveLength(1);
    expect(one).toMatchObject({ more: true, next_before: one.items[0]!.seq });
    expect((await register("?limit=999999")).json).toMatchObject({ more: false, next_before: null });
  });
});

describe("the supplier list", () => {
  it("is refused whole with a bad row or too many, and never holds more than its most", async () => {
    const bad = await suppliers(A, "supplier,account\nGood BV,NL91ABNA0417164300\n,4300\nLast Four BV,4300\nShort BV,NL910\n");
    expect(bad.status).toBe(400);
    expect(bad.json.error).toMatch(/^row 3: no name; row 4: the country is two letters, like NL; row 5: the account is a full IBAN/);
    expect((await suppliers(A, "name,iban\n")).json.error).toMatch(/no suppliers under its header row/);
    expect((await suppliers(A, `name,iban,country\n${Array.from({ length: SUPPLIERS_MAX + 1 }, (_, i) => `S${i},4300,NL`).join("\n")}`)).json.error).toMatch(/at most 1000 suppliers/);
    expect(await listed(A)).toBe(0);
    await c.env.sql.run(`WITH RECURSIVE k(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM k WHERE i < ${SUPPLIERS_MAX})
      INSERT INTO supplier_list (tenant_id, id, name, name_key, country, iban_last4, imported_at, imported_by) SELECT ?, 'sl_' || i, 'Old ' || i, 'old ' || i, 'NL', '4300', '2026-10-01T00:00:00Z', 'u' FROM k`, [A.id]);
    const full = await suppliers(A, "name,iban,country\nOne More BV,4300,NL\n");
    expect(full.status).toBe(400);
    expect(full.json.error).toMatch(/more than 1000 suppliers/);
    expect(await listed(A)).toBe(SUPPLIERS_MAX);
    // One already on it is still only recognised.
    expect((await suppliers(A, "name,iban,country\nOld 1,4300,NL\n")).json).toMatchObject({ added: 0, unchanged: 1 });
  });

  it("says when the last invoice's account differs from the listed one; the same last four digits say so only of a supplier listed by them alone", async () => {
    expect((await suppliers(A, `name,iban,country\nHash BV,${IBAN},\nSwapped BV,${IBAN},NL\nFour BV,4300,NL\nOther Four BV,4300,NL\nNo Account BV,4300,NL\nQuiet BV,4300,NL\n`)).json).toMatchObject({ added: 6 });
    await invoice(A, "AP-1", { vendor: "HASH  bv", body: { iban_last4: "9999", reading: { account_sha256: H("d") } } });
    // Listed with its whole IBAN and read with the same last four: without a key to compare them with, four digits do not tell (with one: test/cloud-account-marks.test.ts).
    await invoice(A, "AP-2", { vendor: "Swapped BV", body: { iban_last4: "4300", reading: { account_sha256: H("e") } } });
    await invoice(A, "AP-3", { vendor: "Four BV", body: { iban_last4: "4300" } });
    await invoice(A, "AP-4", { vendor: "Other Four BV", body: { iban_last4: "4301" } });
    await invoice(A, "AP-5", { vendor: "No Account BV", body: "{broken" });
    const r = (await c.req("GET", "/v1/suppliers/summary", { key: A.session })).json as unknown as { items: { name: string; listed: { account: string } | null }[] };
    expect(Object.fromEntries(r.items.map((i) => [i.name, i.listed?.account]))).toEqual({ "Hash BV": "differs", "Swapped BV": "not_compared", "Four BV": "matches", "Other Four BV": "differs", "No Account BV": "not_compared", "Quiet BV": "not_compared" });
  });

  it("counts a total it cannot read apart, takes the newest invoice as the last, and names no one who was erased", async () => {
    await suppliers(A, "name,iban,country\nBergtex GmbH,4300,DE\n");
    await invoice(A, "AP-1", { total: "10.10", status: "paid", at: "2026-11-01T09:00:00Z" });
    await invoice(A, "AP-2", { total: "0.20", at: "2026-11-05T09:00:00Z" });
    await invoice(A, "AP-3", { total: "ten", status: "needs_review", at: "2026-11-03T09:00:00Z" });
    await invoice(A, "AP-4", { total: "5.00", currency: "eur", at: "2026-11-02T09:00:00Z" });
    await invoice(A, "AP-5", { vendor: "" });
    const get = async (q = "") => (await c.req("GET", `/v1/suppliers/summary${q}`, { key: A.session })).json as unknown as { total: number; items: { invoices: number; held: number; paid: number; unreadable_totals: number; totals: unknown[]; last_invoice: { invoice_id: string }; listed: { listed_by: string } }[] };
    const d = await get();
    expect(d.total).toBe(1);
    expect(d.items[0]).toMatchObject({ invoices: 4, held: 1, paid: 1, unreadable_totals: 2, totals: [{ currency: "EUR", cents: 1030, amount: "10.30", count: 2 }], last_invoice: { invoice_id: "AP-2" } });
    const user = (await c.env.sql.first<{ imported_by: string }>("SELECT imported_by FROM supplier_list WHERE tenant_id = ?", [A.id]))!.imported_by;
    await c.env.sql.run("UPDATE supplier_list SET imported_by = 'u_gone' WHERE tenant_id = ?", [A.id]);
    expect((await get()).items[0]!.listed.listed_by).toBe("a person no longer here");
    await c.env.sql.run("UPDATE supplier_list SET imported_by = ? WHERE tenant_id = ?", [user, A.id]);
    expect((await get("?q=bergtex")).total).toBe(1);
    expect((await get("?q=nobody")).total).toBe(0);
    expect((await c.req("GET", `/v1/suppliers/summary?q=${"a".repeat(81)}`, { key: A.session })).status).toBe(400);
  });
});
