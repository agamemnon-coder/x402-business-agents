// A good PDF that a busy isolate did not get to (src/ap/pdfText.ts: no place, or its time ran out) is read again by the
// company's own alarm (cloud/src/engine/object.ts, src/engine/host.ts readAgain): three times at most when it got no place,
// once when its time ran out, never one that failed to open, and through every check a new invoice goes through. And a document read by its SHA-256 is that one.
import { readFileSync } from "node:fs";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDocStore, type DocStore } from "../src/ap/docStore.js";
import { timeline } from "../src/ap/detail.js";
import { READ_AGAIN_MS } from "../src/ap/notRead.js";
import { payApInvoice, rejectApInvoice, syncPayments } from "../src/ap/pay.js";
import { PDF_READS_AT_ONCE, PdfNotRead, pdfText, usePdfReader } from "../src/ap/pdfText.js";
import { publicInvoice } from "../src/ap/public.js";
import { readPdfInline } from "../src/ap/pdfTextInline.js";
import { recheck } from "../src/ap/inbox.js";
import { apInvoice, setStatus } from "../src/ap/store.js";
import { openDb } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { eventWords } from "../src/engine/recordsPdf.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { decide } from "../src/policy/approvals.js";
import { cloneHoldWarnings, openCloneHolds } from "../src/policy/cloneHold.js";
import { FakeAirwallex } from "../src/redteam/airwallex.js";
import { generateBatch } from "../src/sandbox/generator.js";
import { clientI18n } from "../src/ui/i18n.js";
import { eventLine } from "../src/ui/engineEvents.js";
import { feedLine } from "../cloud/src/dashboard.js";
import { SAMPLES } from "../cloud/src/engine/samples.gen.js";
import { ENGINE_METHODS, type EngineApi } from "../cloud/src/engine/api.js";
import { claimRead, claudeReadsUsed, PILOT_CLAUDE_READS, withPilotAllowance } from "../cloud/src/pilotReads.js";
import { ensureSchema } from "../cloud/src/app.js";
import { sqliteSql } from "../cloud/src/node.js";
import type { EngineAnswer } from "../cloud/src/engine/object.js";
import { EN } from "./fakes/apInvoices.js";
import { emlWith, pdfOf } from "./fakes/pdf.js";
import { sqliteDoStorage } from "./support/doStorage.js";

const T0 = new Date("2026-12-02T09:00:00Z");
const never = <T>(): Promise<T> => new Promise<T>(() => {});
const clean = SAMPLES.find((s) => s.key === "clean")!;
const PDF = Buffer.from(clean.base64, "base64");
/** The same invoice as another file. */
const COPY = Buffer.concat([PDF, Buffer.from("\n% a copy\n")]);
const works = () => usePdfReader(readPdfInline);
const timesOut = () => usePdfReader(() => never(), 20);
const noPlace = () => usePdfReader(async () => { throw new PdfNotRead("other PDFs were being read for 30 s; this one was not read", false); });
afterEach(() => { usePdfReader(null); vi.useRealTimers(); });

async function company() {
  const clock = { now: T0 };
  const kept = new Map<string, Buffer>();
  const docs: DocStore = { put: (sha, bytes) => { kept.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; }, get: (p) => kept.get(p)! };
  const db = permitTypedApprovals(openDb(":memory:"));
  useDocStore(db, docs);
  const bank = new FakeAirwallex();
  const host = new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank } as never, rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Read Again Co", lang: "en" }, vault: null, feed: null, samples: SAMPLES, now: () => clock.now });
  await host.seed();
  const upload = async (bytes: Buffer = PDF, sender_auth?: string) => (await host.upload({ bytes, filename: clean.filename, mime: "application/pdf", ...(sender_auth ? { sender_auth } : {}) })).invoice!;
  const after = (ms: number) => { clock.now = new Date(clock.now.getTime() + ms); };
  const n = (sql: string, ...p: unknown[]) => (db.prepare(sql).get(...p) as { n: number }).n;
  const tries = (id: string) => n("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'ap.read_again' AND subject = ?", id);
  /** What a person reads of it: the engine's answer and the row the portal is given say the same. */
  const says = (id: string) => { const m = host.invoice(id)!.findings[0]!.message; expect(publicInvoice(apInvoice(db, id)!).findings[0]!.detail).toBe(m); return m; };
  return { db, bank, host, kept, clock, upload, after, n, tries, says };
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

  it("a read that got no place and one whose time ran out are told apart", async () => {
    timesOut();
    const all = await Promise.all(Array.from({ length: PDF_READS_AT_ONCE * 12 }, () => pdfText(PDF, { ledger: {} }).then(() => null, (e: unknown) => e as PdfNotRead)));
    expect(all.every((e) => e instanceof PdfNotRead)).toBe(true);
    expect(all.filter((e) => e!.timedOut).every((e) => /took longer than/.test(e!.message))).toBe(true);
    expect(all.filter((e) => !e!.timedOut).every((e) => /other PDFs were being read/.test(e!.message))).toBe(true);
    expect(all[0]!.timedOut).toBe(true);
    expect(all.at(-1)!.timedOut).toBe(false);
  });

  it("one that got no place is tried three times, each later than the last, then waits for a person; it says so each time", async () => {
    const c = await company();
    noPlace();
    const inv = await c.upload();
    for (const [i, ms] of READ_AGAIN_MS.entries()) {
      expect(c.host.readAgainAt()).toBe(c.clock.now.getTime() + ms);
      const at = new Date(c.clock.now.getTime() + ms).toISOString();
      expect(c.says(inv.id)).toContain(`Purser reads this again by itself at ${at.slice(0, 10)} ${at.slice(11, 16)} UTC`);
      c.after(ms);
      expect(await c.host.readAgain()).toBe(1);
      expect(c.tries(inv.id)).toBe(i + 1);
      expect(apInvoice(c.db, inv.id)!.status).toBe("needs_review");
    }
    expect(READ_AGAIN_MS).toHaveLength(3);
    expect(c.host.readAgainAt()).toBeNull();
    expect(c.says(inv.id)).toMatch(/Purser will not read this again by itself/);
    expect(c.says(inv.id)).not.toMatch(/reads this again by itself at/);
    works();
    c.after(24 * 3_600_000);
    expect(await c.host.readAgain()).toBe(0);
    expect(apInvoice(c.db, inv.id)!.status).toBe("needs_review");
  });

  it("one whose time ran out is tried once more, not three times", async () => {
    const c = await company();
    timesOut();
    const inv = await c.upload();
    expect(c.says(inv.id)).toMatch(/took longer than .*Purser reads this again by itself at 2026-12-02 09:02 UTC/);
    c.after(READ_AGAIN_MS[0]);
    expect(await c.host.readAgain()).toBe(1);
    expect(c.host.readAgainAt()).toBeNull();
    expect(c.says(inv.id)).toMatch(/Purser will not read this again by itself/);
    c.after(24 * 3_600_000);
    expect(await c.host.readAgain()).toBe(0);
    expect(c.tries(inv.id)).toBe(1);
  });

  it("its time runs out at most twice, and it is tried at most three times, in whatever order that comes", async () => {
    for (const [first, then, tries] of [[noPlace, [timesOut, timesOut], 2], [noPlace, [noPlace, noPlace, timesOut], 3], [timesOut, [noPlace, timesOut], 2], [timesOut, [noPlace, noPlace, noPlace], 3]] as const) {
      const c = await company();
      first();
      const inv = await c.upload();
      for (const next of then) {
        expect(c.host.readAgainAt()).not.toBeNull();
        next();
        c.clock.now = new Date(c.host.readAgainAt()!);
        expect(await c.host.readAgain()).toBe(1);
      }
      expect(c.host.readAgainAt()).toBeNull();
      expect(c.tries(inv.id)).toBe(tries);
    }
  });

  it("a try that stopped the process counts as one whose time ran out", async () => {
    const c = await company();
    noPlace();
    const inv = await c.upload();
    for (const more of [true, false]) {
      c.clock.now = new Date(c.host.readAgainAt()!);
      await expect(c.host.readAgain({ keep: async () => { throw new Error("stopped here"); } })).rejects.toThrow("stopped here");
      expect(c.host.readAgainAt() !== null).toBe(more);
    }
    expect(c.tries(inv.id)).toBe(2);
    expect(c.says(inv.id)).toMatch(/Purser will not read this again by itself/);
  });

  it("one a person rejected promises nothing, and nor does one no engine reads again", async () => {
    const c = await company();
    noPlace();
    const inv = await c.upload();
    setStatus(c.db, inv.id, "rejected", "human", { reason: "not ours" }, c.clock.now);
    expect(c.says(inv.id)).toMatch(/was not read/);
    expect(c.says(inv.id)).not.toMatch(/by itself/);
    expect(publicInvoice(apInvoice(c.db, inv.id)!).findings[0]).not.toHaveProperty("not_read");
  });

  it("the portal in Dutch says it too, not that the document is a scan", async () => {
    const say = new Function(`${clientI18n("nl")}\nreturn finding;`)() as (f: unknown) => string;
    const c = await company();
    noPlace();
    const inv = await c.upload();
    const f = () => publicInvoice(apInvoice(c.db, inv.id)!).findings[0]!;
    expect(say(f())).toMatch(/niet gelezen.*Purser leest dit vanzelf opnieuw op 2 dec 2026, \d\d:02(?! UTC)/);
    for (let i = 0; i < 3; i++) { c.clock.now = new Date(c.host.readAgainAt()!); await c.host.readAgain(); }
    expect(say(f())).toMatch(/niet gelezen.*Purser leest dit niet vanzelf opnieuw/);
    expect(say({ code: "no_text", detail: "x" })).toBe("Purser kon dit niet lezen. Typ de bedragen zelf in, of upload de pdf die je leverancier stuurde.");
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

  /** An invoice that waits unread, while another is read and checked beside it. */
  async function besideUnread(unread: string, beside: string) {
    const c = await company();
    noPlace();
    const first = await c.upload(await pdfOf(unread));
    works();
    c.after(60_000);
    const other = await c.upload(await pdfOf(`${beside}\nThank you for your order.`));
    expect(other.status).toBe("ready");
    const file = async () => { const out = await payApInvoice(c.db, c.bank, other.id, c.clock.now); if (out.kind !== "proposed") throw new Error(out.reason); return out.proposal.proposal_id; };
    const sign = (id: string) => { const { h } = c.db.prepare("SELECT terms_sha256 AS h FROM proposals WHERE proposal_id = ?").get(id) as { h: string }; decide(c.db, { proposalId: id, decision: "APPROVED", typedPrefix: h.slice(0, 8), approver: "cfo", method: "cli" }, c.clock.now); };
    const reread = async () => { c.after(READ_AGAIN_MS[0]); expect(await c.host.readAgain()).toBe(1); };
    return { ...c, first: first.id, other: other.id, file, sign, reread };
  }
  const CLONE = EN.replace("Bergtex Textil GmbH\nTextilweg 4, 72760 Reutlingen\nVAT ID: DE123456789", "Weber Textilhandel GmbH\nMarktplatz 1, 10115 Berlin").replace("IBAN: DE89 3704 0044 0532 0130 00\nBIC: COBADEFFXXX", "IBAN: DE02 1203 0000 0000 2020 51\nBIC: BYLADEM1001");

  it("the same number and total from another supplier, waiting for the CFO or signed: its payment is held once this one is read", async () => {
    for (const signed of [false, true]) {
      const c = await besideUnread(CLONE, EN);
      const proposal = await c.file();
      if (signed) c.sign(proposal);
      expect(openCloneHolds(c.db, c.other)).toEqual([]);
      await c.reread();
      expect(facts(c, c.first)).toMatchObject({ status: "needs_review", findings: expect.arrayContaining(["possible_duplicate"]) });
      expect(openCloneHolds(c.db, c.other)).toMatchObject([{ invoice_id: c.other, other_invoice_id: c.first, proposal_id: proposal }]);
      expect(cloneHoldWarnings(c.db, proposal)).toHaveLength(1);
      if (!signed) c.sign(proposal);
      await expect(executeInvoicePayment(c.db, c.bank, c.bank, proposal, () => c.clock.now)).rejects.toThrow(/held as a possible invoice clone/);
      expect(c.n("SELECT COUNT(*) AS n FROM transfers")).toBe(0);
    }
  });

  it("a copy of it waiting for the CFO, signed or paid meanwhile: this one is the duplicate, and the copy is left as it was", async () => {
    for (const state of ["waiting", "signed", "paid"] as const) {
      const c = await besideUnread(EN, EN);
      const proposal = await c.file();
      if (state !== "waiting") c.sign(proposal);
      if (state === "paid") setStatus(c.db, c.other, "paid", "awx-executor", { paid_at: c.clock.now.toISOString() }, c.clock.now);
      const was = apInvoice(c.db, c.other);
      await c.reread();
      expect(apInvoice(c.db, c.first)).toMatchObject({ status: "blocked", findings: expect.arrayContaining([expect.objectContaining({ code: "duplicate", level: "block", of: c.other })]) });
      expect(apInvoice(c.db, c.other)).toEqual(was);
      await expect(payApInvoice(c.db, c.bank, c.first, c.clock.now)).rejects.toThrow(/not ready|blocked/);
    }
  });

  it("a copy a person rejected meanwhile: this one waits for a person, with why", async () => {
    const c = await besideUnread(EN, EN);
    setStatus(c.db, c.other, "rejected", "human", { reason: "not our order" }, c.clock.now);
    await c.reread();
    expect(apInvoice(c.db, c.first)).toMatchObject({ status: "needs_review", findings: expect.arrayContaining([expect.objectContaining({ code: "rejected_before", of: c.other, detail: expect.stringContaining("not our order") })]) });
  });

  /** Bergtex's invoice again in Bergtex's own name, with another account: a forgery, blocked. */
  const FORGED = EN.replace("IBAN: DE89 3704 0044 0532 0130 00\nBIC: COBADEFFXXX", "IBAN: DE02 1203 0000 0000 2020 51\nBIC: BYLADEM1001");

  it("a forged copy that came in while it waited, and is blocked: it does not block the genuine one (joined review, finding 49)", async () => {
    const c = await company();
    noPlace();
    const genuine = await c.upload(await pdfOf(EN));
    works();
    c.after(60_000);
    const forged = await c.upload(await pdfOf(FORGED));
    expect(forged.status).toBe("blocked");
    c.after(READ_AGAIN_MS[0]);
    expect(await c.host.readAgain()).toBe(1);
    expect(facts(c, genuine.id)).toMatchObject({ kind: "invoice", status: "ready" });
    expect(apInvoice(c.db, forged.id)!.status).toBe("blocked");
    // Checked again later, for whatever reason: the same, and never both to pay.
    await recheck(c.db, { now: () => c.clock.now, reader: parserOnly }, [genuine.id, forged.id]);
    expect(apInvoice(c.db, genuine.id)!.status).toBe("ready");
    expect(apInvoice(c.db, forged.id)!.status).toBe("blocked");
  });

  it("the forgery's account becomes the supplier's own later: still one of the two is to pay, never both", async () => {
    const c = await company();
    noPlace();
    const genuine = await c.upload(await pdfOf(EN));
    works();
    c.after(60_000);
    const forged = await c.upload(await pdfOf(FORGED));
    c.after(READ_AGAIN_MS[0]);
    await c.host.readAgain();
    // The second one reads clean by itself now; the first is there, so it is its copy.
    const reading = { ...apInvoice(c.db, forged.id)!.reading, iban: apInvoice(c.db, genuine.id)!.reading.iban, bic: apInvoice(c.db, genuine.id)!.reading.bic };
    c.db.prepare("UPDATE ap_invoices SET reading_json = ? WHERE id = ?").run(JSON.stringify(reading), forged.id);
    await recheck(c.db, { now: () => c.clock.now, reader: parserOnly }, [forged.id]);
    expect(apInvoice(c.db, forged.id)).toMatchObject({ status: "blocked", findings: expect.arrayContaining([expect.objectContaining({ code: "duplicate", of: genuine.id })]) });
    expect(apInvoice(c.db, genuine.id)!.status).toBe("ready");
  });

  it("a person rejects the forgery an invoice was blocked as a copy of: that invoice goes to a person, with why; it is not payable by itself", async () => {
    const c = await company();
    works();
    const forged = await c.upload(await pdfOf(FORGED));
    c.after(60_000);
    const genuine = await c.upload(await pdfOf(EN));
    expect(apInvoice(c.db, genuine.id)).toMatchObject({ status: "blocked", findings: expect.arrayContaining([expect.objectContaining({ code: "duplicate", of: forged.id })]) });
    await rejectApInvoice(c.db, forged.id, "a forged account", {}, c.clock.now);
    const now = apInvoice(c.db, genuine.id)!;
    expect(now.status).toBe("needs_review");
    expect(now.findings.map((f) => f.code)).not.toContain("duplicate");
    expect(now.findings).toEqual(expect.arrayContaining([expect.objectContaining({ code: "rejected_before", of: forged.id, detail: expect.stringContaining("a forged account") })]));
  });

  it("the first copy is read last, blocked and rejected: the copy that was ready stays payable, once (joined review, finding 49, the mirror case)", async () => {
    for (const waits of [false, true]) {
      const c = await company();
      noPlace();
      const first = await c.upload(await pdfOf(EN));
      works();
      c.after(60_000);
      // `waits`: its supplier is not on file yet, so it is checked again when the supplier is added.
      if (waits) c.db.prepare("UPDATE beneficiaries SET status = 'REPLACED' WHERE name LIKE 'Bergtex%'").run();
      const second = await c.upload(Buffer.concat([await pdfOf(EN), Buffer.from("\n% again\n")]));
      expect(second.status).toBe(waits ? "needs_vendor" : "ready");
      c.after(READ_AGAIN_MS[0]);
      expect(await c.host.readAgain()).toBe(1);
      expect(apInvoice(c.db, first.id)).toMatchObject({ status: "blocked", findings: expect.arrayContaining([expect.objectContaining({ code: "duplicate", of: second.id })]) });
      await rejectApInvoice(c.db, first.id, "the second copy", {}, c.clock.now);
      if (waits) c.db.prepare("UPDATE beneficiaries SET status = 'ACTIVE' WHERE name LIKE 'Bergtex%'").run();
      await recheck(c.db, { now: () => c.clock.now, reader: parserOnly }, waits ? undefined : [second.id]);
      expect(apInvoice(c.db, second.id)!.status).toBe("ready");
      expect(apInvoice(c.db, second.id)!.findings.map((f) => f.code)).not.toContain("rejected_before");
      expect((await payApInvoice(c.db, c.bank, second.id, c.clock.now)).kind).toBe("proposed");
      // A third one is still a copy, and the rejected one is not payable.
      const third = await c.upload(Buffer.concat([await pdfOf(EN), Buffer.from("\n% once more\n")]));
      expect(third.status).toBe("blocked");
      await expect(payApInvoice(c.db, c.bank, first.id, c.clock.now)).rejects.toThrow(/not ready to pay/);
    }
  });

  it("a genuine invoice blocked as a forgery's copy, its PDF not got to when the forgery is rejected: checked again by itself, never payable before that (joined review, finding 49)", async () => {
    const c = await company();
    works();
    const forged = await c.upload(await pdfOf(FORGED));
    c.after(60_000);
    const genuine = await c.upload(await pdfOf(EN));
    expect(genuine.status).toBe("blocked");
    noPlace();
    await rejectApInvoice(c.db, forged.id, "a forged account", {}, c.clock.now);
    expect(apInvoice(c.db, genuine.id)!.status).toBe("blocked");
    expect(c.host.readAgainAt()).toBe(c.clock.now.getTime() + READ_AGAIN_MS[0]);
    // What a person or the portal reads of it does not carry the engine's own note.
    expect(JSON.stringify([publicInvoice(apInvoice(c.db, genuine.id)!).findings, c.host.invoice(genuine.id)])).not.toContain("check_again");
    // Not read again the first time either, and not before it is due.
    expect(await c.host.readAgain()).toBe(0);
    c.after(READ_AGAIN_MS[0]);
    expect(await c.host.readAgain()).toBe(1);
    expect(apInvoice(c.db, genuine.id)!.status).toBe("blocked");
    expect(c.host.readAgainAt()).toBe(c.clock.now.getTime() + READ_AGAIN_MS[1]);
    works();
    c.after(READ_AGAIN_MS[1]);
    expect(await c.host.readAgain()).toBe(1);
    expect(apInvoice(c.db, genuine.id)).toMatchObject({ status: "needs_review", findings: expect.arrayContaining([expect.objectContaining({ code: "rejected_before", of: forged.id })]) });
    expect(c.host.readAgainAt()).toBeNull();
  });

  it("a held invoice whose PDF never opens again is tried three times, then waits for a person, still held", async () => {
    const c = await company();
    works();
    const genuine = await c.upload(await pdfOf(EN));
    c.after(60_000);
    const other = await c.upload(await pdfOf(EN.replace("Bergtex Textil GmbH\nTextilweg 4, 72760 Reutlingen\nVAT ID: DE123456789", "Weber Textilhandel GmbH\nMarktplatz 1, 10115 Berlin").replace("IBAN: DE89 3704 0044 0532 0130 00\nBIC: COBADEFFXXX", "IBAN: DE02 1203 0000 0000 2020 51\nBIC: BYLADEM1001")));
    expect(apInvoice(c.db, genuine.id)!.status).toBe("needs_review");
    noPlace();
    await rejectApInvoice(c.db, other.id, "a copy under another name", {}, c.clock.now, { person: "a person", stepUp: () => {} });
    for (const [i, ms] of READ_AGAIN_MS.entries()) {
      expect(c.host.readAgainAt(), `try ${i + 1}`).toBe(c.clock.now.getTime() + ms);
      c.after(ms);
      expect(await c.host.readAgain()).toBe(1);
      expect(apInvoice(c.db, genuine.id)!.status).toBe("needs_review");
      await expect(payApInvoice(c.db, c.bank, genuine.id, c.clock.now)).rejects.toThrow(/not ready to pay/);
    }
    expect(c.host.readAgainAt()).toBeNull();
    expect(c.n("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'ap.check_again' AND subject = ?", genuine.id)).toBe(3);
    // A person who asks once more starts it again: they may yet have both released.
    works();
    await c.host.releaseCopyMatch({ invoice_id: genuine.id, other_id: other.id, person: "Mila Bakker", note: "called both suppliers on the numbers on file" });
    expect(apInvoice(c.db, genuine.id)!.status).toBe("ready");
  });

  it("the same supplier's lookalike number was found beside a copy from another supplier while its PDF could not be read: held for both, never payable before a full check (joined review, finding 29)", async () => {
    for (const [lookalike, no] of [["BTX-2026-021", "BTX-2026-21"], ["BTX-2026-2I", "BTX-2026-21"], ["BTX/2026/21", "BTX-2026-21"]] as const) {
      const c = await company();
      noPlace();
      const early = await c.upload(await pdfOf(EN.replaceAll(no, lookalike)));
      works();
      c.after(60_000);
      const inv = await c.upload(await pdfOf(EN));
      expect(inv.status).toBe("ready");
      c.after(READ_AGAIN_MS[0]);
      expect(await c.host.readAgain()).toBe(1);
      expect(apInvoice(c.db, early.id), lookalike).toMatchObject({ status: "needs_review", findings: expect.arrayContaining([expect.objectContaining({ code: "possible_duplicate", of: inv.id })]) });
      expect(apInvoice(c.db, inv.id)!.status).toBe("ready");
      // The copy's own PDF is read; the invoice it copies is not got to when it is checked again.
      let reads = 0;
      usePdfReader(async (...a) => { if (reads++ === 0) return readPdfInline(...a); throw new PdfNotRead("other PDFs were being read for 30 s", false); });
      const copy = await c.upload(await pdfOf(CLONE));
      expect(copy.status).toBe("needs_review");
      const both = expect.arrayContaining([expect.objectContaining({ code: "possible_duplicate", of: early.id }), expect.objectContaining({ of: copy.id, other_supplier: true })]);
      expect(apInvoice(c.db, inv.id), lookalike).toMatchObject({ status: "needs_review", findings: both });
      expect(c.host.readAgainAt()).toBe(c.clock.now.getTime() + READ_AGAIN_MS[0]);
      await expect(payApInvoice(c.db, c.bank, inv.id, c.clock.now)).rejects.toThrow(/not ready to pay/);
      // Its PDF opens again: still held until it is checked in full, and that check finds both too.
      works();
      await expect(payApInvoice(c.db, c.bank, inv.id, c.clock.now)).rejects.toThrow(/not ready to pay/);
      c.after(READ_AGAIN_MS[0]);
      expect(await c.host.readAgain()).toBe(1);
      expect(apInvoice(c.db, inv.id), lookalike).toMatchObject({ status: "needs_review", findings: both });
      await expect(payApInvoice(c.db, c.bank, inv.id, c.clock.now)).rejects.toThrow(/not ready to pay/);
      // One of the two rejected leaves the other: it is not payable on half an answer.
      await rejectApInvoice(c.db, copy.id, "a copy under another name", {}, c.clock.now, { person: "a person", stepUp: () => {} });
      await expect(payApInvoice(c.db, c.bank, inv.id, c.clock.now)).rejects.toThrow(/not ready to pay/);
      expect(c.n("SELECT COUNT(*) AS n FROM proposals")).toBe(0);
    }
  }, 120_000);

  it("the ledger paid it meanwhile, outside the inbox, and its PDF cannot be read when it is checked again: held, never paid twice (joined review, finding 29)", async () => {
    const c = await company();
    works();
    const inv = await c.upload(await pdfOf(EN));
    expect(inv.status).toBe("ready");
    c.db.prepare("INSERT INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, doc_sha256, status) VALUES ('BTX-2026-21 · Bergtex Textil GmbH', 'Bergtex Textil GmbH', '1850.00', 'EUR', '2026-12-10', 'h', 'COBADEFFXXX', 'd', 'PAID')").run();
    c.db.prepare("INSERT INTO transfers (transfer_id, request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES ('tr-x', 'rq-x', 'BTX-2026-21 · Bergtex Textil GmbH', '1850.00', 'EUR', 'LOCAL', '0.00', 'PAID', 'h', ?)").run(T0.toISOString());
    noPlace();
    await recheck(c.db, { now: () => c.clock.now, reader: parserOnly }, [inv.id]);
    expect(apInvoice(c.db, inv.id)).toMatchObject({ status: "blocked", findings: expect.arrayContaining([expect.objectContaining({ code: "duplicate", level: "block" })]) });
    expect(c.host.readAgainAt()).toBe(c.clock.now.getTime() + READ_AGAIN_MS[0]);
    works();
    await expect(payApInvoice(c.db, c.bank, inv.id, c.clock.now)).rejects.toThrow(/not ready to pay/);
  });

  it("given back as a possible copy after its payment expired or failed, the other rejected while its PDF is not got to: it says why, is checked again by itself, and only then is ready (joined review, finding 49)", async () => {
    for (const how of ["EXPIRED", "FAILED"] as const) {
      const c = await company();
      works();
      const inv = await c.upload(await pdfOf(EN));
      const filed = await payApInvoice(c.db, c.bank, inv.id, c.clock.now);
      if (filed.kind !== "proposed") throw new Error(filed.reason);
      c.after(60_000);
      const copy = await c.upload(await pdfOf(CLONE));
      expect(openCloneHolds(c.db, inv.id)).toHaveLength(1);
      if (how === "FAILED") c.db.prepare("UPDATE proposals SET status = 'FAILED' WHERE proposal_id = ?").run(filed.proposal.proposal_id);
      else c.after(3 * 24 * 3_600_000);
      await syncPayments(c.db, { now: () => c.clock.now });
      const why = expect.objectContaining({ code: "possible_duplicate", level: "review", of: copy.id, other_supplier: true, detail: expect.stringContaining("the same invoice number BTX-2026-21 and the same total EUR 1850.00") });
      expect(apInvoice(c.db, inv.id), how).toMatchObject({ status: "needs_review", proposal_id: null, findings: expect.arrayContaining([why]) });
      noPlace();
      await rejectApInvoice(c.db, copy.id, "a copy under another name", {}, c.clock.now, { person: "a person", stepUp: () => {} });
      expect(openCloneHolds(c.db, inv.id)).toEqual([]);
      expect(apInvoice(c.db, inv.id)!.status).toBe("needs_review");
      expect(c.host.readAgainAt(), how).toBe(c.clock.now.getTime() + READ_AGAIN_MS[0]);
      works();
      await expect(payApInvoice(c.db, c.bank, inv.id, c.clock.now)).rejects.toThrow(/not ready to pay/);
      c.after(READ_AGAIN_MS[0]);
      expect(await c.host.readAgain()).toBe(1);
      expect(apInvoice(c.db, inv.id)!.status, how).toBe("ready");
      expect(c.host.readAgainAt()).toBeNull();
      // Paid only as a new payment, which the CFO signs again.
      const again = await payApInvoice(c.db, c.bank, inv.id, c.clock.now);
      expect(again.kind === "proposed" && again.proposal.proposal_id !== filed.proposal.proposal_id).toBe(true);
    }
  });

  it("refused still: a copy of an invoice a person rejected for itself, whatever the copy was held for", async () => {
    const c = await company();
    works();
    const first = await c.upload(await pdfOf(EN));
    c.after(60_000);
    const second = await c.upload(Buffer.concat([await pdfOf(EN), Buffer.from("\n% again\n")]));
    expect(second.status).toBe("blocked");
    await rejectApInvoice(c.db, first.id, "not our order", {}, c.clock.now);
    expect(apInvoice(c.db, second.id)).toMatchObject({ status: "needs_review", findings: expect.arrayContaining([expect.objectContaining({ code: "rejected_before", of: first.id })]) });
  });

  it("an e-mailed invoice read again is one of Claude's reads, not two, also when it was the last allowed one (joined review, finding 50)", async () => {
    for (const before of [0, PILOT_CLAUDE_READS - 1]) {
      const c = await company();
      const sql = sqliteSql();
      await ensureSchema(sql);
      await sql.run("INSERT INTO company_modes (tenant_id, id, sandbox, pilot, invoice_quota, set_at, set_by) VALUES ('t_mail', 'main', 1, 1, 100, ?, 'test')", [T0.toISOString()]);
      for (let i = 0; i < before; i++) await claimRead(sql, "t_mail", i.toString(16).padStart(16, "0"), T0);
      const asked: boolean[] = [];
      const access = withPilotAllowance({ reserve: async () => ({ ok: true, reservation: { micros: 1000, settle: async () => undefined } }), reader: () => parserOnly, status: async () => ({ on: true, cap_micros: null, spent_micros: null }) } as never, sql, "t_mail", () => c.clock.now);
      // Each reservation is settled as one that cost something: Claude was asked about the document (its checks, its note).
      (c.host as unknown as { deps: { claude: unknown } }).deps.claude = { ...access, reserve: async (o: { task: string }) => {
        const got = await access.reserve(o as never);
        if (/^engine\.upload:/.test(o.task)) asked.push(got.ok);
        return got.ok ? { ok: true, reservation: { ...got.reservation, settle: () => got.reservation.settle(500) } } : got;
      } };
      noPlace();
      await c.host.upload({ bytes: emlWith(PDF, clean.filename), filename: "mail.eml", mime: "message/rfc822" });
      expect(await claudeReadsUsed(sql, "t_mail")).toBe(before + 1);
      works();
      c.after(READ_AGAIN_MS[0]);
      expect(await c.host.readAgain()).toBe(1);
      expect(asked).toEqual([true, true]);
      expect(await claudeReadsUsed(sql, "t_mail")).toBe(before + 1);
      expect((await sql.all("SELECT reader FROM claude_reads WHERE tenant_id = 't_mail' AND reader = 'parser'"))).toEqual([]);
    }
  });

  it("is received once: the second row keeps where it came from and says it was read again, and no list counts it twice", async () => {
    const c = await company();
    noPlace();
    await c.host.upload({ bytes: emlWith(PDF, clean.filename), filename: "mail.eml", mime: "message/rfc822" });
    const id = (c.db.prepare("SELECT id FROM ap_invoices WHERE doc_kind = 'unread'").get() as { id: string }).id;
    works();
    c.after(READ_AGAIN_MS[0]);
    expect(await c.host.readAgain()).toBe(1);
    const rows = c.db.prepare("SELECT * FROM audit_log WHERE event = 'ap.received' AND subject = ? ORDER BY seq").all(id) as { seq: number; ts: string; actor: string; event: string; subject: string; payload_json: string }[];
    expect(rows.map((r) => JSON.parse(r.payload_json) as object)).toEqual([
      expect.not.objectContaining({ read_again: expect.anything() }), expect.objectContaining({ source: "email", read_again: true }),
    ]);
    expect(rows.map((r) => (JSON.parse(r.payload_json) as { source: string }).source)).toEqual(["email", "email"]);
    // The console's "new invoice by e-mail" card opens on source email: once.
    const events = c.host.events(0, 200).items.filter((e) => e.event === "ap.received" && e.subject === id);
    expect(events.map((e) => [e.fields.source, e.fields.read_again])).toEqual([["email", undefined], [undefined, true]]);
    expect(events.map((e) => eventLine(e, "en").text)[1]).toMatch(/^An invoice of .* was read now and checked/);
    expect(events.map((e) => eventLine(e, "nl").text)[1]).toMatch(/^Een factuur van .* is nu gelezen en gecontroleerd/);
    expect(timeline(c.db, id).map((r) => r.kind).filter((k) => k === "received" || k === "checked")).toEqual(["received", "checked", "checked"]);
    expect(feedLine(rows[1]! as never)!.text).toMatch(/^Invoice \S+ read again by /);
    expect(rows.map((r) => eventWords(r as never))[1]).toMatch(/^An invoice not read before was read and checked/);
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

  it("keeps whose read it is: an invoice Purser wrote is read again as written, a practice one as practice, never as the company's own", async () => {
    const c = await company();
    noPlace();
    const s = c.host.suppliers()[0]!;
    const written = await c.host.compose({ supplier_key: s.key, invoice_no: "RA-2026-1", amount: "250.00", issue_date: "2026-12-01", due_date: "2026-12-30", iban: s.iban } as never);
    if ("refused" in written) throw new Error(JSON.stringify(written));
    // A generated invoice sent as a PDF, not in an e-mail.
    const made = { ...generateBatch({ seed: "read-again", pack: "month_end", n: 1, today: "2026-12-02" })[0]!, email: null };
    const practice = await c.host.fileSandbox(made, undefined, undefined, true);
    const own = await c.upload();
    const tasks: string[] = [];
    (c.host as unknown as { deps: { claude: unknown } }).deps.claude = { reserve: async ({ task }: { task: string }) => { tasks.push(task); return { ok: false, reason: "a test's cap" }; } };
    works();
    c.after(READ_AGAIN_MS[0]);
    expect(await c.host.readAgain()).toBe(3);
    expect(tasks.filter((t) => /^engine\.(compose|practice|upload):/.test(t)).sort()).toEqual([`engine.compose:${written.sha256.slice(0, 16)}`, `engine.practice:${practice.sha256.slice(0, 16)}`, `engine.upload:${apInvoice(c.db, own.id)!.doc_sha256.slice(0, 16)}`]);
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

  it("arms its alarm after every action that files a document or checks an invoice again (joined review, findings 28 and 29)", async () => {
    // The engine's own code says which: each action of the interface whose host method hands a document to the inbox.
    const src = readFileSync(new URL("../src/engine/host.ts", import.meta.url), "utf8");
    const bodies = src.split(/^(?= {2}(?:private |async )*[a-zA-Z]\w*\()/m).map((b) => ({ name: /^ {2}(?:private |async )*([a-zA-Z]\w*)\(/.exec(b)?.[1] ?? "", files: /this\.(?:ingest|write)\(/.test(b), checks: /this\.(?:settle|pay)\(|(?:rejectApInvoice|releaseCloneMatch|clearPossibleDuplicate|clearReasons|correctReading)\(/.test(b) }));
    // And each after which an invoice may be checked again: one whose PDF was not got to then waits for the alarm too.
    const checks = bodies.filter((b) => b.checks).map((b) => b.name);
    expect(checks).toEqual(expect.arrayContaining(["rejectInvoice", "releaseCopyMatch", "sync", "doNotPay", "clearInvoiceHold", "correctInvoice"]));
    const filing = (ENGINE_METHODS as readonly string[]).filter((m) => bodies.some((b) => b.name === m && (b.files || b.checks)));
    expect(filing).toEqual(expect.arrayContaining(["upload", "uploadSample", "compose", "practiceCopy", "fileSandbox", "readFiled", "readInvoiceAgain", "agreed"]));
    for (const m of filing) {
      storage = Object.assign(sqliteDoStorage(new Database(":memory:")), { setAlarm: async (t: number) => { alarm = t; }, deleteAlarm: async () => { alarm = null; } });
      world.at = null;
      world.make = () => ({ api: { [m]: async () => { world.at = T0.getTime() + 120_000; return { kind: "invoice" }; } }, readAgainAt: () => world.at, readAgain: async () => { world.at = null; } });
      const o = await object();
      expect((await o.call(A, m as keyof EngineApi, [{}])).ok, m).toBe(true);
      expect(alarm, m).toBe(T0.getTime() + 120_000);
      alarm = null;
    }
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
