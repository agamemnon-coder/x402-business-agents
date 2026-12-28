// Money-path review, 22 Dec 2026, must fix 2: the duplicate windows are measured from the invoice's date, and the date
// came from the model alone. A model that reads a wrong date put a same-total copy outside the 45 days, and one that
// wrote no date at all ("2 November 2026") made every comparison false. The date a model gives must be a real calendar
// date (readingCheck); the windows are measured from the parser's own date too; an invoice whose date nobody can read
// is never outside a window. It can only hold more. Every way in runs the same code: an upload, and a written invoice
// (the public demo's form and the trial's test copy, engine.compose).
import { describe, expect, it } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import type { Asker } from "../src/ap/read.js";
import { parseApFallback, readingCheck } from "../src/ap/reading.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const COPY = EN.replaceAll("BTX-2026-21", "BTX-2026-94");
const undated = (text: string) => text.split("\n").filter((l) => !/date:/i.test(l)).join("\n");

/** The engine with a model stand-in that reads every field right, except the issue date of the invoices named. */
function engine(dates: Record<string, string>) {
  const db = openDb(":memory:");
  const docs = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
  const store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } };
  const bank = standInBank(store);
  const reader = { ask: async (a: { task: string }, fallback: () => unknown) => {
    const own = fallback();
    if (!/^ap\.(re)?read:/.test(a.task)) return { value: own, source: "fallback", model: null, note: "no key" };
    const v = own as { invoice_no: string };
    return { value: { ...v, ...(v.invoice_no in dates ? { issue_date: dates[v.invoice_no] } : {}) }, source: "claude", model: "stand-in" };
  } } as unknown as Asker;
  const host = new EngineHost({
    db, reader, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)),
    rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Dates Co", lang: "en" }, vault: null, feed: null,
  });
  const upload = async (text: string) => (await host.upload({ bytes: await pdfOf(text), filename: "a.pdf" })).invoice!;
  const compose = async (invoice_no: string) => {
    const s = host.suppliers()[0]!;
    const r = await host.compose({ supplier_key: s.key, invoice_no, amount: "1850.00", issue_date: day(0), due_date: day(14), iban: s.iban });
    if ("refused" in r) throw new Error(JSON.stringify(r));
    return r.invoice!;
  };
  return { db, host, upload, compose };
}
const twins = (db: DB, id: string) => (JSON.parse((db.prepare("SELECT findings_json FROM ap_invoices WHERE id = ?").get(id) as { findings_json: string }).findings_json) as { code: string; twin_of?: string }[]).filter((f) => f.code === "possible_duplicate").map((f) => f.twin_of);

describe("a wrong date from the model never lets a same-total copy through", () => {
  const WRONG = { "a wrong date": "2026-03-02", "a date years off": "2031-11-02", "a malformed date": "2 November 2026", "a day that does not exist": "2026-02-30", "no date": "" };
  it.each(Object.entries(WRONG))("an upload: the model gives the copy %s, and it is held", async (_what, date) => {
    const e = engine({ "BTX-2026-94": date });
    await e.host.seed();
    const first = await e.upload(EN);
    expect(first.status).toBe("ready");
    const copy = await e.upload(COPY);
    expect(twins(e.db, copy.id)).toEqual([first.id]);
    expect(copy).toMatchObject({ status: "needs_review", payable: false });
  });

  it.each(Object.entries(WRONG))("a written invoice (the public demo, a test copy): the model gives it %s, and it is held", async (_what, date) => {
    const e = engine({ "T-INV-2": date });
    await e.host.seed();
    const first = await e.compose("T-INV-1");
    expect(first.status).toBe("ready");
    const copy = await e.compose("T-INV-2");
    expect(twins(e.db, copy.id)).toEqual([first.id]);
    expect(copy).toMatchObject({ status: "needs_review", payable: false });
  });

  it.each(Object.entries(WRONG))("the first invoice is the one read with %s: its later copy is held all the same", async (_what, date) => {
    const e = engine({ "BTX-2026-21": date });
    await e.host.seed();
    const first = await e.upload(EN);
    // Read as dated more than half a year ago, it waits for a person itself (24 Dec 2026, src/ap/fraudChecks.ts old_invoice).
    const old = date === "2026-03-02";
    expect(first.findings.map((f) => f.code).includes("old_invoice")).toBe(old);
    // A day that is none is a reading of the model that code refuses: held for a person as well.
    const none = date !== "" && (Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date);
    expect(first.findings.map((f) => f.code).includes("ai_reading_refused")).toBe(none);
    expect(first.status).toBe(old || none ? "needs_review" : "ready");
    const copy = await e.upload(COPY);
    expect(twins(e.db, copy.id)).toEqual([first.id]);
  });

  it("an invoice whose date nobody can read is never outside the window, on either side", async () => {
    for (const [a, b] of [[EN, undated(COPY)], [undated(EN), COPY]] as const) {
      const e = engine({});
      await e.host.seed();
      const first = await e.upload(a);
      // The one with a date is dated long before: no window reaches it.
      e.db.prepare("UPDATE ap_invoices SET received_at = '2026-01-05T09:00:00.000Z' WHERE id = ?").run(first.id);
      const copy = await e.upload(b);
      expect(twins(e.db, copy.id)).toEqual([first.id]);
    }
  });

  it("where the parser read no date, a date the model gives opens no way out: any day still counts, on either side", async () => {
    for (const [a, b, wrong] of [[EN, undated(COPY), "BTX-2026-94"], [undated(EN), COPY, "BTX-2026-21"]] as const) {
      const e = engine({ [wrong]: "2026-06-01" });
      await e.host.seed();
      const first = await e.upload(a);
      e.db.prepare("UPDATE ap_invoices SET received_at = '2026-01-05T09:00:00.000Z' WHERE id = ?").run(first.id);
      const copy = await e.upload(b);
      expect(twins(e.db, copy.id)).toEqual([first.id]);
    }
  });

  it("where only the model read a date, the day it came in counts too", async () => {
    const e = engine({ "BTX-2026-21": "2026-03-02", "BTX-2026-94": "2031-03-02" });
    await e.host.seed();
    const first = await e.upload(undated(EN));
    const copy = await e.upload(undated(COPY));
    expect(twins(e.db, copy.id)).toEqual([first.id]);
  });

  it("an invoice a model read before the parser's date was kept is measured from the day it came in too; one code read is not", async () => {
    for (const [readBy, held] of [["claude:stand-in", true], ["parser", false]] as const) {
      const e = engine({ "BTX-2026-21": "2026-03-02" });
      await e.host.seed();
      const first = await e.upload(EN);
      e.db.prepare("UPDATE ap_invoices SET own_issue_date = NULL, read_by = ?, received_at = '2026-11-05T09:00:00.000Z' WHERE id = ?").run(readBy, first.id);
      const copy = await e.upload(COPY);
      expect(twins(e.db, copy.id)).toEqual(held ? [first.id] : []);
    }
  });

  it("two invoices whose dates are read right and lie past the window are still no copies", async () => {
    const e = engine({});
    await e.host.seed();
    await e.upload(EN.replace("2 November 2026", "2 August 2026").replace("16 November 2026", "16 August 2026"));
    const later = await e.upload(COPY);
    expect(twins(e.db, later.id)).toEqual([]);
    expect(later.status).toBe("ready");
  });

  it("readingCheck refuses a date that is no calendar date, and takes a real one or none", () => {
    const own = parseApFallback(EN);
    for (const k of ["issue_date", "due_date"] as const) {
      for (const bad of ["2 November 2026", "2026-02-30", "02-11-2026", "2026-11-2", "2026-11-02T00:00:00Z", "unknown", "2026-13-01"]) expect(readingCheck({ ...own, [k]: bad }, EN), `${k} ${bad}`).toMatch(/calendar date/);
      for (const fine of k === "due_date" ? ["2026-11-05"] : ["", "2026-11-05"]) expect(readingCheck({ ...own, [k]: fine }, EN)).toBeNull();
    }
    // The due date stands in this document (28 Dec 2026): a reading that drops it, or puts it in a year that is nowhere there, is not of this document.
    for (const gone of ["", "2031-11-05"]) expect(readingCheck({ ...own, due_date: gone }, EN), gone).toMatch(/due date/);
  });
});
