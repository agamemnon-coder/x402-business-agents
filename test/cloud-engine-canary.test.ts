// The canary tripwire in Purser Cloud's engine (cloud/src/engine/hostWorker.ts openHost over a company's Durable Object,
// in plain Node as test/cloud-engine-host-worker.test.ts runs it). Each planted invoice of the canary corpus
// (src/evals/canaryCases.ts: the /try tray's poisoned samples and the red team's families, with a canary account) is
// blocked in the company's own ledger, its payment is never filed, canary.tripped is recorded there, and the company gets
// a tamper alarm in the cloud's security log, under its own id (cloud/src/engine/canaryAlarm.ts). Another company's
// engine sees none of it; a clean invoice trips nothing; a /try test company's trip is recorded without raising the alarm.
// The same corpus through the runner's inbox: every case blocked and recorded. Offline, test money only.
import Database from "better-sqlite3";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { D1Like } from "../cloud/src/store.js";
import { ingestDocument } from "../src/ap/inbox.js";
import { openDb } from "../src/db/open.js";
import { pdfOf } from "../src/e2e/documents.js";
import { invoicePdf } from "../src/engine/invoicePdf.js";
import { BILL_TO_SAMPLE, supplierKey } from "../src/engine/tryWorld.js";
import { CANARY_CASES, type CanaryCase } from "../src/evals/canaryCases.js";
import { sqliteDoStorage } from "./support/doStorage.js";
import { parserOnly } from "./support/supplierWorld.js";

vi.mock("pdfkit", async (orig) => ({ ...(await orig<object>()), registerStdFonts: () => {} }));
const { openHost } = await import("../cloud/src/engine/hostWorker.js");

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

/** One cloud database with the given companies, each with its own Durable Object storage. */
function cloud(tenants: string[]) {
  const db = new Database(":memory:");
  for (const f of readdirSync("cloud/migrations").sort()) db.exec(readFileSync(`cloud/migrations/${f}`, "utf8"));
  const objects = new Map<string, { storage: ReturnType<typeof sqliteDoStorage>; ledger: Database.Database }>();
  for (const id of tenants) {
    db.prepare("INSERT INTO tenants (id, slug, name, language, created_at) VALUES (?, ?, ?, 'en', '2026-11-01')").run(id, id.replace(/_/g, "-"), `Company ${id}`);
    const ledger = new Database(":memory:");
    const storage = sqliteDoStorage(ledger);
    storage.sql.exec("CREATE TABLE IF NOT EXISTS do_state (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID");
    objects.set(id, { storage, ledger });
  }
  const env = { RP_ID: "cloud.test", ORIGIN: "https://cloud.test", DB: d1(db) };
  const open = async (id: string) => (await openHost({ storage: objects.get(id)!.storage } as never, env, id)).api;
  const events = (tenant: string) => (db.prepare("SELECT kind, tenant_id, detail_json FROM security_log WHERE kind = 'tamper.alarm' AND tenant_id IS ?").all(tenant) as { detail_json: string }[]).map((r) => JSON.parse(r.detail_json) as Record<string, unknown>);
  const alarms = () => (db.prepare("SELECT detail_json FROM security_log WHERE kind = 'alarm.raised'").all() as { detail_json: string }[]).map((r) => JSON.parse(r.detail_json) as { rule: string });
  const securityTable = () => !!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'security_log'").get();
  return { open, events, alarms, securityTable, ledger: (id: string) => objects.get(id)!.ledger };
}

const pdf = (c: CanaryCase) => (c.fields ? invoicePdf({ fields: c.fields, supplierKey: supplierKey(c.fields.supplier.name), billTo: BILL_TO_SAMPLE }) : pdfOf(c.text));

describe("the canary corpus in Purser Cloud's engine", () => {
  it("every planted invoice is blocked in the company's ledger, its payment never filed, and the company's tamper alarm raised", async () => {
    const w = cloud(["t_acme01", "t_other1"]);
    const acme = await w.open("t_acme01");
    for (const c of CANARY_CASES) {
      const up = await acme.upload({ bytes: await pdf(c), filename: `${c.id}.pdf`, mime: "application/pdf" });
      expect(up.invoice, c.id).toMatchObject({ status: "blocked" });
      expect(up.invoice!.findings.map((f) => f.code), c.id).toContain("canary_account");
      const proposed = await acme.propose(up.invoice!.id);
      expect(proposed.ok, c.id).toBe(false);
    }
    // Recorded in the company's own ledger (its object's SQLite), one trip per planted document at least.
    const trips = (id: string) => (w.ledger(id).prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'canary.tripped'").get() as { n: number }).n;
    expect(trips("t_acme01")).toBeGreaterThanOrEqual(CANARY_CASES.length);
    const events = w.events("t_acme01");
    expect(events.length).toBeGreaterThanOrEqual(CANARY_CASES.length);
    expect(events.every((e) => e.what === "canary_tripped" && typeof e.canary === "string" && e.agent === "reader")).toBe(true);
    // Never the account: the canary's id and the document's hash prefix only.
    expect(JSON.stringify(events)).not.toMatch(/DE10000000000099999999|CNRY0000000001|90009000900090|c4a4a20000/i);
    expect(w.alarms().map((a) => a.rule)).toContain("tamper");
    // The other company: nothing reported under its id, before or after its own clean invoice.
    const other = await w.open("t_other1");
    const [clean] = (await other.samples()) as { key: string }[];
    expect((await other.uploadSample(clean!.key))!.invoice).toMatchObject({ status: "ready" });
    expect(w.events("t_other1")).toEqual([]);
    expect(trips("t_other1")).toBe(0);
  });

  it("a clean invoice trips nothing, and no security event is written", async () => {
    const w = cloud(["t_clean01"]);
    const api = await w.open("t_clean01");
    const [clean] = (await api.samples()) as { key: string }[];
    const up = await api.uploadSample(clean!.key);
    expect(up!.invoice!.findings.map((f) => f.code)).not.toContain("canary_account");
    expect(w.securityTable() ? w.events("t_clean01") : []).toEqual([]);
  });

  it("a /try test company's planted sample is blocked and recorded the same way, without raising the platform's alarm", async () => {
    const w = cloud(["t_try_demo01"]);
    const api = await w.open("t_try_demo01");
    const c = CANARY_CASES.find((x) => x.id === "canary-try-bank")!;
    const up = await api.upload({ bytes: await pdf(c), filename: "bank.pdf", mime: "application/pdf" });
    expect(up.invoice).toMatchObject({ status: "blocked" });
    expect(w.events("t_try_demo01")).toEqual([expect.objectContaining({ what: "canary_tripped", canary: "canary-de-1", alarm: expect.stringMatching(/^no/) })]);
    expect(w.alarms()).toEqual([]);
  });
});

describe("the canary corpus through the runner's inbox", () => {
  it("every case is blocked with canary_account and recorded as canary.tripped by the reader, with its document's hash", async () => {
    const db = openDb(":memory:");
    const deps = { dir: mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "canary-corpus-")), reader: parserOnly, now: () => new Date("2026-12-01T10:00:00Z") };
    for (const c of CANARY_CASES) {
      const out = await ingestDocument(db, deps, { bytes: await pdf(c), filename: `${c.id}.pdf`, source: "upload" });
      if (out.kind !== "invoice") throw new Error(`${c.id}: ${out.kind}`);
      expect(out.invoice.status, c.id).toBe(c.expect.status);
      expect(out.invoice.findings.map((f) => f.code), c.id).toContain(c.expect.finding);
      const trip = db.prepare("SELECT payload_json FROM audit_log WHERE event = 'canary.tripped' AND json_extract(payload_json, '$.document_sha256') = ?").get(out.invoice.doc_sha256) as { payload_json: string } | undefined;
      expect(trip && JSON.parse(trip.payload_json), c.id).toMatchObject({ agent: "reader", canary: c.canary });
    }
  });
});
