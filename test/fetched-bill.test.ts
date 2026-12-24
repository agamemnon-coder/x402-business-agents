// A bill Purser fetched from a connected folder or mailbox is never paid alone (24 Dec 2026; src/policy/fetchedBill.ts):
// anyone who may write in that folder can put a file there, so the CFO signs it whatever the amount. Refusals first: within
// the limit, on the filed terms by any other path, after a recheck, after a person's correction, with an origin nobody can
// read, and for another copy of the same bill. Then: the same bill handed in by a person is paid alone, and the CFO's
// screen says where a fetched one came from, in both languages. No network, test money.
import { describe, expect, it } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import { holdAsked } from "../src/ap/holdClearance.js";
import { clearReasons, recheck } from "../src/ap/inbox.js";
import { apInvoice } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import type { BillOrigin } from "../src/lib/billOrigin.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { approveWithinLimit, createProposal, nextProposalId } from "../src/policy/approvals.js";
import { collectsOf, keepCollects, noteCollects } from "../src/policy/debitHold.js";
import { notePrinted, printedWith, prints, withoutPrinted } from "../src/policy/printedContacts.js";
import { fetchedRefusal, fetchedStop } from "../src/policy/fetchedBill.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

/** EUR 119.00: within the limit to pay alone. */
const SMALL = EN.replace("1,554.62", "100.00").replace("295.38", "19.00").replace("1,850.00", "119.00");
const FROM: BillOrigin = { via: "gdrive", ref: "a".repeat(64), folder: "Bills 2026" };

async function engine() {
  const db = openDb(":memory:"), docs = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
  const store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } }, bank = standInBank(store);
  const reader = { ask: async (_a: unknown, fallback: () => unknown) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) };
  const host = new EngineHost({
    db, reader, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)),
    rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Fetched Co", lang: "en" }, vault: null, feed: null, aloneLimit: { currency: "EUR", amount: "500.00" },
  } as never);
  await host.seed();
  return { db, host, upload: async (origin?: BillOrigin, text = SMALL) => (await host.upload({ bytes: await pdfOf(text), filename: "a.pdf", ...(origin ? { origin } : {}) })).invoice! };
}
const sent = (db: DB) => (db.prepare("SELECT COUNT(*) AS n FROM transfers").get() as { n: number }).n;
const alone = (db: DB, proposalId: string) => approveWithinLimit(db, { proposalId, limit: { currency: "EUR", amount: "500.00" } } as never, new Date());
/** A payment filed by its terms alone, as a bank file or an agreed invoice is: no link to the inbox's invoice. */
const filed = (db: DB, more: Record<string, unknown>): string => {
  const now = new Date(), id = nextProposalId(db);
  createProposal(db, { terms: { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: new Date(now.getTime() + 3_600_000).toISOString().replace(/\.\d{3}Z$/, "Z"), amount: "119.00", currency: "EUR", creditor: { name: more.vendor, iban_last4: "3000", iban_sha256: "0".repeat(64), bic: "COBADEFFXXX", beneficiary_id: "x" }, ...more } as unknown as Terms, createdBy: "treasury" }, now);
  return id;
};
/** Not paid by code, and refused again on the filed terms, whoever asks. */
function heldForCfo(db: DB, r: Awaited<ReturnType<EngineHost["propose"]>>) {
  if (!r.ok) throw new Error(r.reason);
  expect(r).toMatchObject({ proposal: { status: "PENDING_APPROVAL" }, alone_declined: { by: "fetched" } });
  expect(r).not.toHaveProperty("alone");
  expect(sent(db)).toBe(0);
  const direct = approveWithinLimit(db, { proposalId: r.proposal.id, limit: { currency: "EUR", amount: "500.00" } } as never, new Date());
  expect(direct).toMatchObject({ ok: false, code: "fetched" });
  return r;
}

describe("a bill fetched from a folder is never paid alone", { timeout: 60_000 }, () => {
  it("handed in by a person: the agent pays it alone (what the refusals below are measured against)", async () => {
    const e = await engine(), r = await e.host.propose((await e.upload()).id);
    expect(r).toMatchObject({ ok: true, alone: expect.anything() as unknown });
    expect(sent(e.db)).toBe(1);
  });

  it("within the limit: refused with the reason, and the invoice and the payment say where it came from, in both languages", async () => {
    const e = await engine(), inv = await e.upload(FROM);
    expect(inv).toMatchObject({ status: "ready", origin: { via: "gdrive", name: "Google Drive", folder: "Bills 2026" } });
    const r = heldForCfo(e.db, await e.host.propose(inv.id));
    expect(JSON.stringify(r)).toContain("Purser fetched this bill from Google Drive");
    expect(JSON.stringify(r.proposal)).toMatch(/fetched this bill from Google Drive, folder/);
    expect(JSON.stringify(r.proposal)).toMatch(/haalde deze factuur op uit Google Drive, map/);
  });

  it("after a recheck, and after a person's correction", async () => {
    const e = await engine(), a = await e.upload(FROM);
    await recheck(e.db, {}, [a.id]);
    expect(apInvoice(e.db, a.id)!.status).toBe("ready");
    heldForCfo(e.db, await e.host.propose(a.id));
    const g = await engine(), b = await g.upload(FROM);
    const fixed = await g.host.correctInvoice({ person: "u_owner1", invoice_id: b.id, fields: { due_date: "2026-12-03" } });
    if (!fixed.ok) throw new Error(fixed.reason);
    expect(fixed.invoice.origin).toMatchObject({ via: "gdrive" });
    const p = await g.host.propose(b.id);
    if (p.ok) expect(p).not.toHaveProperty("alone");
    expect(sent(g.db)).toBe(0);
  });

  it("an origin that cannot be read counts as a folder", async () => {
    const e = await engine(), inv = await e.upload(FROM);
    e.db.prepare("UPDATE ap_documents SET meta_json = '{broken' WHERE sha256 = ?").run(apInvoice(e.db, inv.id)!.doc_sha256);
    expect(fetchedStop(e.db, apInvoice(e.db, inv.id)!.doc_sha256)).toMatch(/cannot be read, so the CFO signs it/);
    expect(await e.host.propose(inv.id)).toMatchObject({ ok: false });
    expect(sent(e.db)).toBe(0);
  });

  it("another copy of the same bill, handed in by a person: held on the filed terms, by its supplier and number", async () => {
    const e = await engine();
    await e.upload(FROM);
    const copy = await e.upload(undefined, SMALL.replace("Payment terms", "Payment  terms") + "\nCopy");
    expect(copy).not.toHaveProperty("origin");
    // As if the inbox had not held the copy: what is filed is still refused.
    e.db.prepare("UPDATE ap_invoices SET status = 'ready', findings_json = '[]' WHERE id = ?").run(copy.id);
    const p = filed(e.db, { invoice_no: apInvoice(e.db, copy.id)!.invoice_no, vendor: "Bergtex Textil GmbH" });
    expect(alone(e.db, p)).toMatchObject({ ok: false, code: "fetched" });
    // Punctuated another way, too; another supplier's bill of that number is not this one.
    expect(fetchedRefusal(e.db, filed(e.db, { invoice_no: apInvoice(e.db, copy.id)!.invoice_no.replace(/-/g, " "), vendor: "Bergtex Textil GmbH" }))).toMatch(/Google Drive/);
    expect(fetchedRefusal(e.db, filed(e.db, { invoice_no: apInvoice(e.db, copy.id)!.invoice_no, vendor: "Somebody Else B.V." }))).toBeNull();
  });

  it("the agreed invoice of a negotiation that stands for a fetched bill", async () => {
    const e = await engine(), inv = await e.upload(FROM);
    const p = filed(e.db, { invoice_no: "AGREED-1", vendor: "Bergtex Textil GmbH", negotiation: { original_invoice_no: apInvoice(e.db, inv.id)!.invoice_no } });
    expect(alone(e.db, p)).toMatchObject({ ok: false, code: "fetched" });
  });

  it("a mailbox's bill whose sender a person checked and cleared", async () => {
    const e = await engine();
    const eml = ["From: Bergtex <billing@bergtex.example>", "To: ap@company.example", "Subject: Invoice", "Message-ID: <1@bergtex.example>", "MIME-Version: 1.0", 'Content-Type: application/pdf; name="a.pdf"', "Content-Transfer-Encoding: base64", 'Content-Disposition: attachment; filename="a.pdf"', "", (await pdfOf(SMALL)).toString("base64").replace(/(.{76})/g, "$1\r\n"), ""].join("\r\n");
    const inv = (await e.host.upload({ bytes: Buffer.from(eml), filename: "a.eml", mime: "message/rfc822", sender_auth: "read from a connected mailbox", origin: { ...FROM, via: "gmail" } })).invoice!;
    expect(inv.findings.map((f) => f.code)).toContain("sender_unverified");
    const cleared = await clearReasons(e.db, {}, inv.id, { by: "u_owner1", actor: "human", note: "called the supplier on the number on file", hold_sha256: holdAsked(apInvoice(e.db, inv.id)!).hold_sha256 });
    expect(cleared.invoice.status).toBe("ready");
    const r = await e.host.propose(inv.id);
    expect(r).not.toHaveProperty("alone");
    if (!r.ok) throw new Error(r.reason);
    expect(alone(e.db, r.proposal.id)).toMatchObject({ ok: false, code: "fetched" });
    expect(sent(e.db)).toBe(0);
  });

  it("a record that cannot be read stays unreadable, whatever is added to the document later", async () => {
    const e = await engine(), sha = apInvoice(e.db, (await e.upload(FROM)).id)!.doc_sha256;
    for (const broken of ["{broken", "[]", "null"]) {
      e.db.prepare("UPDATE ap_documents SET meta_json = ? WHERE sha256 = ?").run(broken, sha);
      notePrinted(e.db, sha, ["Call +49 30 5550 1234, billing@bergtex.example"]);
      expect(keepCollects(e.db, sha, { from: "mail", says: "collected by direct debit" })).toBe(false);
      noteCollects(e.db, sha, { from: "mail", says: "collected by direct debit" }, `m-${broken}`, new Date());
      expect((e.db.prepare("SELECT meta_json AS m FROM ap_documents WHERE sha256 = ?").get(sha) as { m: string }).m).toBe(broken);
      expect(fetchedStop(e.db, sha)).toMatch(/cannot be read/);
      expect(collectsOf(e.db, sha)).not.toBeNull();
    }
    // And the call-back does not take a contact for one the document does not print.
    const [printed] = printedWith(e.db, { source: sha, vendor: "Bergtex Textil GmbH", accountSha256: "x" });
    expect(prints({ ...printed!, digits: "" }, { kind: "phone", value_norm: "305550123" })).toBe("unknown");
    expect(withoutPrinted('{"printed_digits": "12')).toBe('{"printed_digits": "12');
  });
});
