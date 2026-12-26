// The console's first screen and its search (cloud/src/portalHome.ts): every figure from the company's own rows, a
// company without payments has none, one company never finds another's rows, and a passkey alone never says post-quantum.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { heldCode } from "../cloud/src/portalHome.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ORIGIN, RP, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { onSampleDay } from "./support/sampleDay.js";
import { committedSanctionsText } from "./support/sanctionsCloud.js";

// An hour after the committed sanctions list was built: a pilot's company is screened against it, and a list more than
// 7 days old is refused, so on the machine's own day this file failed a week after the last list.
onSampleDay(new Date(Date.parse((JSON.parse(committedSanctionsText()) as { built_at: string }).built_at) + 3_600_000));

interface Home { half: string[]; currency: string; weeks: { week: string; alone: number; alone_cents: number; signed: number; signed_cents: number }[]; totals: { alone: number; alone_cents: number; signed: number; signed_cents: number }; held: { total: number; waiting: number; paid: number; reasons: { code: string; count: number }[] }; terms: Record<string, string>; stands: Record<string, string>; paid: { payee: string; amount: string; by: string; settled: boolean; signatures: string | null; terms_sha256: string | null; invoice_id: string | null }[] }
interface Inv { id: string; vendor: string; invoice_no: string; total: string; status: string }
let c: TestCloud, A: TestTenant, B: TestTenant, all: Inv[], paid: Inv, terms: string;
const phone = new FakeAuthenticator("platform");
const get = async (path: string, key = A.session) => c.req("GET", path, { key });
const home = async (key = A.session) => (await get("/v1/home", key)).json as unknown as Home;

beforeAll(async () => {
  c = testCloud({ engine: true });
  c.clock.now = new Date(); // the engine stamps a payment with the real time
  A = await c.tenant("northwind", { pilot: true }); B = await c.tenant("other-co", { pilot: true });
  expect((await c.req("POST", "/v1/sandbox/generate", { key: A.session, body: { pack: "mixed", n: 8, seed: "y" } })).status).toBeLessThan(300);
  const start = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
  await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: start.json.code, credential: phone.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
  all = (await get("/v1/invoices?limit=50")).json.items as Inv[];
  const ready = all.filter((i) => i.status === "ready"); paid = ready[0]!;
  const p = (await c.req("POST", `/v1/engine/invoices/${paid.id}/pay`, { key: A.session })).json.proposal as { id: string; terms_sha256: string; challenge: string };
  terms = p.terms_sha256;
  expect((await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: A.session, body: { terms_sha256: terms, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: 1 }) } })).json.status).toBe("approved");
  await c.req("POST", `/v1/engine/invoices/${ready[1]!.id}/pay`, { key: A.session });
  await c.env.engine!(A.id).sync();
}, 60_000);
afterAll(() => c.close());

describe("GET /v1/home", () => {
  it("counts the signed payment in its week, in cents, and nothing Purser did not pay by itself", async () => {
    const h = await home();
    expect(h.weeks).toHaveLength(8);
    expect(h.totals).toEqual({ alone: 0, alone_cents: 0, signed: 1, signed_cents: Math.round(Number(paid.total) * 100) });
    expect(h.weeks[7]).toMatchObject({ signed: 1, alone: 0 });
  });

  it("shows the last payment with its terms' hash and only the signature it carries", async () => {
    expect((await home()).paid).toEqual([expect.objectContaining({ payee: paid.vendor, amount: paid.total, by: "signed", settled: true, invoice_id: paid.id, terms_sha256: terms, signatures: "passkey" })]);
  });

  it("gives the hash of the exact terms a waiting payment asks to sign", async () => {
    const h = await home(), w = ((await get("/v1/invoices?status=waiting_cfo")).json.items as { id: string; proposal_id: string }[])[0]!;
    const p = (await get(`/v1/engine/proposals/${w.proposal_id}`)).json.proposal as { terms_sha256: string };
    expect(h.terms).toEqual({ [w.id]: p.terms_sha256 });
    expect(h.stands, "nobody decided on it yet").toEqual({});
  });

  it("names a payment one of two people signed: still waiting, for the second, and no longer once somebody decided", async () => {
    const w = ((await get("/v1/invoices?status=waiting_cfo")).json.items as { id: string; proposal_id: string }[])[0]!, was = await home(); expect(was.half).toEqual([]);
    const top = (await c.env.sql.all<{ n: number }>("SELECT MAX(seq) AS n FROM audit_rows WHERE tenant_id = ?", [A.id]))[0]!.n, put = (k: number, event: string) => c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, '2026-12-24T10:00:00.000Z', 'human', ?, ?, '{}', '0', ?)", [A.id, top + k, event, w.proposal_id, `h${k}`]);
    try {
      await put(1, "proposal.cosigned"); expect(await home()).toMatchObject({ half: [w.id], stands: {}, terms: was.terms });
      expect((await home(B.session)).half, "another company's").toEqual([]);
      await put(2, "proposal.approved"); expect(await home()).toMatchObject({ half: [], stands: { [w.id]: "signed" } });
    } finally { await c.env.sql.run("DELETE FROM audit_rows WHERE tenant_id = ? AND seq > ?", [A.id, top]); }
  });

  it("counts what the checks held, by reason, as the list shows it", async () => {
    const h = await home(), held = all.filter((i) => ["blocked", "needs_review", "needs_vendor"].includes(i.status));
    expect(held.length).toBeGreaterThan(0);
    expect(h.held).toMatchObject({ total: held.length, waiting: held.length, paid: 0 });
    expect(h.held.reasons.reduce((n, r) => n + r.count, 0)).toBe(held.length);
  });

  it("a company with nothing yet has no payment and no held invoice, whatever another company did", async () => {
    const h = await home(B.session);
    expect(h).toMatchObject({ totals: { alone: 0, alone_cents: 0, signed: 0, signed_cents: 0 }, held: { total: 0, waiting: 0, paid: 0, reasons: [] }, terms: {}, paid: [] });
  });

  it("what an agent bought on its card is a payment Purser made alone, and not an invoice it paid", async () => {
    const D = await c.tenant("card-co"), at = new Date().toISOString();
    for (const [id, invoice] of [["t-card", null], ["t-inv", { ap_id: "AP-9" }]] as const) {
      await c.env.sql.run("INSERT INTO transactions (tenant_id, id, sort_key, at, rail, direction, currency, moved, reconciliation, version, body_json, body_sha256) VALUES (?, ?, ?, ?, 'x', 'out', 'EUR', 1, 'x', 1, ?, ?)",
        [D.id, id, id, at, JSON.stringify({ currency: "EUR", amount: "15.00", counterparty: "Shop", approval: { required: false }, invoice }), "0".repeat(64)]);
    }
    expect((await home(D.session)).weeks[7]).toMatchObject({ alone: 2, alone_cents: 3000, alone_invoices: 1 });
  });

  it("needs a session", async () => { expect((await c.req("GET", "/v1/home")).status).toBe(401); });
});

describe("GET /v1/search", () => {
  type Hit = { kind: string; id: string; title: string; href: string };
  const find = async (q: string, key = A.session) => (await get(`/v1/search?q=${encodeURIComponent(q)}`, key)).json.items as Hit[];
  it("finds an invoice by its supplier, its number and its exact amount, the supplier and the payment", async () => {
    const hits = await find(paid.vendor.slice(0, 7).toLowerCase());
    expect(new Set(hits.map((h) => h.kind))).toEqual(new Set(["invoice", "supplier", "payment"]));
    expect((await find(paid.invoice_no))[0]).toMatchObject({ kind: "invoice", id: paid.id, href: `#/invoices/${paid.id}` });
    expect((await find(paid.total)).some((h) => h.id === paid.id)).toBe(true);
  });

  it("finds an amount written as the portal and a bank statement print it, Dutch or English, with its currency", async () => {
    const id = "AP-7001", now = new Date().toISOString();
    const db = new TenantDb(c.env.sql, A.id);
    await db.apply([db.insert("invoices", { id, vendor: "Amount B.V.", invoice_no: "AMT-1", due_date: "2026-12-31", currency: "EUR", total: "12500.50", status: "ready", doc_sha256: "a".repeat(64), received_at: now, updated_at: now, version: 1, body_json: "{}", body_sha256: "b".repeat(64) }), db.insert("invoices", { id: "AP-7002", vendor: "Round B.V.", invoice_no: "AMT-2", due_date: "2026-12-31", currency: "EUR", total: "31850.00", status: "ready", doc_sha256: "c".repeat(64), received_at: now, updated_at: now, version: 1, body_json: "{}", body_sha256: "d".repeat(64) })]);
    for (const q of ["12500.50", "12500,5", "12.500,50", "12,500.50", "€ 12.500,50", "€12,500.50", "EUR 12.500,50", "eur 12,500.50", "12.500,50 EUR", "12\u00a0500,50"]) expect((await find(q)).map((h) => h.id), q).toEqual([id]);
    for (const q of ["31850", "31.850", "31,850", "EUR 31.850"]) expect((await find(q)).map((h) => h.id), q).toEqual(["AP-7002"]);
    // The currency named is the currency found.
    expect(await find("USD 12,500.50")).toEqual([]);
    // Not an amount somebody prints: read as words, and found nowhere.
    for (const q of ["12.50,050", "1,2500.50", "12,500,50", "12.500.50", "12500.505"]) expect(await find(q), q).toEqual([]);
  });

  it("another company finds none of them", async () => {
    for (const q of [paid.vendor, paid.invoice_no, paid.id, paid.total]) expect(await find(q, B.session), q).toEqual([]);
  });

  it("takes % and _ as letters, not as any text", async () => {
    expect(await find("%%")).toEqual([]);
    expect(await find("__")).toEqual([]);
    expect(await find("' OR 1=1 --")).toEqual([]);
  });

  it("refuses too few or too many characters, and a caller who is not signed in", async () => {
    expect((await get("/v1/search?q=a")).status).toBe(400);
    expect((await get(`/v1/search?q=${"a".repeat(81)}`)).status).toBe(400);
    expect((await c.req("GET", "/v1/search?q=bergtex")).status).toBe(401);
  });
});

describe("why an invoice was held", () => {
  it("names a changed bank account before the finding that carries it, and a new supplier when nothing else says so", () => {
    expect(heldCode([{ code: "possible_fraud", level: "block", signals: [{ code: "bank_details_changed" }] }], "blocked")).toBe("bank_details_changed");
    expect(heldCode([{ code: "unusual_amount", level: "warn" }, { code: "sum_mismatch", level: "block" }], "blocked")).toBe("sum_mismatch");
    expect(heldCode([], "needs_vendor")).toBe("new_supplier");
  });
});
