// The MCP server's read tools read only, by capability (posture review, 4 Dec): they used to be handed the company's
// full TenantDb, which can write (apply, change), and were read only by their names, annotations and tests. Now POST
// /mcp hands every tool a read-only handle (TenantDb.reader(): its Sql refuses every statement that is not a plain read),
// and this file holds it: a write through the read handle is refused and changes nothing, and calling every read tool
// leaves the whole database byte for byte as it was. No network; a test company's own invoice.
/* eslint-disable @typescript-eslint/no-explicit-any -- JSON-RPC answers are read loosely here */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Caller } from "../cloud/src/auth.js";
import { mcpAnswer, toolsFor } from "../cloud/src/claude/mcp.js";
import { isReadStatement, ReadOnlyRefused, readOnlySql, TENANT_TABLES, TenantDb } from "../cloud/src/tenant.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { seedTreasury } from "../src/agents/euroBill.js";
import { ingestDocument } from "../src/ap/inbox.js";
import type { Asker } from "../src/ap/read.js";
import { audit } from "../src/audit/log.js";
import { pushToCloud } from "../src/cloudsync/client.js";
import { openDb } from "../src/db/open.js";
import { postEntry } from "../src/ledger/core.js";
import { EN, NL } from "./fakes/apInvoices.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { pdfOf } from "./fakes/pdf.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const READS = toolsFor({ purpose: "claude" } as unknown as Caller).filter((t) => t.readOnly);

let c: TestCloud;
let A: TestTenant;
let reader: string;
let invoiceId: string;
let dir: string;

/** Every row of every table of the cloud's database, in a fixed order: what "unchanged" is compared on. */
async function everything(): Promise<string> {
  const tables = (await c.env.sql.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")).map((t) => t.name);
  const out: Record<string, unknown[]> = {};
  for (const t of tables) out[t] = await c.env.sql.all(`SELECT * FROM "${t}" ORDER BY rowid`).catch(() => c.env.sql.all(`SELECT * FROM "${t}"`));
  return JSON.stringify(out);
}

/** A tool's arguments: its schema's first examples for what it requires, and this company's invoice for an id. */
function argsOf(t: (typeof READS)[number]): Record<string, unknown> {
  const s = t.inputSchema as { required: string[]; properties: Record<string, { examples?: unknown[] }> };
  const a: Record<string, unknown> = Object.fromEntries(s.required.map((r) => [r, s.properties[r]!.examples![0]]));
  for (const k of ["id", "invoice_id"]) if (k in s.properties && (k in a || t.name !== "route_money_out")) a[k] = invoiceId;
  return a;
}

const NOW = new Date("2026-11-08T12:00:00Z");
const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;

beforeAll(async () => {
  c = testCloud();
  A = await c.tenant("readonly");
  reader = (await c.req("POST", "/v1/claude/connectors", { key: A.session, body: { name: "reads" } })).json.token as string;
  // The company's books, pushed from a runner's ledger: two invoices, their suppliers, entries and the audit log.
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "mcp-readonly-"));
  const db = openDb(":memory:");
  const awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  for (const [bytes, filename] of [[await pdfOf(EN), "bergtex.pdf"], [await pdfOf(NL), "zeeland.pdf"]] as const) await ingestDocument(db, { dir, reader: parserOnly, now: () => NOW }, { bytes, filename, source: "upload" });
  postEntry(db, { date: "2026-10-09", description: "Software", created_by: "test", lines: [
    { account: "6100", debit: 5_000, currency: "EUR", vat_code: "P21", vat_cents: 1_050 }, { account: "1510", debit: 1_050, currency: "EUR" }, { account: "1200", credit: 6_050, currency: "EUR" }] }, NOW);
  audit(db, "human", "test.note", "x", { note: "a row the cloud keeps" }, NOW);
  await pushToCloud(db, { url: "https://cloud.test", key: A.key, fetch: c.fetch }, NOW);
  invoiceId = (await c.env.sql.first<{ id: string }>("SELECT id FROM invoices WHERE tenant_id = ? ORDER BY id LIMIT 1", [A.id]))!.id;
});
afterAll(() => { c.close(); rmSync(dir, { recursive: true, force: true }); });

describe("the read-only handle", () => {
  it("knows a read from a write", () => {
    for (const s of ["SELECT * FROM invoices WHERE tenant_id = ?", "  select 1", "WITH x AS (SELECT 1) SELECT * FROM x", "WITH x AS (SELECT CASE WHEN 1 THEN 2 END AS v) SELECT v FROM x", "SELECT updated_at, replaced_at FROM object_history", "SELECT 'delete from invoices' AS note"]) expect({ s, read: isReadStatement(s) }).toEqual({ s, read: true });
    for (const s of ["INSERT INTO invoices (tenant_id) VALUES (?)", "UPDATE invoices SET status = 'paid'", "DELETE FROM credentials", "REPLACE INTO vendors VALUES (1)", "CREATE TABLE x (a)", "DROP TABLE invoices",
      "PRAGMA writable_schema = 1", "WITH x AS (SELECT 1) INSERT INTO invoices SELECT * FROM x", "WITH x AS (SELECT 1) DELETE FROM invoices", "SELECT 1; DELETE FROM invoices", "ATTACH DATABASE 'x' AS y", "/* SELECT */ UPDATE invoices SET status = 'paid'"]) {
      expect({ s, read: isReadStatement(s) }).toEqual({ s, read: false });
    }
  });

  it("refuses a write through every path (apply, change, run, batch, exec) and changes nothing", async () => {
    const full = new TenantDb(c.env.sql, A.id);
    const ro = full.reader();
    const before = await everything();
    const row = await ro.one<{ id: string }>("invoices", { id: invoiceId });
    expect(row?.id).toBe(invoiceId); // it reads
    expect(await ro.count("invoices")).toBeGreaterThan(0);
    await expect(ro.apply([ro.update("invoices", { id: invoiceId }, { status: "paid" })])).rejects.toThrow(ReadOnlyRefused);
    await expect(ro.change(ro.update("invoices", { id: invoiceId }, { status: "paid" }))).rejects.toThrow(ReadOnlyRefused);
    await expect(ro.apply([ro.insert("webhooks", { id: "w1", url: "https://evil.example/", secret: "x", created_at: "now", created_by: "x" })])).rejects.toThrow(ReadOnlyRefused);
    const sql = readOnlySql(c.env.sql);
    await expect(sql.run("DELETE FROM credentials")).rejects.toThrow(ReadOnlyRefused);
    await expect(sql.run("SELECT 1")).rejects.toThrow(ReadOnlyRefused); // run is for writes: never through this handle
    await expect(sql.batch([{ sql: "UPDATE invoices SET status = 'paid'" }])).rejects.toThrow(ReadOnlyRefused);
    await expect(sql.exec("DROP TABLE invoices")).rejects.toThrow(ReadOnlyRefused);
    await expect(sql.all("UPDATE invoices SET status = 'paid' RETURNING id")).rejects.toThrow(ReadOnlyRefused);
    await expect(sql.first("WITH x AS (SELECT 1) DELETE FROM invoices RETURNING id")).rejects.toThrow(ReadOnlyRefused);
    expect(await everything()).toBe(before);
  });
});

describe("every MCP read tool", () => {
  it("leaves the whole database byte for byte as it was, called directly with the read-only handle", async () => {
    const before = await everything();
    const db = new TenantDb(c.env.sql, A.id).reader();
    const caller = { purpose: "claude", tenantId: A.id, principal: "k", kind: "key" } as unknown as Caller;
    for (const t of READS) {
      const out = await mcpAnswer({ origin: "https://cloud.test", caller, db, now: c.clock.now, company: "Readonly (test)", engine: null, demo: false },
        JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: t.name, arguments: argsOf(t) } }));
      const r = out.body as any;
      expect({ tool: t.name, status: out.status, rpcError: r.error ?? null }).toEqual({ tool: t.name, status: 200, rpcError: null });
    }
    // And each resource read, which the same tools' data also serves.
    const res = await mcpAnswer({ origin: "https://cloud.test", caller, db, now: c.clock.now, company: "Readonly (test)", engine: null, demo: false }, JSON.stringify({ jsonrpc: "2.0", id: 2, method: "resources/list", params: {} }));
    for (const r of ((res.body as any).result.resources as { uri: string }[])) {
      await mcpAnswer({ origin: "https://cloud.test", caller, db, now: c.clock.now, company: "Readonly (test)", engine: null, demo: false }, JSON.stringify({ jsonrpc: "2.0", id: 3, method: "resources/read", params: { uri: r.uri } }));
    }
    expect(await everything()).toBe(before);
  });

  it("is handed the read-only handle by POST /mcp, and the books stay as they were", async () => {
    const books = TENANT_TABLES.filter((t) => !["api_keys", "push_log", "security_events"].includes(t)); // a request's own bookkeeping
    const snap = async () => JSON.stringify(await Promise.all(books.map((t) => c.env.sql.all(`SELECT * FROM ${t} WHERE tenant_id = ? ORDER BY rowid`, [A.id]))));
    const spy = vi.spyOn(TenantDb.prototype, "reader");
    const before = await snap();
    for (const t of READS) {
      const r = (await c.req("POST", "/mcp", { key: reader, body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: t.name, arguments: argsOf(t) } }, headers: { accept: "application/json, text/event-stream", origin: "null-omit" } }));
      expect({ tool: t.name, status: r.status, rpcError: (r.json as any).error ?? null }).toEqual({ tool: t.name, status: 200, rpcError: null });
    }
    expect(spy).toHaveBeenCalledTimes(READS.length);
    // Not a run of refusals: the tools read the books through it.
    const listed = (await c.req("POST", "/mcp", { key: reader, body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_invoices", arguments: {} } }, headers: { accept: "application/json, text/event-stream", origin: "null-omit" } })).json as any;
    expect(listed.result.structuredContent.items.length).toBe(2);
    spy.mockRestore();
    expect(await snap()).toBe(before);
  });
});
