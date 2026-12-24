// Where a company's engine writes the books (src/engine/feed.ts into the cloud's read model), a sync key has nothing to
// push there (POST /v1/sync): a pushed invoice row changed what the CFO reads above the payment, and one pushed audit row
// stopped the engine's feed for good, with nobody told.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import type { DB } from "../src/db/open.js";
import { applySync, SyncBatch } from "../cloud/src/sync.js";
import { engineWritesBooks } from "../cloud/src/engine/feedMark.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { auditRowHash, GENESIS } from "../cloud/src/chains.js";
import { pdfOf } from "./fakes/pdf.js";
import { EN } from "./fakes/apInvoices.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, t: TestTenant, ledger: DB;
beforeEach(async () => { c = testCloud({ engine: true, onLedger: (_t, db) => { ledger = db; } }); t = await c.tenant("northwind"); });
afterEach(() => c.close());

const file = async () => (await c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: "a.pdf", base64: Buffer.from(await pdfOf(EN)).toString("base64") } })).json.invoice as { id: string };
const engineSync = async () => (await c.req("POST", "/v1/engine/sync", { key: t.session })).json;
const push = (body: unknown) => c.req("POST", "/v1/sync", { key: t.key, body });
const note = () => { const b = Buffer.from("%PDF-1.4 a note"); return { sha256: createHash("sha256").update(b).digest("hex"), filename: "n.pdf", mime: "application/pdf", base64: b.toString("base64") }; };
async function auditRow() {
  const at = (await c.req("GET", "/v1/sync/state", { key: t.key })).json.audit as { seq: number; hash: string };
  const row = { seq: at.seq + 1, ts: c.clock.now.toISOString(), actor: "system", event: "note", subject: null, payload_json: "{}", prev_hash: at.hash || GENESIS };
  return { ...row, row_hash: await auditRowHash(row as never) };
}

describe("a company whose engine writes its books", () => {
  it("refuses a pushed invoice row: the page keeps the engine's supplier and amount", async () => {
    const { id } = await file();
    await engineSync();
    const before = (await c.req("GET", `/v1/invoices/${id}`, { key: t.session })).json as Record<string, unknown>;
    const { due_date, currency, doc_sha256, received_at } = before;
    const r = await push({ invoices: [{ id, vendor: "KPN Zakelijk B.V.", invoice_no: "KPN-1", due_date, currency, total: "12.00", status: "waiting_cfo", doc_sha256, received_at, updated_at: new Date(c.clock.now.getTime() + 60_000).toISOString(), body: { id, vendor: "KPN Zakelijk B.V.", total: "12.00" } }] });
    expect([r.status, r.json.code]).toEqual([409, "engine_writes_books"]);
    expect((await c.req("GET", `/v1/invoices/${id}`, { key: t.session })).json).toMatchObject({ vendor: before.vendor, total: before.total });
  });

  it("refuses a pushed audit row: the engine goes on feeding", async () => {
    await file();
    await engineSync();
    const r = await push({ audit_rows: [await auditRow()] });
    expect([r.status, r.json.code]).toEqual([409, "engine_writes_books"]);
    expect(await engineSync()).toMatchObject({ fed: true, error: null });
  });

  it("answers an empty push as before", async () => {
    await file();
    await engineSync();
    expect((await push({})).status).toBe(200);
  });

  it("a company fed before the mark existed is marked by the engine's next sync, also one with nothing to send", async () => {
    await file();
    await engineSync();
    await c.env.sql.run("DELETE FROM engine_feeds");
    const { cloudTarget } = await import("../cloud/src/engine/target.js"), { feedCloud } = await import("../src/engine/feed.js");
    const target = cloudTarget(new TenantDb(c.env.sql, t.id), c.env.blobs, () => c.clock.now, c.env.sql);
    expect((await feedCloud(ledger, target, c.clock.now)).batches).toBe(0);
    expect(await engineWritesBooks(c.env.sql, t.id)).toBe(true);
    expect((await push({ audit_rows: [await auditRow()] })).status).toBe(409);
  });

  it("a runner's first push that lands while the engine reads keeps the books: the engine claims nothing, the runner goes on", async () => {
    const { cloudTarget } = await import("../cloud/src/engine/target.js"), { feedCloud } = await import("../src/engine/feed.js");
    await file();
    t = await c.tenant("runner");
    const real = cloudTarget(new TenantDb(c.env.sql, t.id), c.env.blobs, () => c.clock.now, c.env.sql);
    const raced = { ...real, state: async () => { const s = await real.state(); expect((await push({ audit_rows: [await auditRow()] })).status).toBe(200); return s; } };
    await expect(feedCloud(ledger, raced, c.clock.now)).rejects.toThrow(/nothing was sent/);
    expect(await engineWritesBooks(c.env.sql, t.id)).toBe(false);
    expect((await push({ audit_rows: [await auditRow()] })).status).toBe(200);
  });

  it("a push already on its way when the engine claims writes nothing, and the engine goes on", async () => {
    await file();
    await c.env.sql.run("DROP TABLE IF EXISTS engine_feeds");
    for (const x of ["audit_rows", "ledger_entries", "documents", "vendors", "invoices", "payments", "transactions"]) await c.env.sql.run(`DELETE FROM ${x} WHERE tenant_id = ?`, [t.id]);
    // Held at its last step before the write: its file is being stored while the engine feeds for the first time.
    const doc = note(), row = await auditRow(), put = c.env.blobs.put.bind(c.env.blobs);
    let claimed = false;
    c.env.blobs.put = async (...a) => {
      if (!claimed && a[0].endsWith(doc.sha256)) { claimed = true; const { cloudTarget } = await import("../cloud/src/engine/target.js"); await cloudTarget(new TenantDb(c.env.sql, t.id), c.env.blobs, () => c.clock.now, c.env.sql).claim!({ audit: { seq: 0, hash: null }, ledger: { entry_id: 0, hash: null }, documents: [] }); }
      return put(...a);
    };
    const r = await push({ documents: [doc], audit_rows: [row] });
    expect(claimed).toBe(true);
    expect([r.status, r.json.code]).toEqual([409, "engine_writes_books"]);
    expect(await c.env.sql.first("SELECT COUNT(*) AS n FROM audit_rows WHERE tenant_id = ?", [t.id])).toEqual({ n: 0 });
    // The refusal is the transaction's own: the same without the route's look before it.
    const key = (await c.env.sql.first<{ id: string }>("SELECT id FROM api_keys WHERE tenant_id = ? AND revoked_at IS NULL LIMIT 1", [t.id]))!.id;
    await expect(applySync(new TenantDb(c.env.sql, t.id), c.env.blobs, SyncBatch.parse({ audit_rows: [row] }), c.clock.now, { kind: "key", principal: key })).rejects.toThrow(/nothing of it was written/);
  });

  it("a runner's document with no chain row yet is seen: the engine claims nothing", async () => {
    const { cloudTarget } = await import("../cloud/src/engine/target.js"), { feedCloud } = await import("../src/engine/feed.js");
    await file();
    t = await c.tenant("runner");
    expect((await push({ documents: [note()] })).json).toMatchObject({ applied: { documents: { added: 1 } } });
    await expect(feedCloud(ledger, cloudTarget(new TenantDb(c.env.sql, t.id), c.env.blobs, () => c.clock.now, c.env.sql), c.clock.now)).rejects.toThrow(/nothing was sent/);
    expect(await engineWritesBooks(c.env.sql, t.id)).toBe(false);
    expect((await push({ audit_rows: [await auditRow()] })).status).toBe(200);
  });

  it("another company, whose runner writes the books, goes on pushing", async () => {
    await file();
    await engineSync();
    t = await c.tenant("runner");
    expect((await push({ audit_rows: [await auditRow()] })).status).toBe(200);
  });
});
