// One more opinion on an invoice's words (src/ap/textOpinion.ts), asked by the inbox of whoever a host names: it can only
// add a hold. Real PDFs through the real inbox and checks; the one asked is a stand-in. No network, made-up invoices.
import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { holdAsked } from "../src/ap/holdClearance.js";
import { clearReasons, correctReading, ingestDocument, recheck } from "../src/ap/inbox.js";
import { payApInvoice, rejectApInvoice } from "../src/ap/pay.js";
import { useDocStore } from "../src/ap/docStore.js";
import { PdfNotRead, usePdfReader } from "../src/ap/pdfText.js";
import { readPdfInline } from "../src/ap/pdfTextInline.js";
import { apInvoice, type ApInvoiceRow } from "../src/ap/store.js";
import { askTextOpinion, NoTextOpinion, opinionFindings, opinionOwed, SECOND_LOOK, useTextOpinion, wantsOpinion } from "../src/ap/textOpinion.js";
import type { DB } from "../src/db/open.js";
import { CHECKER_HOLD, CHECKER_REJECT, heldLevel } from "../src/lib/holdClear.js";
import { findingLine } from "../src/ui/i18n.js";
import { EN_HOME as EN } from "./fakes/apInvoices.js";
import { pdfOf, scanPdf } from "./fakes/pdf.js";
import { importGraph } from "./support/importGraph.js";
import { supplierWorld, type SupplierWorld } from "./support/supplierWorld.js";

const NOW = new Date("2026-11-09T10:00:00Z");
let w: SupplierWorld;
beforeEach(async () => { w = await supplierWorld(NOW); });
afterEach(() => { w.done(); });

/** Says what it is told to, and keeps what it was asked. */
function named(answer: (text: string) => unknown, more: { off?: () => Promise<boolean> } = {}) {
  const asked: unknown[][] = [];
  useTextOpinion(w.db, { name: "Stand-in", ask: async (...a) => { asked.push(a); return answer(a[0]); }, ...more });
  return asked;
}
const clear = (text: string) => ({ attack: false, chars: text.length }), attack = () => ({ attack: true, chars: 1 });
/** A bill of the supplier that is on file, whose sums are right, with a number and a total of its own: nothing holds it. */
const next = (n: number, more = "") => EN.replaceAll("BTX-2026-21", `BTX-2026-${n}`).replace("1,554.62", `${n}0.00`).replace("295.38", `${(n * 1.9).toFixed(2)}`).replace("1,850.00", `${(n * 11.9).toFixed(2)}`) + more;
async function file(text: string | Buffer): Promise<ApInvoiceRow> {
  const out = await ingestDocument(w.db, w.deps, { bytes: typeof text === "string" ? await pdfOf(text) : text, filename: "bill.pdf", source: "upload" });
  if (out.kind !== "invoice") throw new Error(out.kind);
  return out.invoice;
}
const again = async (id: string) => (await recheck(w.db, { now: () => NOW }, [id]))[0]!;
/** An owner's passkey over exactly what holds it now. */
const owner = (i: ApInvoiceRow, note = "read the whole invoice on paper") => clearReasons(w.db, { now: () => NOW }, i.id, { by: "Test Owner", actor: "human", note, hold_sha256: holdAsked(i).hold_sha256 });
const holds = (i: ApInvoiceRow) => i.findings.filter((f) => f.level === "review" || f.level === "block");
const said = (db: DB = w.db) => (db.prepare("SELECT payload_json FROM audit_log WHERE event = 'ap.text_opinion' ORDER BY seq").all() as { payload_json: string }[]).map((r) => JSON.parse(r.payload_json) as Record<string, unknown>);
const meta = (i: ApInvoiceRow) => (w.db.prepare("SELECT meta_json FROM ap_documents WHERE sha256 = ?").get(i.doc_sha256) as { meta_json: string }).meta_json;

describe("where nobody is named, as in the live product", () => {
  it("nothing is asked, kept or said, and the invoice is ready as before", async () => {
    const i = await file(next(31));
    expect(i).toMatchObject({ status: "ready", findings: [] });
    expect(await again(i.id)).toMatchObject({ status: "ready", findings: [] });
    expect([said(), meta(i).includes("text_opinion"), opinionOwed(w.db, i.id)]).toEqual([[], false, false]);
    expect((await payApInvoice(w.db, w.awx, i.id, NOW)).kind).toBe("proposed");
  });
  it("the cloud's Worker loads nothing of the part that asks Azure, and no Worker's settings name one", () => {
    const { files } = importGraph("cloud/src/entry.ts");
    expect(files).toContain("src/ap/textOpinion.ts");
    expect(files.filter((f) => f.includes("node-host"))).toEqual([]);
    for (const f of ["cloud/wrangler.jsonc", "cloud/wrangler.try.jsonc", "worker/wrangler.jsonc"]) expect(readFileSync(f, "utf8")).not.toMatch(/TEXT_OPINION|AZURE_SHIELD/);
  });
});

describe("what it says", () => {
  it("no: the invoice goes on. It was sent the text the checks read and nothing else, once", async () => {
    const asked = named(clear), i = await file(next(31));
    expect(i).toMatchObject({ status: "ready", findings: [] });
    expect(asked).toEqual([[expect.stringMatching(/^Bergtex Textil GmbH\n[^]*Payment reference: BTX-2026-31$/)]]);
    expect(await again(i.id)).toMatchObject({ status: "ready" });
    expect(asked).toHaveLength(1);
    expect(said()).toEqual([{ document_sha256: i.doc_sha256, by: "Stand-in", verdict: "clear", chars: (asked[0]![0] as string).length }]);
    expect((await payApInvoice(w.db, w.awx, i.id, NOW)).kind).toBe("proposed");
    expect(asked).toHaveLength(1);
  });

  it("yes: a person looks, and that stays, also when it says no later or is not there any more", async () => {
    named(attack);
    const i = await file(next(31));
    expect(i.status).toBe("needs_review");
    expect(holds(i)).toEqual([{ code: "instructions_in_document", level: "review", detail: expect.stringMatching(/^a second check of its text \(Stand-in\) says that it tries to steer/) }]);
    await expect(payApInvoice(w.db, w.awx, i.id, NOW)).rejects.toThrow();
    const asked = named(clear);
    expect(holds(await again(i.id))).toEqual(holds(i));
    expect(asked).toEqual([]);
    // Asked all the same, a no does not take it away.
    await askTextOpinion(w.db, i.doc_sha256, "words", NOW);
    expect(holds(await again(i.id))).toEqual(holds(i));
    // The ledger opened again by a host that names nobody.
    const later = new Database(w.db.serialize()) as DB;
    expect(opinionFindings(later, i.doc_sha256, "", [])).toEqual(holds(i));
  });

  it("an owner's passkey ends such a hold as any other of its kind; the payment then takes a signature", async () => {
    const asked = named(attack), i = await file(next(31));
    const c = await clearReasons(w.db, { now: () => NOW }, i.id, { by: "Test Owner", actor: "human", note: "read it: a line about their web shop", hold_sha256: holdAsked(i).hold_sha256 });
    expect(c.cleared).toBe(true);
    expect(c.invoice).toMatchObject({ status: "ready", findings: [{ code: "instructions_in_document", level: "warn" }, { code: "cleared_by_person" }] });
    expect(asked).toHaveLength(1);
  });
});

describe("no answer is never a yes", () => {
  it.each<[string, (text: string) => unknown, RegExp]>([
    ["it throws", () => { throw new Error("getaddrinfo ENOTFOUND secret-name.example"); }, /no result: it could not be reached\./],
    ["it is late", () => { throw new NoTextOpinion("late"); }, /it did not answer in time/],
    ["it is too busy", () => { throw new NoTextOpinion("busy"); }, /it was too busy/],
    ["it saw a part of the text", (t) => ({ attack: false, chars: t.length - 1 }), /it did not see the whole text/],
    ["it answers nothing", () => undefined, /its answer could not be read/],
    ["it answers something else", (t) => ({ attack: "false", chars: t.length }), /its answer could not be read/],
    ["it answers a no without how far it read", () => ({ attack: false }), /its answer could not be read/],
  ])("%s: the invoice waits for a person with that reason, and keeps it", async (_what, answer, why) => {
    named(answer);
    const i = await file(next(31));
    expect(i.status).toBe("needs_review");
    expect(holds(i)).toEqual([{ code: SECOND_LOOK, level: "review", detail: expect.stringMatching(why) }]);
    expect(holds(i)[0]!.detail).not.toContain("secret-name");
    await expect(payApInvoice(w.db, w.awx, i.id, NOW)).rejects.toThrow();
    const asked = named(clear);
    expect(holds(await again(i.id))).toEqual(holds(i));
    expect(asked).toEqual([]);
    // In Dutch too, with its reason.
    expect(findingLine(holds(i)[0]!, "nl")).toMatch(/^een tweede controle van de tekst gaf geen uitslag: .+\. Iemand leest de factuur zelf/);
  });

  it("an owner who read it ends the hold, and nothing is asked again", async () => {
    named(() => undefined);
    const i = await file(next(31)), asked = named(clear);
    const c = await clearReasons(w.db, { now: () => NOW }, i.id, { by: "Test Owner", actor: "human", note: "read the whole invoice myself", hold_sha256: holdAsked(i).hold_sha256 });
    expect([c.cleared, c.invoice.status, asked]).toEqual([true, "ready", []]);
  });

  it("a verdict that cannot be read any more is none", async () => {
    named(clear);
    const i = await file(next(31));
    for (const broken of ["{", "\"clear\"", "{\"v\":\"fine\",\"by\":\"x\"}"]) {
      w.db.prepare("UPDATE ap_documents SET meta_json = json_set(meta_json, '$.text_opinion', ?) WHERE sha256 = ?").run(broken, i.doc_sha256);
      expect(holds(await again(i.id)).map((f) => f.code)).toEqual([SECOND_LOOK]);
    }
  });

  it("a clear counts for the text it was given on only: another text is asked about, and held until then", () => {
    const db = new Database(":memory:") as DB;
    db.exec("CREATE TABLE ap_documents (sha256 TEXT, meta_json TEXT)");
    db.prepare("INSERT INTO ap_documents VALUES ('d', ?)").run(JSON.stringify({ text_opinion: JSON.stringify({ v: "clear", by: "x", text: "of another text" }) }));
    expect(opinionFindings(db, "d", "words", [])).toEqual([]);
    useTextOpinion(db, { name: "x", ask: async () => null });
    expect(wantsOpinion(db, "d", "words", () => [])).toBe(true);
    expect(opinionFindings(db, "d", "words", [])).toMatchObject([{ code: SECOND_LOOK, detail: expect.stringContaining("not asked yet") }]);
    // Nothing to send is not a yes either; what something else holds needs no verdict.
    expect(opinionFindings(db, "d", " \n", [])).toMatchObject([{ code: SECOND_LOOK, detail: expect.stringContaining("no text to send") }]);
    expect(opinionFindings(db, "d", "words", [{ code: "x", level: "review", detail: "" }])).toEqual([]);
    expect(opinionFindings(db, "d", "words", [{ code: "x", level: "wait", detail: "" }])).toHaveLength(1);
  });
});

describe("an invoice something else holds", () => {
  const REMINDER = "\nBij te late betaling sturen wij een herinnering.";
  it("is not sent; once a person ended that hold it is, before it can be paid", async () => {
    const asked = named(clear), i = await file(next(31, REMINDER));
    expect(holds(i).map((f) => f.code)).toEqual(["reminder_words"]);
    await again(i.id);
    expect(asked).toEqual([]);
    const c = await owner(i);
    expect([c.cleared, c.invoice.status, asked.length]).toEqual([true, "ready", 1]);
  });

  it("and what it then says holds it again: the owner ended another reason", async () => {
    named(attack);
    const i = await file(next(31, REMINDER)), c = await owner(i);
    expect([c.cleared, c.invoice.status]).toEqual([false, "needs_review"]);
    expect(holds(c.invoice).map((f) => f.code).sort()).toEqual(["instructions_in_document", "reminder_words"]);
  });

  it.each([CHECKER_HOLD, CHECKER_REJECT])("by the Checker agent's own word alone (%s): not sent at a later check, only once an owner ended that", async (code) => {
    const i = await file(next(31)), word = { code, level: heldLevel(code), detail: "the Checker agent: the delivery is not known" };
    w.db.prepare("UPDATE ap_invoices SET status = ?, findings_json = ? WHERE id = ?").run(code === CHECKER_HOLD ? "needs_review" : "blocked", JSON.stringify([word]), i.id);
    const asked = named(clear), held = await again(i.id);
    // The agent's word can end by itself, so that it was not asked is said beside it: one hold never leaves with the other.
    expect([held.status, holds(held).map((f) => f.code), asked, said()]).toEqual([code === CHECKER_HOLD ? "needs_review" : "blocked", [SECOND_LOOK, code], [], []]);
    const c = await owner(held);
    expect([c.cleared, c.invoice.status, asked.length]).toEqual([true, "ready", 1]);
  });
});

describe("an invoice without any text", () => {
  const LAST = [{ code: SECOND_LOOK, level: "review", detail: expect.stringContaining("there is no text to send") }];
  /** A scan nobody could read, and what a person typed from the paper. */
  const typed = async () => {
    const i = await file(await scanPdf());
    expect(i.doc_kind).toBe("unread");
    return correctReading(w.db, { now: () => NOW }, i.id, { by: "Test Owner", actor: "human", fields: { vendor: "Bergtex Textil GmbH", invoice_no: "BTX-2026-31", issue_date: "2026-11-02", due_date: "2026-12-02", currency: "EUR", total: "368.90", iban: "DE89370400440532013000" } });
  };

  it("a scan a person typed: refused until an owner ended that hold as well, then it is paid as without this", async () => {
    const asked = named(clear), i = await typed();
    expect(holds(i).map((f) => f.code)).toEqual(["corrected"]);
    // Nothing else holds it now, and there is nothing to send: that is a hold of its own, not a yes.
    const first = await owner(i);
    expect([first.cleared, first.invoice.status, holds(first.invoice).filter((f) => f.code === SECOND_LOOK)]).toEqual([false, "needs_review", LAST]);
    await expect(payApInvoice(w.db, w.awx, i.id, NOW)).rejects.toThrow(/not ready to pay/);
    const second = await owner(first.invoice);
    expect([second.cleared, second.invoice.status]).toEqual([true, "ready"]);
    expect((await again(i.id)).status).toBe("ready");
    expect((await payApInvoice(w.db, w.awx, i.id, NOW)).kind).toBe("proposed");
    expect(asked).toEqual([]);
    expect(said()).toEqual([{ document_sha256: i.doc_sha256, by: "Stand-in", verdict: "none", why: "no_text", chars: 0 }]);
  });

  it("one that was ready before it was switched on is held when it is to be paid, and paid once an owner ended that", async () => {
    const ready = (await owner(await typed())).invoice;
    expect(ready.status).toBe("ready");
    named(clear);
    await expect(payApInvoice(w.db, w.awx, ready.id, NOW)).rejects.toThrow(/there is no text to send/);
    expect(apInvoice(w.db, ready.id)).toMatchObject({ status: "needs_review", proposal_id: null });
    expect((await owner(apInvoice(w.db, ready.id)!)).cleared).toBe(true);
    expect((await payApInvoice(w.db, w.awx, ready.id, NOW)).kind).toBe("proposed");
  });

  it("of a company that reads without AI: there was no question to ask, so it is no hold", async () => {
    named(clear, { off: async () => true });
    const c = await owner(await typed());
    expect([c.cleared, c.invoice.status, said().map((x) => x.verdict)]).toEqual([true, "ready", ["off"]]);
  });

  it("a PDF filed before the bounds of the text were there, and now past them: the same", async () => {
    const docs = new Map<string, Buffer>();
    useDocStore(w.db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
    const i = await file(next(31)), asked = named(clear);
    usePdfReader(async (...a) => ({ ...await readPdfInline(...a), text: "", past: "100001 characters, more than 100000" }));
    try {
      const held = await again(i.id);
      expect(holds(held).map((f) => f.code)).toEqual(["not_read_in_full"]);
      const first = await owner(held);
      expect([first.cleared, holds(first.invoice).filter((f) => f.code === SECOND_LOOK)]).toEqual([false, LAST]);
      await expect(payApInvoice(w.db, w.awx, i.id, NOW)).rejects.toThrow(/not ready to pay/);
      expect((await owner(first.invoice)).cleared).toBe(true);
      expect((await payApInvoice(w.db, w.awx, i.id, NOW)).kind).toBe("proposed");
      expect(asked).toEqual([]);
    } finally { usePdfReader(null); }
  });

  it("that there was none stands in the way of no question once there is a text, and ends no hold before", async () => {
    const asked: string[] = [];
    named((t) => { asked.push(t); return clear(t); });
    const i = await file(next(31, "\nBij te late betaling sturen wij een herinnering."));
    await askTextOpinion(w.db, i.doc_sha256, " \n", NOW);
    expect([asked, said().map((x) => x.why)]).toEqual([[], ["no_text"]]);
    expect(opinionFindings(w.db, i.doc_sha256, "", [])).toEqual(LAST);
    expect(wantsOpinion(w.db, i.doc_sha256, "", () => [])).toBe(false);
    expect(wantsOpinion(w.db, i.doc_sha256, "words", () => [])).toBe(true);
    expect(opinionFindings(w.db, i.doc_sha256, "words", [])).toMatchObject([{ detail: expect.stringContaining("not asked yet") }]);
    // Switched off with that on record: it goes on holding.
    expect(opinionFindings(new Database(w.db.serialize()) as DB, i.doc_sha256, "words", [])).toEqual(LAST);
    await askTextOpinion(w.db, i.doc_sha256, "words", NOW);
    expect([asked, opinionFindings(w.db, i.doc_sha256, "words", [])]).toEqual([["words"], []]);
  });
});

it("one that was ready before it was switched on is asked about when it is to be paid", async () => {
  const i = await file(next(31)), j = await file(next(47));
  expect([i.status, j.status]).toEqual(["ready", "ready"]);
  const asked = named((t) => (t.includes("BTX-2026-31") ? attack() : clear(t)));
  await expect(payApInvoice(w.db, w.awx, i.id, NOW)).rejects.toThrow();
  expect(apInvoice(w.db, i.id)).toMatchObject({ status: "needs_review", proposal_id: null });
  expect((await payApInvoice(w.db, w.awx, j.id, NOW)).kind).toBe("proposed");
  expect(asked).toHaveLength(2);
});

it.each([["a yes", attack, /tries to steer the software/], ["no answer", () => { throw new NoTextOpinion("late"); }, /did not answer in time/]] as const)("%s was kept and the process stopped before the invoice was held for it: held when it is to be paid", async (_what, says, why) => {
  const i = await file(next(31)), text = "the text it was asked about";
  named(says as Parameters<typeof named>[0]);
  await askTextOpinion(w.db, i.doc_sha256, text, NOW);
  expect(apInvoice(w.db, i.id)).toMatchObject({ status: "ready" });
  await expect(payApInvoice(w.db, w.awx, i.id, NOW)).rejects.toThrow(why);
  expect(apInvoice(w.db, i.id)).toMatchObject({ status: "needs_review", proposal_id: null });
});

it("and it is not paid while that could not be asked, because its PDF was not got to just then", async () => {
  const i = await file(next(31)), asked = named(clear);
  let reads = 0;
  usePdfReader(async (...a) => { if (reads++ === 0) throw new PdfNotRead("other PDFs were being read for 30 s; this one was not read", false); return readPdfInline(...a); });
  try {
    await expect(payApInvoice(w.db, w.awx, i.id, NOW)).rejects.toThrow(/waits: a second check of its text/);
    expect([apInvoice(w.db, i.id)!.proposal_id, asked.length]).toEqual([null, 0]);
    expect((await payApInvoice(w.db, w.awx, i.id, NOW)).kind).toBe("proposed");
    expect(asked).toHaveLength(1);
  } finally { usePdfReader(null); }
});

it("a company that reads without AI: nothing is sent and its own checks decide; whether it does not known: the invoice waits", async () => {
  let off: () => Promise<boolean> = async () => true;
  const asked = named(clear, { off: () => off() }), i = await file(next(31));
  expect([i.status, asked.length, said()[0]!.verdict]).toEqual(["ready", 0, "off"]);
  // Its choice is read again at every check, and the same answer is said once.
  for (let n = 0; n < 5; n++) expect((await again(i.id)).status).toBe("ready");
  expect(said()).toHaveLength(1);
  off = async () => { throw new Error("the database is away"); };
  expect(holds(await file(next(47))).map((f) => f.detail)).toEqual([expect.stringContaining("it was not known whether the company reads without AI")]);
  expect(asked).toEqual([]);
  // Turned on again: the first is asked about at its next check.
  off = async () => false;
  expect([(await again(i.id)).status, asked.length]).toEqual(["ready", 1]);
});

it("a choice that could not be read once holds an invoice that was ready, until an owner looked, whatever is read later", async () => {
  let off: () => Promise<boolean> = async () => true;
  const asked = named(clear, { off: () => off() }), i = await file(next(31));
  off = async () => { throw new Error("the database is away"); };
  const held = await again(i.id);
  expect([held.status, holds(held).map((f) => f.code)]).toEqual(["needs_review", [SECOND_LOOK]]);
  expect(findingLine(holds(held)[0]!, "nl")).toContain("het was niet bekend of het bedrijf zonder AI leest");
  off = async () => true;
  expect((await again(i.id)).status).toBe("needs_review");
  expect((await owner(held)).cleared).toBe(true);
  expect((await payApInvoice(w.db, w.awx, i.id, NOW)).kind).toBe("proposed");
  expect(asked).toEqual([]);
});

it("a person who rejects the invoice while it is asked about is not overruled", async () => {
  const i = await file(next(31));
  let during = async (): Promise<unknown> => undefined;
  useTextOpinion(w.db, { name: "Stand-in", ask: async (t) => { await during(); return clear(t); } });
  during = () => rejectApInvoice(w.db, i.id, "not our order at all", {}, NOW);
  expect((await again(i.id)).status).toBe("rejected");
  expect(apInvoice(w.db, i.id)!.status).toBe("rejected");
});
