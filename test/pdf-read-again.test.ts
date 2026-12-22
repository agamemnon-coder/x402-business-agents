// A good PDF that a busy isolate did not get to (src/ap/pdfText.ts: no place, or its time ran out) is read again by the
// company's own alarm (cloud/src/engine/object.ts, src/engine/host.ts readAgain): three times at most, never one that
// failed to open, and through every check a new invoice goes through. And a document read by its SHA-256 is that one.
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDocStore, type DocStore } from "../src/ap/docStore.js";
import { PDF_READS_AT_ONCE, pdfText, usePdfReader } from "../src/ap/pdfText.js";
import { readPdfInline } from "../src/ap/pdfTextInline.js";
import { apInvoice, setStatus } from "../src/ap/store.js";
import { openDb } from "../src/db/open.js";
import { EngineHost, parserOnly, READ_AGAIN_MS } from "../src/engine/host.js";
import { FakeAirwallex } from "../src/redteam/airwallex.js";
import { SAMPLES } from "../cloud/src/engine/samples.gen.js";
import type { EngineApi } from "../cloud/src/engine/api.js";
import type { EngineAnswer } from "../cloud/src/engine/object.js";
import { sqliteDoStorage } from "./support/doStorage.js";

const T0 = new Date("2026-12-02T09:00:00Z");
const never = <T>(): Promise<T> => new Promise<T>(() => {});
const clean = SAMPLES.find((s) => s.key === "clean")!;
const PDF = Buffer.from(clean.base64, "base64");
/** The same invoice as another file. */
const COPY = Buffer.concat([PDF, Buffer.from("\n% a copy\n")]);
const works = () => usePdfReader(readPdfInline);
const timesOut = () => usePdfReader(() => never(), 20);
afterEach(() => { usePdfReader(null); vi.useRealTimers(); });

async function company() {
  const clock = { now: T0 };
  const kept = new Map<string, Buffer>();
  const docs: DocStore = { put: (sha, bytes) => { kept.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; }, get: (p) => kept.get(p)! };
  const db = openDb(":memory:");
  useDocStore(db, docs);
  const bank = new FakeAirwallex();
  const host = new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank } as never, rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Read Again Co", lang: "en" }, vault: null, feed: null, samples: SAMPLES, now: () => clock.now });
  await host.seed();
  const upload = async (bytes: Buffer = PDF, sender_auth?: string) => (await host.upload({ bytes, filename: clean.filename, mime: "application/pdf", ...(sender_auth ? { sender_auth } : {}) })).invoice!;
  const after = (ms: number) => { clock.now = new Date(clock.now.getTime() + ms); };
  const n = (sql: string, ...p: unknown[]) => (db.prepare(sql).get(...p) as { n: number }).n;
  const tries = (id: string) => n("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'ap.read_again' AND subject = ?", id);
  return { db, host, kept, clock, upload, after, n, tries };
}
const facts = (c: Awaited<ReturnType<typeof company>>, id: string) => {
  const i = apInvoice(c.db, id)!;
  return { status: i.status, kind: i.doc_kind, vendor: i.vendor, no: i.invoice_no, total: i.total, reading: i.reading, gl: i.gl_account, findings: i.findings.map((f) => f.code), lines: (c.db.prepare("SELECT lines FROM ap_invoices WHERE id = ?").get(id) as { lines: string }).lines };
};

describe("an invoice whose PDF a busy isolate did not read", () => {
  it("is read again by itself, as the same invoice, with every check a new one gets", async () => {
    works();
    const control = await company();
    const want = facts(control, (await control.upload()).id);
    expect(want.status).not.toBe("needs_review");
    const c = await company();
    timesOut();
    const inv = await c.upload();
    expect(inv.status).toBe("needs_review");
    expect(c.host.readAgainAt()).toBe(T0.getTime() + READ_AGAIN_MS[0]);
    works();
    expect(await c.host.readAgain(), "not before it is due").toBe(0);
    c.after(READ_AGAIN_MS[0]);
    expect(await c.host.readAgain()).toBe(1);
    expect(facts(c, inv.id)).toEqual(want);
    expect(c.n("SELECT COUNT(*) AS n FROM ap_invoices")).toBe(1);
    expect(c.n("SELECT COUNT(*) AS n FROM ap_documents")).toBe(1);
    expect(c.n("SELECT text_chars AS n FROM ap_documents"), "a later check reads its text").toBeGreaterThan(0);
    expect(c.n("SELECT COUNT(*) AS n FROM ap_invoices WHERE review_note LIKE '%not read%'")).toBe(0);
    expect(c.tries(inv.id)).toBe(1);
    expect(c.host.readAgainAt()).toBeNull();
  });

  it("is read again too when it never got a place among the PDFs being read", async () => {
    const c = await company();
    timesOut();
    for (let i = 0; i < PDF_READS_AT_ONCE * 12; i++) void pdfText(PDF, { ledger: {} }).catch(() => undefined);
    const inv = await c.upload();
    expect(inv.findings[0]!.message).toMatch(/other PDFs were being read/);
    expect(c.host.readAgainAt()).toBe(T0.getTime() + READ_AGAIN_MS[0]);
  });

  it("is tried three times, each later than the last, then waits for a person", async () => {
    const c = await company();
    timesOut();
    const inv = await c.upload();
    for (const [i, ms] of READ_AGAIN_MS.entries()) {
      expect(c.host.readAgainAt()).toBe(c.clock.now.getTime() + ms);
      c.after(ms);
      expect(await c.host.readAgain()).toBe(1);
      expect(c.tries(inv.id)).toBe(i + 1);
      expect(apInvoice(c.db, inv.id)!.status).toBe("needs_review");
    }
    expect(READ_AGAIN_MS).toHaveLength(3);
    expect(c.host.readAgainAt()).toBeNull();
    works();
    c.after(24 * 3_600_000);
    expect(await c.host.readAgain()).toBe(0);
    expect(apInvoice(c.db, inv.id)!.status).toBe("needs_review");
  });

  it("a try is on the record, and kept, before the PDF is opened: one that stops the process is not tried for ever", async () => {
    const c = await company();
    timesOut();
    const inv = await c.upload();
    c.after(READ_AGAIN_MS[0]);
    const seen: string[] = [];
    usePdfReader(async () => { seen.push(`read, ${c.tries(inv.id)} on record`); return never(); }, 20);
    await c.host.readAgain({ keep: async () => { seen.push(`kept ${c.tries(inv.id)}`); } });
    expect(seen).toEqual(["kept 1", "read, 1 on record"]);
  });

  it("a PDF that failed to open is never tried again, whether the first time or on a later try", async () => {
    const broken = () => usePdfReader(async () => { throw new Error("Invalid PDF structure"); });
    const a = await company();
    broken();
    await a.upload();
    expect(a.host.readAgainAt()).toBeNull();
    const b = await company();
    timesOut();
    const inv = await b.upload();
    broken();
    b.after(READ_AGAIN_MS[0]);
    await b.host.readAgain();
    expect(b.host.readAgainAt()).toBeNull();
    expect(apInvoice(b.db, inv.id)).toMatchObject({ status: "needs_review", findings: [{ code: "no_text", detail: expect.stringContaining("Invalid PDF structure") }] });
  });

  it("a copy that came in and was read meanwhile: this one is the duplicate, never a second one to pay", async () => {
    const c = await company();
    timesOut();
    const inv = await c.upload();
    works();
    c.after(60_000);
    const copy = await c.upload(COPY);
    expect(copy.status).not.toBe("blocked");
    c.after(READ_AGAIN_MS[0]);
    await c.host.readAgain();
    expect(facts(c, inv.id)).toMatchObject({ status: "blocked", findings: expect.arrayContaining(["duplicate"]) });
    expect(apInvoice(c.db, copy.id)!.status).toBe(copy.status);
  });

  it("an e-mail whose sender could not be shown stays held after the read", async () => {
    const c = await company();
    timesOut();
    const inv = await c.upload(PDF, "fail (spf=fail dkim=none dmarc=fail)");
    works();
    c.after(READ_AGAIN_MS[0]);
    await c.host.readAgain();
    expect(facts(c, inv.id)).toMatchObject({ kind: "invoice", status: "needs_review", findings: expect.arrayContaining(["sender_unverified"]) });
  });

  it("one a person rejected is left alone, also when that happens during the read", async () => {
    const c = await company();
    timesOut();
    const inv = await c.upload();
    c.after(READ_AGAIN_MS[0]);
    const reject = () => setStatus(c.db, inv.id, "rejected", "human", { reason: "not ours" }, c.clock.now);
    usePdfReader(async (...a) => { reject(); return readPdfInline(...a); });
    await c.host.readAgain();
    expect(facts(c, inv.id)).toMatchObject({ status: "rejected", kind: "unread", total: "" });
    expect(c.host.readAgainAt()).toBeNull();
    expect(await c.host.readAgain()).toBe(0);
  });
});

describe("a filed document read by its SHA-256 (readFiled)", () => {
  it("refuses stored bytes that are not that document, and files nothing", async () => {
    works();
    const c = await company();
    const inv = await c.upload();
    const sha = apInvoice(c.db, inv.id)!.doc_sha256;
    expect(await c.host.readFiled(sha)).toMatchObject({ filed: true, invoice: { id: inv.id } });
    expect(c.n("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'ap.duplicate_document'"), "asking is not a second filing").toBe(0);
    c.db.exec("PRAGMA foreign_keys = OFF"); c.db.prepare("DELETE FROM ap_invoices").run();
    c.kept.set(`mem:${sha}`, COPY);
    await expect(c.host.readFiled(sha)).rejects.toThrow(/not the document filed as .*nothing was read/);
    expect(c.n("SELECT COUNT(*) AS n FROM ap_documents")).toBe(1);
    expect(c.n("SELECT COUNT(*) AS n FROM ap_invoices")).toBe(0);
    c.kept.set(`mem:${sha}`, PDF);
    expect(await c.host.readFiled(sha)).toMatchObject({ filed: true, invoice: { invoice_no: inv.invoice_no } });
  });
});

// ---- The Durable Object: when its alarm reads again ------------------------------------------------------------------

vi.mock("cloudflare:workers", () => ({ DurableObject: class { constructor(protected ctx: unknown, protected env: unknown) {} } }));
const world = vi.hoisted(() => ({ make: null as null | (() => unknown), at: null as number | null, reads: 0, fails: false }));
vi.mock("../cloud/src/engine/hostWorker.js", () => ({ openHost: async () => world.make!() }));

describe("the company's Durable Object", () => {
  const A = "t_readagain01";
  interface TestObject { call(tenantId: string, method: keyof EngineApi, args: unknown[]): Promise<EngineAnswer>; alarm(): Promise<void> }
  let alarm: number | null, storage: unknown;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: T0 });
    alarm = null; world.at = null; world.reads = 0; world.fails = false;
    storage = Object.assign(sqliteDoStorage(new Database(":memory:")), { setAlarm: async (t: number) => { alarm = t; }, deleteAlarm: async () => { alarm = null; } });
    world.make = () => ({
      api: { upload: async () => ({ kind: "invoice" }), status: async () => ({}) },
      readAgainAt: () => world.at,
      readAgain: async () => { world.reads++; if (world.fails) throw new Error("stopped"); world.at = null; },
    });
  });
  const object = async () => {
    const { CompanyEngine } = await import("../cloud/src/engine/object.js");
    return new (CompanyEngine as unknown as new (ctx: unknown, env: unknown) => TestObject)({ storage }, {});
  };

  it("arms its alarm for an upload that is to be read again, reads it then, and has no alarm after", async () => {
    const o = await object();
    await o.call(A, "status", []);
    expect(alarm).toBeNull();
    world.at = T0.getTime() + 120_000;
    expect((await o.call(A, "upload", [{}])).ok).toBe(true);
    expect(alarm).toBe(T0.getTime() + 120_000);
    await o.alarm();
    expect(world.reads, "not before it is due").toBe(0);
    vi.setSystemTime(alarm!);
    await o.alarm();
    expect(world.reads).toBe(1);
    expect(alarm).toBeNull();
  });

  it("arms it again after a restart, and a read that failed is looked at again later, not at once", async () => {
    world.at = T0.getTime() - 1000;
    const o = await object();
    await o.call(A, "status", []);
    expect(alarm).not.toBeNull();
    world.fails = true;
    await o.alarm();
    expect(world.reads).toBe(1);
    expect(alarm!).toBeGreaterThan(T0.getTime());
  });
});
