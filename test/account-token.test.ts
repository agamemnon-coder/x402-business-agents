// Accounts as tokens in Purser Cloud's database (src/ap/accountToken.ts, P15-007): what the database holds of a supplier's
// account, looked for in every row; what a token says and what it does not; and the supplier list that is compared with it.
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { tokenOldAccounts } from "../cloud/src/accountMarks.js";
import { FULL_GIVEN } from "../cloud/src/valueRoutes.js";
import { ibanSha } from "../src/agents/invoice.js";
import { accountTokens } from "../src/ap/accountToken.js";
import { apInvoices } from "../src/ap/store.js";
import { batchesFor } from "../src/cloudsync/client.js";
import { openDb, type DB } from "../src/db/open.js";
import { ACCOUNT_TOKEN, sameAccountToken } from "../src/lib/accountToken.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

vi.setConfig({ testTimeout: 90_000, hookTimeout: 120_000 });
const IBAN = "DE89370400440532013000", OTHER = "NL91ABNA0417164300", SHA = createHash("sha256").update(IBAN).digest("hex");

describe("a token", () => {
  it("is the same for the same account in one ledger, another in another ledger, and holds neither the account nor its hash", () => {
    const a = openDb(":memory:"), b = openDb(":memory:"), of = accountTokens(a);
    const t = of(ibanSha(IBAN));
    expect(ibanSha(IBAN)).toBe(SHA);
    expect(t).toMatch(ACCOUNT_TOKEN);
    expect(accountTokens(a)(SHA)).toBe(t);
    expect(of("")).toBe("");
    for (const x of [SHA, IBAN, IBAN.slice(-10)]) expect(t).not.toContain(x);
    expect(sameAccountToken(t, of(SHA))).toBe(true);
    expect(sameAccountToken(t, of(ibanSha(OTHER)))).toBe(false);
    // Another ledger's key, a plain hash, the mark of a list without tokens, nothing: not compared, never "another account".
    for (const x of [accountTokens(b)(SHA), SHA, FULL_GIVEN, "", null, undefined]) expect(sameAccountToken(t, x)).toBeNull();
    a.close(); b.close();
  });
  it("refuses an account itself: only its hash goes in", () => {
    const db = openDb(":memory:");
    expect(() => accountTokens(db)(IBAN)).toThrow(/never of the account itself/);
    db.close();
  });
});

describe("in Purser Cloud", () => {
  let c: TestCloud, T: TestTenant; const ledgers: DB[] = [];
  const up = async (t: TestTenant) => stepUpHeaders(c, t.session, t.ownerPasskey);
  const list = async (t: TestTenant, csv: string) => c.req("POST", "/v1/suppliers/import", { key: t.session, headers: await up(t), body: { csv: `name,iban,country\n${csv}\n` } });
  const account = async (t: TestTenant, name: string) => ((await c.req("GET", "/v1/suppliers/summary", { key: t.session })).json.items as { name: string; listed: { account: string } | null }[]).find((x) => x.name === name)?.listed?.account;
  const kept = async (t: TestTenant) => (await c.env.sql.all<{ v: string | null }>("SELECT iban_sha256 AS v FROM supplier_list WHERE tenant_id = ? ORDER BY name", [t.id])).map((r) => r.v);
  beforeAll(async () => {
    c = testCloud({ engine: true, onLedger: (_t, d) => { ledgers.push(d); } });
    T = await c.tenant("tokens");
    expect((await list(T, `Bergtex Textil GmbH,${IBAN},DE`)).status).toBe(200);
    const pdf = await pdfOf(EN);
    expect((await c.req("POST", "/v1/engine/documents", { key: T.session, body: { filename: "i.pdf", mime: "application/pdf", base64: pdf.toString("base64") } })).status).toBeLessThan(300);
    // The engine feeds the database.
    await c.env.engine!(T.id).sync();
  });
  afterAll(() => c.close());

  it("no row of the database holds the account, or its hash; the engine, which pays, does", async () => {
    const holds = (v: unknown) => { const t = (v instanceof Uint8Array ? Buffer.from(v).toString("latin1") : String(v)).replace(/[\s-]/g, ""); return t.includes(IBAN) || t.includes(SHA); };
    const found: string[] = [];
    let rows = 0;
    for (const { name } of await c.env.sql.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")) for (const r of await c.env.sql.all<Record<string, unknown>>(`SELECT * FROM "${name}"`)) { rows++; for (const [k, v] of Object.entries(r)) if (holds(v)) found.push(`${name}.${k}`); }
    expect(rows).toBeGreaterThan(20);
    const fed = JSON.parse((await c.env.sql.first<{ b: string }>("SELECT body_json AS b FROM invoices WHERE tenant_id = ?", [T.id]))!.b) as { reading: { iban: string; account_token: string } };
    expect(fed.reading).toMatchObject({ iban: "…3000", account_token: expect.stringMatching(ACCOUNT_TOKEN) });
    expect(found).toEqual([]);
    const db = ledgers.find((d) => d.open && apInvoices(d).length > 0)!;
    expect(holds(apInvoices(db)[0]!.reading.iban)).toBe(true);
    // The key of the tokens is in the engine's ledger, and in nothing it sends.
    const { key } = db.prepare("SELECT key FROM account_token_key").get() as { key: string };
    expect(JSON.stringify(batchesFor(db, { audit: { seq: 0, hash: null }, ledger: { entry_id: 0, hash: null }, documents: [] }))).not.toContain(key);
    expect(JSON.stringify(await c.env.sql.all("SELECT * FROM invoices"))).not.toContain(key);
  });

  it("the list still says whether an invoice asks for the listed account; another one is refused, never taken over", async () => {
    expect(await account(T, "Bergtex Textil GmbH")).toBe("matches");
    expect((await list(T, `Bergtex Textil GmbH,${IBAN},DE`)).json).toMatchObject({ added: 0, unchanged: 1 });
    const before = await kept(T);
    // The same last four and the same country, another account.
    const twin = "DE48500105170532013000";
    const no = await list(T, `Bergtex Textil GmbH,${twin},DE`);
    expect(no.status).toBe(400);
    expect(no.json.error).toMatch(/with another account or country/);
    expect(await kept(T)).toEqual(before);
  });

  it("a hash from before is compared as before, and becomes a token with the next import", async () => {
    await c.env.sql.run("UPDATE supplier_list SET iban_sha256 = ? WHERE tenant_id = ?", [SHA, T.id]);
    expect(await account(T, "Bergtex Textil GmbH")).toBe("not_compared");
    expect((await list(T, `Nieuw BV,${OTHER},NL`)).json).toMatchObject({ added: 1 });
    expect((await kept(T)).every((v) => ACCOUNT_TOKEN.test(v!))).toBe(true);
    expect(await account(T, "Bergtex Textil GmbH")).toBe("matches");
  });

  it("the daily job makes tokens of the hashes from before: no old hash is left, the same account is still recognised and a changed one too, a run cut off goes on, and another company is not touched (P15-007)", async () => {
    const U = await c.tenant("tokens-untouched"), engine = c.env.engine!;
    await c.env.sql.run("INSERT INTO supplier_list (tenant_id, id, name, name_key, country, iban_last4, iban_sha256, imported_at, imported_by) SELECT ?, id, name, name_key, country, iban_last4, ?, imported_at, imported_by FROM supplier_list WHERE tenant_id = ?", [U.id, SHA, T.id]);
    await c.env.sql.run("UPDATE supplier_list SET iban_sha256 = ? WHERE tenant_id = ?", [SHA, T.id]);
    const old = async () => {
      const r = (await c.env.sql.first<{ b: string }>("SELECT body_json AS b FROM invoices WHERE tenant_id = ?", [T.id]))!, b = JSON.parse(r.b) as { reading: Record<string, unknown> };
      const { account_token: _t, ...reading } = b.reading;
      await c.env.sql.run("UPDATE invoices SET body_json = ? WHERE tenant_id = ?", [JSON.stringify({ ...b, reading: { ...reading, account_sha256: SHA } }), T.id]);
    };
    const was = (await c.env.sql.first<{ b: string; h: string }>("SELECT body_json AS b, body_sha256 AS h FROM invoices WHERE tenant_id = ?", [T.id]))!;
    await old();
    await c.env.sql.run("INSERT OR IGNORE INTO engine_companies (tenant_id, first_at) VALUES (?, 'x')", [T.id]);
    // The engine away: nothing changes, and nothing is lost.
    const away = await tokenOldAccounts(c.env.sql, () => ({ accountTokens: async () => { throw new Error("away"); } }));
    expect(away).toMatchObject({ companies: 1, moved: 0, failed: 1 });
    expect((await kept(T)).every((v) => v === SHA)).toBe(true);
    // One row a run, as a run that is cut off.
    const total = away.left;
    for (let i = 1; i < total; i++) expect(await tokenOldAccounts(c.env.sql, engine, 1)).toMatchObject({ moved: 1, left: total - i });
    expect(await tokenOldAccounts(c.env.sql, engine)).toMatchObject({ moved: 1, left: 0, failed: 0 });
    expect(await tokenOldAccounts(c.env.sql, engine)).toMatchObject({ companies: 0, moved: 0 });
    expect((await kept(T)).every((v) => ACCOUNT_TOKEN.test(v!))).toBe(true);
    // The very body the engine sends today, its hash with it.
    const now = (await c.env.sql.first<{ b: string; h: string }>("SELECT body_json AS b, body_sha256 AS h FROM invoices WHERE tenant_id = ?", [T.id]))!;
    expect(JSON.parse(now.b)).toEqual(JSON.parse(was.b));
    expect(now.h).toBe(createHash("sha256").update(now.b).digest("hex"));
    expect(await account(T, "Bergtex Textil GmbH")).toBe("matches");
    // Another company, which has no engine on record: as it was. An answer that is no token is not written.
    expect((await kept(U)).every((v) => v === SHA)).toBe(true);
    await c.env.sql.run("UPDATE supplier_list SET iban_sha256 = ? WHERE tenant_id = ?", [SHA, T.id]);
    expect(await tokenOldAccounts(c.env.sql, () => ({ accountTokens: async (h) => h }))).toMatchObject({ moved: 0, failed: 1 });
    await tokenOldAccounts(c.env.sql, engine);
    await c.env.sql.run("DELETE FROM supplier_list WHERE tenant_id = ?", [U.id]);
  });

  it("the engine does not answer: nothing is imported, and no hash is kept in its place", async () => {
    const real = c.env.engine!, before = await kept(T);
    c.env.engine = (id: string) => new Proxy(real(id), { get: (o, k) => (k === "accountTokens" ? async () => { throw new Error("away"); } : Reflect.get(o, k)) });
    try {
      const r = await list(T, `Derde BV,${OTHER},NL`);
      expect(r.status).toBe(400);
      expect(r.json.error).toMatch(/engine did not answer.*nothing was imported/);
    } finally { c.env.engine = real; }
    expect(await kept(T)).toEqual(before);
  });

  it("a runner from before the tokens still sends the hash: it is not kept, and the same push again changes nothing", async () => {
    const O = await c.tenant("tokens-old-runner"), pdf = Buffer.from("%PDF-1.4 an old runner's bill"), doc = createHash("sha256").update(pdf).digest("hex"), at = c.clock.now.toISOString();
    const push = () => c.req("POST", "/v1/sync", { key: O.key, body: { documents: [{ sha256: doc, filename: "o.pdf", mime: "application/pdf", base64: pdf.toString("base64") }],
      invoices: [{ id: "AP-0001", vendor: "Bergtex Textil GmbH", invoice_no: "O-1", due_date: "2026-12-31", currency: "EUR", total: "10.00", status: "needs_review", doc_sha256: doc, received_at: at, updated_at: at, body: { id: "AP-0001", reading: { iban: "…3000", account_sha256: SHA } } }] } });
    const first = await push();
    expect(first.status, JSON.stringify(first.json)).toBe(200);
    const rows = JSON.stringify(await c.env.sql.all("SELECT * FROM invoices WHERE tenant_id = ?", [O.id]));
    expect(rows).toContain("…3000");
    expect(rows).not.toContain(SHA);
    expect(JSON.stringify((await push()).json)).toContain('"invoices":{"added":0,"changed":0,"unchanged":1');
  });

  it("a company without an engine: the last four alone, and never called the same account on them", async () => {
    const real = c.env.engine, R = await c.tenant("tokens-runner");
    c.env.engine = undefined;
    try {
      expect((await list(R, `Bergtex Textil GmbH,${IBAN},DE`)).status).toBe(200);
      expect(await kept(R)).toEqual([FULL_GIVEN]);
      await c.env.sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) SELECT ?, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256 FROM invoices WHERE tenant_id = ?", [R.id, T.id]);
      expect(await account(R, "Bergtex Textil GmbH")).toBe("not_compared");
      await c.env.sql.run("UPDATE supplier_list SET iban_last4 = '9999' WHERE tenant_id = ?", [R.id]);
      expect(await account(R, "Bergtex Textil GmbH")).toBe("differs");
    } finally { c.env.engine = real; }
  });
});
