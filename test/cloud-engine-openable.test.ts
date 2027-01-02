// Which engine opens (cloud/src/engine/openable.ts; money-path re-review, 22 Dec 2026), asked of the Durable Object's own
// open (cloud/src/engine/hostWorker.ts openHost) on kept storage, each time as a new isolate with nothing in memory:
//   - an ordinary company that is only closed still opens in its retention window: its hourly reconciliation must be able
//     to adopt a payout still SUBMITTING at the bank (invariant 3), and its people may still drop approval keys;
//   - a company purged ('[purged]') or swept ('[swept]') never opens again;
//   - a visitor's test company opens only while its try_companies row is neither wiped nor past its time;
//   - a row that cannot be read refuses (fail closed).
// Test money only; no network (no Airwallex binding: the reconciliation's reads are not reached).
import Database from "better-sqlite3";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { d1Sql, type D1Like, type Sql } from "../cloud/src/store.js";
import { EngineClosed, openableCompany } from "../cloud/src/engine/openable.js";
import { closeTenant, purgeExpired } from "../cloud/src/privacy.js";
import { sqlBlobs } from "../cloud/src/blobsSql.js";
import { sqliteSql } from "../cloud/src/node.js";
import { ensureSchema } from "../cloud/src/app.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { sqliteDoStorage } from "./support/doStorage.js";
import { seedCleanSanctionsListSync } from "./support/sanctionsCloud.js";

vi.mock("pdfkit", async (orig) => ({ ...(await orig<object>()), registerStdFonts: () => undefined }));
const { openHost } = await import("../cloud/src/engine/hostWorker.js");

const NOW = new Date("2026-12-22T09:00:00Z");
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(NOW); });
afterAll(() => { vi.useRealTimers(); });

type V = string | number | null;
function d1(db: Database.Database): D1Like {
  const stmt = (sql: string, params: V[] = []) => ({
    sql, params,
    bind: (...v: V[]) => stmt(sql, v),
    all: async <T>() => ({ results: db.prepare(sql).all(...params) as T[] }),
    first: async <T>() => ((db.prepare(sql).get(...params) as T | undefined) ?? null),
    run: async () => { const s = db.prepare(sql); return { meta: { changes: s.reader ? (s.all(...params), 0) : s.run(...params).changes } }; },
  });
  return {
    prepare: (sql: string) => stmt(sql),
    batch: async (s: unknown[]) => { db.transaction(() => { for (const x of s as { sql: string; params: V[] }[]) db.prepare(x.sql).run(...x.params); })(); return []; },
    exec: async (sql: string) => { db.exec(sql); return {}; },
  } as unknown as D1Like;
}
const RP = "cloud.test", ORIGIN = `https://${RP}`;
const ORD = "t_ordinaryco01", TRY = "t_try_0123456789abcdef";

function cloud() {
  const db = new Database(":memory:");
  for (const f of readdirSync("cloud/migrations").sort()) db.exec(readFileSync(`cloud/migrations/${f}`, "utf8"));
  for (const t of [ORD, TRY]) db.prepare("INSERT INTO tenants (id, slug, name, language, created_at) VALUES (?, ?, 'Open Co', 'en', '2026-12-01')").run(t, t.replace(/_/g, "-"));
  db.prepare("INSERT INTO try_companies (tenant_id, created_at, expires_at, pool, addr, visitor_sha256) VALUES (?, '2026-12-22T08:00:00.000Z', '2026-12-23T08:00:00.000Z', 'public', 'addr', ?)").run(TRY, "0".repeat(64));
  seedCleanSanctionsListSync(db);
  return db;
}
/** A company's object storage, kept between opens as the Durable Object keeps it. */
function kept() {
  const raw = new Database(":memory:");
  const storage = { ...sqliteDoStorage(raw), deleteAll: async () => undefined };
  storage.sql.exec("CREATE TABLE IF NOT EXISTS do_state (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID");
  return { ctx: { storage } as never };
}
const env = (db: Database.Database) => ({ RP_ID: RP, ORIGIN, DB: d1(db) }) as never;

describe("an ordinary company's engine after it closed (re-review must-fix)", () => {
  it("opens again on its kept storage in a new isolate: its ledger is there, its reconciliation runs; purged, it never opens", async () => {
    const db = cloud();
    const o = kept();
    const first = await openHost(o.ctx, env(db), ORD);
    const up = await first.api.upload({ bytes: await pdfOf(EN), filename: "bergtex.pdf", mime: "application/pdf" });
    expect(up.kind).toBe("invoice");
    await closeTenant(d1Sql(d1(db)), ORD, NOW);
    expect(db.prepare("SELECT closed_at FROM tenants WHERE id = ?").get(ORD)).toEqual({ closed_at: expect.any(String) });
    // A new isolate on the same storage: nothing in memory, the engine opens from what was kept.
    const again = await openHost(o.ctx, env(db), ORD);
    expect((await again.api.invoices()).map((i) => i.id)).toEqual([up.invoice!.id]);
    expect(again.reconcilable!()).toBe(0);
    expect(await again.reconcile!()).toEqual({ adopted: 0 });
    // The purge marks it last: from then on nothing opens it.
    db.prepare("UPDATE tenants SET name = '[purged]' WHERE id = ?").run(ORD);
    await expect(openHost(o.ctx, env(db), ORD)).rejects.toThrow(/was erased: its engine does not open again/);
  });
});

describe("a visitor's test company: openHost itself refuses one that is gone", () => {
  for (const [what, change] of [
    ["swept", "UPDATE tenants SET name = '[swept]', closed_at = '2026-12-22T08:30:00.000Z' WHERE id = ?"],
    ["wiped", "UPDATE try_companies SET wiped_at = '2026-12-22T08:30:00.000Z' WHERE tenant_id = ?"],
    ["past its time (Delete now)", "UPDATE try_companies SET expires_at = '2026-12-22T08:30:00.000Z' WHERE tenant_id = ?"],
  ] as const) {
    it(`${what}: refused before anything of the company is loaded`, async () => {
      const db = cloud();
      const o = kept();
      expect((await (await openHost(o.ctx, env(db), TRY)).api.status())).toBeTruthy();
      db.prepare(change).run(TRY);
      await expect(openHost(o.ctx, env(db), TRY)).rejects.toThrow(/does not open again/);
    });
  }
});

describe("openableCompany", () => {
  async function sqlWith(rows: { name?: string; closed_at?: string | null; trial?: { expires_at: string; wiped_at?: string | null } | null } = {}): Promise<Sql & { close(): void }> {
    const sql = sqliteSql(":memory:");
    await ensureSchema(sql);
    for (const t of [ORD, TRY]) await sql.run("INSERT INTO tenants (id, slug, name, language, created_at, closed_at) VALUES (?, ?, ?, 'en', '2026-12-01', ?)", [t, t, rows.name ?? "Open Co", rows.closed_at ?? null]);
    if (rows.trial) await sql.run("INSERT INTO try_companies (tenant_id, created_at, expires_at, pool, addr, visitor_sha256, wiped_at) VALUES (?, '2026-12-22T08:00:00.000Z', ?, 'public', 'a', ?, ?)", [TRY, rows.trial.expires_at, "0".repeat(64), rows.trial.wiped_at ?? null]);
    return sql;
  }
  it("closed only: opens; purged or swept: refused; a read that fails: refused", async () => {
    const closed = await sqlWith({ closed_at: "2026-12-21T00:00:00.000Z" });
    expect(await openableCompany(closed, ORD, NOW)).toEqual({ name: "Open Co", language: "en", country: null });
    for (const name of ["[purged]", "[swept]"]) await expect(openableCompany(await sqlWith({ name }), ORD, NOW)).rejects.toBeInstanceOf(EngineClosed);
    await expect(openableCompany(closed, "t_nobodyhere", NOW)).rejects.toThrow("no such company");
    const broken = { ...closed, first: async () => { throw new Error("D1_ERROR: no answer"); } } as unknown as Sql;
    await expect(openableCompany(broken, ORD, NOW)).rejects.toThrow("D1_ERROR");
  });
  it("a trial: open while its row is live; wiped or past its time, refused; its row unreadable, refused", async () => {
    expect(await openableCompany(await sqlWith({ trial: { expires_at: "2026-12-23T00:00:00.000Z" } }), TRY, NOW)).toMatchObject({ name: "Open Co" });
    await expect(openableCompany(await sqlWith({ trial: { expires_at: "2026-12-23T00:00:00.000Z", wiped_at: "2026-12-22T08:00:00.000Z" } }), TRY, NOW)).rejects.toBeInstanceOf(EngineClosed);
    await expect(openableCompany(await sqlWith({ trial: { expires_at: "2026-12-22T08:59:59.000Z" } }), TRY, NOW)).rejects.toBeInstanceOf(EngineClosed);
    const live = await sqlWith({ trial: { expires_at: "2026-12-23T00:00:00.000Z" } });
    const broken = { ...live, first: async (q: string, p?: unknown[]) => { if (/FROM try_companies/.test(q)) throw new Error("D1_ERROR: no answer"); return live.first(q, p as never); } } as Sql;
    await expect(openableCompany(broken, TRY, NOW)).rejects.toThrow("D1_ERROR");
  });
});


describe("the purge and an engine opened while it runs (re-review, 22 Dec 2026)", () => {
  it("wipes the engine before it deletes, and once more after the [purged] mark: an engine opened in between is wiped too", async () => {
    const sql = sqliteSql(":memory:");
    await ensureSchema(sql);
    await sql.run("INSERT INTO tenants (id, slug, name, language, created_at, closed_at, purge_after) VALUES (?, ?, 'Gone Co', 'en', '2026-01-01', '2026-02-01', '2026-03-01')", [ORD, ORD]);
    const seen: string[] = [];
    const engine = () => ({ wipe: async () => { seen.push((await sql.first<{ name: string }>("SELECT name FROM tenants WHERE id = ?", [ORD]))!.name); } });
    expect(await purgeExpired(sql, sqlBlobs(sql), NOW, engine)).toEqual([ORD]);
    expect(seen).toEqual(["Gone Co", "[purged]"]);
    // A second wipe that fails is logged; the company stays purged (the mark is written) and is not purged again.
    await sql.run("INSERT INTO tenants (id, slug, name, language, created_at, closed_at, purge_after) VALUES ('t_gonetoo0002', 't_gonetoo0002', 'Gone Too', 'en', '2026-01-01', '2026-02-01', '2026-03-01')");
    let n = 0;
    expect(await purgeExpired(sql, sqlBlobs(sql), NOW, () => ({ wipe: async () => { if (++n === 2) throw new Error("object away"); } }))).toEqual(["t_gonetoo0002"]);
    expect(await sql.first("SELECT name FROM tenants WHERE id = 't_gonetoo0002'")).toEqual({ name: "[purged]" });
  });
});
