// A company whose books in the read model somebody else wrote (test/engine-books-sync-refused.test.ts closes that door):
// its owners hear it the same day, once, the platform sees it, and only the platform, with a named admin's passkey and a
// reason, puts the read model back to the engine's ledger. Mostly the refusals: a sync key, an owner alone, a repeated
// call and a runner's books take nothing out, and no row the engine wrote is ever lost.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import type { DB } from "../src/db/open.js";
import { newAdminKey } from "../cloud/src/adminKeys.js";
import { ADMIN_STEP_UP_HEADER } from "../cloud/src/adminPasskeys.js";
import { auditRowHash, GENESIS } from "../cloud/src/chains.js";
import { FED_TABLE } from "../cloud/src/engine/feedMark.js";
import { applySync, SyncBatch } from "../cloud/src/sync.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { softPasskey } from "../src/metal/softPasskey.js";
import { pdfOf } from "./fakes/pdf.js";
import { EN } from "./fakes/apInvoices.js";
import { ADMIN_TOKEN, signInAssertion, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, t: TestTenant, ledger: DB, mails: { to: string; subject: string; text: string }[];
beforeEach(async () => {
  c = testCloud({ engine: true, onLedger: (_t, db) => { ledger = db; } });
  t = await c.tenant("northwind");
  await c.req("POST", "/v1/engine/sync", { key: t.session });
  mails = [];
  await c.env.sql.run("UPDATE users SET email = 'owner@northwind.test' WHERE id = ?", [t.owner]);
  c.env.alerts = { email: { name: "test", send: async (m: { to: string; subject: string; text: string }) => { mails.push(m); return { ok: true }; } } } as never;
});
afterEach(() => c.close());

const day = 86_400_000;
const later = (ms: number) => { c.clock.now = new Date(c.clock.now.getTime() + ms); };
/** One action of the engine itself, as the nightly autopilot asks it (no session, which ends after 15 minutes). */
const sync = () => c.env.engine!(t.id).sync();
const file = async (name = "a.pdf") => c.env.engine!(t.id).upload({ filename: name, mime: "application/pdf", bytes: new Uint8Array(await pdfOf(EN)) } as never);
const rows = async <T>(sql: string): Promise<T[]> => c.env.sql.all<T>(sql, [t.id]);
/** As a sync key pushed it before the engine's books were closed to it: with the key named, and no claim standing in its way. */
async function asKey(body: unknown): Promise<void> {
  const key = (await c.env.sql.first<{ id: string }>("SELECT id FROM api_keys WHERE tenant_id = ? AND revoked_at IS NULL AND scopes LIKE '%sync%' LIMIT 1", [t.id]))!.id;
  await c.env.sql.run(FED_TABLE);
  await c.env.sql.run("DELETE FROM engine_feeds WHERE tenant_id = ?", [t.id]);
  await applySync(new TenantDb(c.env.sql, t.id), c.env.blobs, SyncBatch.parse(body), c.clock.now, { kind: "key", principal: key });
}
async function foreignAuditRow() {
  const at = (await rows<{ seq: number; row_hash: string }>("SELECT seq, row_hash FROM audit_rows WHERE tenant_id = ? ORDER BY seq DESC LIMIT 1"))[0];
  const row = { seq: (at?.seq ?? 0) + 1, ts: c.clock.now.toISOString(), actor: "system", event: "note", subject: null, payload_json: "{}", prev_hash: at?.row_hash ?? GENESIS };
  return { ...row, row_hash: await auditRowHash(row as never) };
}
async function pushedInvoice(over: Record<string, unknown> = {}) {
  const inv = (await rows<Record<string, string>>("SELECT * FROM invoices WHERE tenant_id = ?"))[0]!;
  return { id: inv.id, vendor: "KPN Zakelijk B.V.", invoice_no: "KPN-1", due_date: inv.due_date, currency: inv.currency, total: "12.00", status: "waiting_cfo", doc_sha256: inv.doc_sha256, received_at: inv.received_at, updated_at: "2099-01-01T00:00:00.000Z", body: { vendor: "KPN Zakelijk B.V." }, ...over };
}
/** The engine's ledger put back to an earlier copy of itself, in place, as a restore does. */
function restore(copy: Buffer): void {
  const old = new Database(copy), made = ledger.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger'").all() as { name: string; sql: string }[];
  ledger.pragma("foreign_keys = OFF");
  for (const x of made) ledger.exec(`DROP TRIGGER "${x.name}"`);
  for (const { name } of ledger.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]) {
    ledger.exec(`DELETE FROM "${name}"`);
    if (!old.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)) continue;
    for (const r of old.prepare(`SELECT * FROM "${name}"`).all() as Record<string, unknown>[]) ledger.prepare(`INSERT INTO "${name}" (${Object.keys(r).map((k) => `"${k}"`).join(", ")}) VALUES (${Object.keys(r).map(() => "?").join(", ")})`).run(...Object.values(r));
  }
  for (const x of made) ledger.exec(x.sql);
  ledger.pragma("foreign_keys = ON");
  old.close();
}
const told = async (kind: string) => rows<{ detail_json: string }>(`SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = '${kind}'`);

/** A named admin with a passkey, and a fresh step-up for each call. */
async function admin(id = "ops-books", scopes: ("read" | "recovery" | "tenants")[] = ["read", "recovery"]) {
  const k = await newAdminKey({ id, scopes, days: 30, now: c.clock.now });
  c.env.adminKeys = [c.env.adminKeys, k.entry].filter(Boolean).join(",");
  const pk = { pk: softPasskey(), credential_id: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url") };
  const ask = async (purpose: string) => (await c.req("POST", "/v1/admin/passkey/challenge", { key: k.key, body: { purpose } })).json as { challenge_id: string; challenge: string };
  const reg = await ask("register"), xy = (h: string) => Buffer.from(h.slice(2), "hex").toString("base64url");
  expect((await c.req("POST", "/v1/admin/passkey", { key: k.key, body: { challenge_id: reg.challenge_id, credential_id: pk.credential_id, x: xy(pk.pk.key.qx), y: xy(pk.pk.key.qy), assertion: signInAssertion(pk, reg.challenge) } })).status).toBe(201);
  const up = async () => { const ch = await ask("step-up"); return (await c.req("POST", "/v1/admin/step-up", { key: k.key, body: { challenge_id: ch.challenge_id, credential_id: pk.credential_id, assertion: signInAssertion(pk, ch.challenge) } })).json.step_up as string; };
  const call = async (method: string, path: string, body?: unknown, stepUp?: string) => c.req(method, path, { key: k.key, body, headers: { [ADMIN_STEP_UP_HEADER]: stepUp ?? await up() } });
  return { key: k.key, up, ask, pk, plan: () => call("GET", `/v1/admin/tenants/${t.id}/books`), repair: (body: unknown, stepUp?: string) => call("POST", `/v1/admin/tenants/${t.id}/books/repair`, body, stepUp), companies: () => call("GET", "/v1/admin/companies") };
}
const REASON = "a stolen sync key wrote into the books";
type Plan = { plan_sha256: string | null; audit_rows: { taken_out: number; kept_to: number }; foreign: { count: number; first: string[] }; put_right: { count: number; first: string[] } };

describe("the alarm", () => {
  it("a refused feed is told to every owner once, not once per pass; the platform sees it; a week later again", async () => {
    await file(); await sync();
    await asKey({ audit_rows: [await foreignAuditRow()] });
    for (let i = 0; i < 4; i++) expect(await sync()).toMatchObject({ fed: false });
    expect(await told("books.feed_refused")).toHaveLength(1);
    expect(mails.filter((m) => m.to === "owner@northwind.test" && /stand still/.test(m.subject))).toHaveLength(1);
    later(day); await sync(); later(day); await sync();
    expect(await told("books.feed_refused")).toHaveLength(1);
    expect(await rows("SELECT seq FROM security_log WHERE tenant_id = ? AND kind = 'tamper.alarm'")).toHaveLength(1);
    const seen = (await (await admin()).companies()).json.companies as { id: string; books: { reason: string; since: string } | null }[];
    expect(seen.find((x) => x.id === t.id)!.books).toMatchObject({ reason: "refused" });
    later(6 * day); await sync();
    expect(await told("books.feed_refused")).toHaveLength(2);
  });

  it("a row changed under the engine's own, which no feed is refused for, is found the same day and told once", async () => {
    await file(); await sync();
    later(day);
    await asKey({ invoices: [await pushedInvoice()] });
    expect(await sync()).toMatchObject({ fed: true });
    await sync(); await sync();
    expect(await told("books.feed_changed")).toHaveLength(1);
  });

  it("an owner whose notice could not be written is told by the next pass", async () => {
    await file(); await sync();
    await asKey({ audit_rows: [await foreignAuditRow()] });
    await c.env.sql.exec("CREATE TRIGGER no_events BEFORE INSERT ON security_events BEGIN SELECT RAISE(ABORT, 'full'); END");
    await sync();
    await c.env.sql.exec("DROP TRIGGER no_events");
    await sync();
    expect(await told("books.feed_refused")).toHaveLength(1);
  });

  it("a changed row told yesterday does not keep a refused feed quiet today", async () => {
    await file(); await sync(); later(day);
    await asKey({ invoices: [await pushedInvoice()] });
    await sync();
    expect(await told("books.feed_changed")).toHaveLength(1);
    later(day);
    await asKey({ audit_rows: [await foreignAuditRow()] });
    for (let i = 0; i < 3; i++) { await sync(); later(day); }
    expect(await told("books.feed_refused")).toHaveLength(1);
  });

  it("a pass that ends between taking the telling and telling leaves it to a later one", async () => {
    await file(); await sync();
    await asKey({ audit_rows: [await foreignAuditRow()] });
    const run = c.env.sql.run.bind(c.env.sql);
    c.env.sql.run = (async (q: string, p?: never) => { const r = await run(q, p); if (/SET telling_at = \? WHERE/.test(q)) throw new Error("the isolate ended"); return r; }) as never;
    await sync();
    c.env.sql.run = run as never;
    expect(await told("books.feed_refused")).toHaveLength(0);
    await sync();
    expect(await told("books.feed_refused")).toHaveLength(0);
    later(6 * 60_000); await sync(); await sync();
    expect(await told("books.feed_refused")).toHaveLength(1);
  });

  it("an older copy of the ledger that still fits the books is said to the platform, once a day", async () => {
    await file(); await sync();
    await c.env.sql.run("UPDATE engine_feed_heads SET audit_seq = audit_seq + 5 WHERE tenant_id = ?", [t.id]);
    later(day); await sync(); await sync();
    const said = async () => rows("SELECT seq FROM security_log WHERE tenant_id = ? AND kind = 'tamper.alarm' AND detail_json LIKE '%engine_ledger_older%'");
    expect(await said()).toHaveLength(1);
    later(day); await sync();
    expect(await said()).toHaveLength(2);
  });

  it("tells nobody while nothing is wrong, nor for a runner's company whose engine holds nothing of its own", async () => {
    await file(); await sync(); later(day); await sync();
    expect(await told("books.feed_changed")).toHaveLength(0);
    t = await c.tenant("runner");
    await asKey({ audit_rows: [await foreignAuditRow()] });
    expect(await sync()).toMatchObject({ fed: false });
    expect(await told("books.feed_refused")).toHaveLength(0);
  });
});

describe("the way back", () => {
  /** Hit by both: an invoice and its stamp overwritten, an invoice of nobody's, a row on the end of the chain; then more work in the engine. */
  async function hit() {
    await file(); await sync();
    await asKey({ invoices: [await pushedInvoice(), await pushedInvoice({ id: "AP-FOREIGN" })], audit_rows: [await foreignAuditRow()] });
    await file("b.pdf");
    expect(await sync()).toMatchObject({ fed: false });
  }
  const books = async () => ({ audit: await rows("SELECT seq, row_hash FROM audit_rows WHERE tenant_id = ? ORDER BY seq"), invoices: await rows("SELECT id, vendor, total, updated_at FROM invoices WHERE tenant_id = ? ORDER BY id") });

  it("puts the books back to the engine's ledger, keeps what it takes out, and feeds again", async () => {
    await hit();
    const engineRows = (await books()).audit.slice(0, -1), a = await admin();
    const plan = (await a.plan()).json.plan as Plan;
    expect(plan).toMatchObject({ audit_rows: { taken_out: 1, kept_to: engineRows.length }, foreign: { count: 1, first: ["invoices AP-FOREIGN"] } });
    const r = await a.repair({ reason: REASON, plan_sha256: plan.plan_sha256 });
    expect([r.status, r.json.fed, r.json.error]).toEqual([200, true, null]);
    const after = await books();
    expect(after.audit.slice(0, engineRows.length)).toEqual(engineRows);
    expect(after.audit).toEqual(ledger.prepare("SELECT seq, row_hash FROM audit_log ORDER BY seq").all());
    const own = ledger.prepare("SELECT id, vendor, total FROM ap_invoices ORDER BY id").all();
    expect((after.invoices as { id: string; vendor: string; total: string }[]).map(({ id, vendor, total }) => ({ id, vendor, total }))).toEqual(own);
    // Nothing thrown away: what was taken out stands apart, and what was replaced is in the history.
    expect((await rows<{ kind: string }>("SELECT kind FROM books_set_aside WHERE tenant_id = ? ORDER BY kind")).map((x) => x.kind)).toEqual(["audit_rows", "invoices"]);
    expect((await rows<{ body_json: string }>("SELECT body_json FROM object_history WHERE tenant_id = ? AND kind = 'invoice'")).some((h) => /KPN/.test(h.body_json))).toBe(true);
    // Told, with the reason and who; and the alarm is over.
    expect(JSON.parse((await told("books.repaired"))[0]!.detail_json)).toMatchObject({ reason: REASON, rows_taken_out: "2" });
    expect(((await a.companies()).json.companies as { id: string; books: unknown }[]).find((x) => x.id === t.id)!.books).toBeNull();
    expect(await sync()).toMatchObject({ fed: true, error: null });
  });

  it("refuses a sync key, an owner, the old admin token, an admin without the scope, a passkey check or a reason: nothing changes", async () => {
    await hit();
    const a = await admin(), before = await books(), path = `/v1/admin/tenants/${t.id}/books/repair`;
    const plan_sha256 = ((await a.plan()).json.plan as Plan).plan_sha256!, body = { reason: REASON, plan_sha256 };
    const owner = await c.tenant("another");
    for (const key of [t.key, owner.key, owner.session, a.key, ADMIN_TOKEN]) expect([401, 403]).toContain((await c.req("POST", path, { key, body })).status);
    expect((await (await admin("ops-reader", ["read"])).repair(body)).status).toBe(403);
    expect((await a.repair({ plan_sha256 })).status).toBe(400);
    expect((await a.repair({ reason: "  ", plan_sha256 })).status).toBe(400);
    expect(await books()).toEqual(before);
  });

  it("a second call with the same plan, two at once, and a plan of other books take nothing out", async () => {
    await hit();
    const a = await admin(), body = { reason: REASON, plan_sha256: ((await a.plan()).json.plan as Plan).plan_sha256 };
    expect((await a.repair({ ...body, plan_sha256: "0".repeat(64) })).json.code).toBe("plan_changed");
    // Both checks first, one after the other: a passkey counts its signatures, so two made at once may arrive in the
    // wrong order, and the older one is then refused at the check (401), before the repair this test is about.
    const first = await a.up(), second = await a.up();
    const two = await Promise.all([a.repair(body, first), a.repair(body, second)]);
    expect(two.map((r) => r.status).sort()).toEqual([200, 409]);
    await file("c.pdf"); await sync();
    const before = await books(), again = await a.repair(body);
    expect([again.status, again.json.code]).toEqual([409, "nothing_to_repair"]);
    expect(await books()).toEqual(before);
    expect((await a.plan()).json.plan).toMatchObject({ plan_sha256: null });
  });

  it("a runner's books are refused, whatever the engine holds", async () => {
    await file();
    for (const x of ["audit_rows", "ledger_entries", "ledger_lines", "documents", "vendors", "invoices", "payments", "transactions", "engine_feeds"]) await c.env.sql.run(`DELETE FROM ${x} WHERE tenant_id = ?`, [t.id]).catch(() => undefined);
    await asKey({ audit_rows: [await foreignAuditRow()] });
    const a = await admin(), before = await books(), seen = await a.plan();
    expect([seen.status, seen.json.code]).toEqual([409, "runner_books"]);
    expect((await a.repair({ reason: REASON, plan_sha256: "0".repeat(64) })).json.code).toBe("runner_books");
    expect(await books()).toEqual(before);
  });

  it("rows no key can have pushed stay: the engine may be the older one", async () => {
    await hit();
    await c.env.sql.run("DELETE FROM push_log WHERE tenant_id = ?", [t.id]);
    expect((await (await admin()).plan()).json.code).toBe("no_key_pushed");
  });

  it("an engine restored to just before a bill takes nothing out: the read model is the newer one", async () => {
    await file(); await sync();
    // A key did push once, which says nothing of who wrote these rows.
    await c.env.sql.run("INSERT INTO push_log (tenant_id, id, by_key, at) VALUES (?, 'p_1', 'k', ?)", [t.id, c.clock.now.toISOString()]);
    const copy = ledger.serialize();
    later(600_000); await file("b.pdf"); await sync();
    const before = await books();
    restore(copy);
    expect(await sync()).toMatchObject({ fed: false });
    const a = await admin(), seen = await a.plan();
    expect([seen.status, seen.json.code]).toEqual([409, "engine_behind"]);
    expect((await a.repair({ reason: REASON, plan_sha256: "0".repeat(64), engine_not_restored: true })).json.code).toBe("engine_behind");
    expect(await books()).toEqual(before);
  });

  it("books hit before the engine's place was noted need the admin's word that it was not restored, and the owners read it", async () => {
    await hit();
    await c.env.sql.run("DELETE FROM engine_feed_heads WHERE tenant_id = ?", [t.id]);
    const a = await admin(), before = await books(), plan = (await a.plan()).json.plan as Plan & { engine_head: string };
    expect(plan.engine_head).toBe("unknown");
    expect((await a.repair({ reason: REASON, plan_sha256: plan.plan_sha256 })).json.code).toBe("origin_unknown");
    expect(await books()).toEqual(before);
    expect((await a.repair({ reason: REASON, plan_sha256: plan.plan_sha256, engine_not_restored: true })).status).toBe(200);
    expect((await told("books.repaired"))[0]!.detail_json).toMatch(/not restored/);
  });

  it("a plan does not fit once a row it would replace has changed again", async () => {
    await hit();
    const a = await admin(), plan = (await a.plan()).json.plan as Plan;
    await asKey({ invoices: [await pushedInvoice({ total: "13.00", updated_at: "2099-02-01T00:00:00.000Z", body: { vendor: "Somebody" } })] });
    expect((await a.repair({ reason: REASON, plan_sha256: plan.plan_sha256 })).json.code).toBe("plan_changed");
  });

  it("many rows go in parts, each with a plan of its own", async () => {
    await file(); await sync();
    const one = await pushedInvoice();
    await asKey({ invoices: Array.from({ length: 230 }, (_, i) => ({ ...one, id: `AP-F${i}` })) });
    const a = await admin(), go = async () => (await a.repair({ reason: REASON, plan_sha256: ((await a.plan()).json.plan as Plan).plan_sha256 })).json;
    expect(await go()).toMatchObject({ taken_out: 200, left: 30 });
    expect(await go()).toMatchObject({ taken_out: 30, left: 0, fed: true });
    expect((await books()).invoices).toHaveLength(1);
    expect(await rows("SELECT id FROM books_set_aside WHERE tenant_id = ?")).toHaveLength(230);
  });

  it("a row the engine once sent and no longer has stays", async () => {
    await hit();
    ledger.prepare("INSERT INTO cloud_feed_sent (kind, id, sha256) VALUES ('invoices', 'AP-FOREIGN', 'x')").run();
    const a = await admin(), plan = (await a.plan()).json.plan as Plan;
    expect(plan.foreign.count).toBe(0);
    expect((await a.repair({ reason: REASON, plan_sha256: plan.plan_sha256 })).status).toBe(200);
    expect(await rows("SELECT id FROM invoices WHERE tenant_id = ? AND id = 'AP-FOREIGN'")).toHaveLength(1);
  });

  it("another company's books are not touched", async () => {
    await hit();
    const mine = t;
    t = await c.tenant("runner"); await asKey({ audit_rows: [await foreignAuditRow()] });
    const theirs = await books(), other = t; t = mine;
    const a = await admin();
    expect((await a.repair({ reason: REASON, plan_sha256: ((await a.plan()).json.plan as Plan).plan_sha256 })).status).toBe(200);
    t = other;
    expect(await books()).toEqual(theirs);
  });
});
