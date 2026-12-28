// The invoice's thread never says "signed", "paid" or "nothing was paid" without a record of this payment behind it
// (cloud/src/consoleTrace.ts threadOf and stepSays; the money-path review of 24 Dec 2026). The sequences it found, and then
// every combination of what the engine can hold: proposal x transfer x invoice x hold, in both languages.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { seedTreasury } from "../src/agents/euroBill.js";
import { ingestDocument, type InboxDeps } from "../src/ap/inbox.js";
import { payApInvoices } from "../src/ap/batchPay.js";
import { payApInvoice, syncPayments } from "../src/ap/pay.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoice } from "../src/ap/store.js";
import { publicInvoice } from "../src/ap/public.js";
import { openDb } from "../src/db/open.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { transactionRegister } from "../src/money/register.js";
import { checkEvent } from "../src/policy/airwallexEvents.js";
import { cancelApproved } from "../src/policy/approvals.js";
import { signedNote } from "../src/policy/signedNote.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { runPage } from "./support/pageScript.js";
import { approveHere, approveSigned } from "./support/signedApproval.js";

const ORIGIN = "https://app.example";
const html = consolePage("n", { origin: ORIGIN, rpId: "app.example", mailDomain: "", engine: true, trial: false, idps: [], mailLogin: false } as Parameters<typeof consolePage>[1]);
interface P { steps: string[]; by: string | null; sha: string | null }
interface Told { p: P; stop: string; says: Record<string, string>; names: string[]; word: string; label: string }
type Look = (i: object, rows: object[], o: object) => Told;
const KEYS = ["invoice", "checked", "signed", "paid", "booked", "proof"];
const look = (lang: "en" | "nl"): Look => runPage<Look>(html, `(i,rows,o)=>{const x=threadRow(i,rows,o.pr&&o.pr.id),p=threadOf(i,x,o),T=PurserThread;
  return {p,stop:T.KEYS[threadAt(p)],says:Object.fromEntries(T.KEYS.map((k)=>[k,stepSays(k,i,x,p,o.pr||null).s.replace(/\\u00a0/g,' ')])),names:T.KEYS.map((_,n)=>T.name(p,n,thw())),word:threadWord(p,i),label:threadLabel(p,i)}}`,
  { origin: ORIGIN, meta: "purser-cloud", stored: { "purser.cloud.language": lang, "purser.cloud.session": JSON.stringify({ token: "test", exp: Date.now() + 3_600_000, slug: "acme" }) } });
const L = { en: look("en"), nl: look("nl") }, en = L.en;

const OLD = "aa".repeat(32), NOW = "bb".repeat(32), DAY = (n: number) => `2026-12-${String(n).padStart(2, "0")}T10:00:00.000Z`;
const inv = (status: string, o: object = {}) => ({ id: "AP-1", invoice_no: "BTX-1", vendor: "Bergtex Textil GmbH", currency: "EUR", total: "10.00", status, received_at: DAY(1), findings: [], unsettled: [], ...o });
/** A row of the register, as src/money/register.ts writes a payout. */
const row = (status: string, id = "P-1", o: object = {}) => ({ id: `transfer:${id}`, moved: ["SENT", "PAID"].includes(status), direction: "out", status, currency: "EUR", amount: "10.00", at: DAY(5), invoice: { ap_id: "AP-1" },
  approval: { required: true, decision: "APPROVED", method: "passkey", proposal_id: id, terms_sha256: id === "P-1" ? OLD : NOW, approved_at: DAY(3) }, booking: { entry_ids: status === "PAID" ? [4] : [], booked: status === "PAID" ? "-10.00" : null }, proof: status === "SUBMITTING" ? null : "tr_1", reconciliation: status === "PAID" ? "matched" : "not_applicable", flags: [], ...o });
const pr = (status: string, signed: boolean, o: object = {}) => ({ id: "P-1", status, terms_sha256: OLD, ...(signed ? { signed_note: { amount: "10.00" } } : {}), ...o });

/** The two sentences that say it is not paid with the word itself. */
const NOT_YET = /The bank has not said yet that it is paid\.|De bank heeft nog niet gezegd dat hij betaald is\.|so there is no proof that this is paid\.|dus er is geen bewijs dat dit betaald is\./g;
const SIGNED = /signed with a passkey|getekend met een passkey/i, NOTHING = /nothing (was|is) paid|not paid yet|er (is|wordt) niets betaald|nog niet betaald/i;

describe("a payment shown as something it is not", () => {
  it("a new request after a refused one is not signed: the older payment's signature is not this one's", () => {
    const p2 = { id: "P-2", status: "PENDING_APPROVAL", terms_sha256: NOW };
    for (const l of ["en", "nl"] as const) for (const o of [{ pr: p2 }, { asks: true }]) {
      const got = L[l](inv("waiting_cfo", { proposal_id: "P-2" }), [row("CANCELLED")], o);
      expect(got.p.steps.join(" ")).toBe("done done wait next next next");
      expect(got.says.signed).not.toMatch(SIGNED);
      expect(got.says.paid).not.toMatch(/not known|niet bekend/);
      expect(got.p.sha === OLD, "the older payment's terms").toBe(false);
    }
  });
  it("a bill paid outside Purser, and an own bill that passed, are signed and paid by nobody here", () => {
    for (const l of ["en", "nl"] as const) for (const i of [inv("paid_elsewhere"), inv("blocked", { findings: [{ code: "sandbox_real_iban", level: "block" }], own: { say: "pay" } })]) {
      const got = L[l](i, [], {});
      expect(got.p.steps.join(" ")).toBe(i.status === "blocked" ? "done done next next next next" : "done next next next next next");
      for (const k of ["signed", "paid", "booked", "proof"]) expect(got.says[k], k).toBe(l === "en" ? "Not here. Purser does not pay this invoice." : "Niet hier. Purser betaalt deze factuur niet.");
    }
    // One that is to be looked at first is held like any other.
    expect(en(inv("blocked", { findings: [{ code: "sandbox_real_iban", level: "block" }], own: { say: "check", because: "other_account" } }), [], {}).p.steps.join(" ")).toBe("done held next next next next");
  });
  it("given back to be filed again, it says nothing of the older payment, and does not say that nobody was ever asked", () => {
    const got = en(inv("ready", { proposal_id: null }), [row("CANCELLED")], {});
    expect(got.p.steps.join(" ")).toBe("done done next next next next");
    expect(got.says.signed).toBe("Nobody is asked to sign now.");
  });
  it("a payment that came back after it was paid keeps its signature, and says that the money came back", () => {
    for (const l of ["en", "nl"] as const) {
      const got = L[l](inv("needs_review", { proposal_id: "P-1", paid_at: DAY(4) }), [row("CANCELLED")], { pr: pr("EXECUTED", true) });
      expect(got.p.steps.slice(0, 4)).toEqual(["done", "done", "done", "back"]);
      expect(got.says.signed).toMatch(SIGNED);
      expect(got.says.paid).toMatch(l === "en" ? /sent it back/ : /stuurde het terug/);
      expect(Object.values(got.says).join(" ")).not.toMatch(NOTHING);
      expect([got.stop, got.word]).toEqual(["paid", l === "en" ? "Came back" : "Teruggekomen"]);
    }
  });
  it("one the bank refused after it was sent did not come back: it did not go through", () => {
    const got = en(inv("needs_review", { proposal_id: "P-1" }), [row("FAILED")], { pr: pr("EXECUTED", true) });
    expect(got.p.steps[3]).toBe("failed");
    expect(got.says.paid).toMatch(/did not go through/);
    // An older payment of this invoice was paid and came back; the one after it never was.
    const later = row("FAILED", "P-2"); later.approval.approved_at = DAY(8);
    expect(en(inv("needs_review", { proposal_id: "P-2", paid_at: DAY(4) }), [later, row("CANCELLED")], { pr: { ...pr("EXECUTED", true), id: "P-2", terms_sha256: NOW } }).p.steps[3]).toBe("failed");
  });
  it("a hold on a signed payment changes the checks only: the signature stands, and a lost answer still says not to pay again", () => {
    const at = (status: string, r: object[] = []) => en(inv("waiting_cfo", { proposal_id: "P-1" }), r, { pr: pr(status, true), held: true });
    expect(at("APPROVED").p.steps.join(" ")).toBe("done held done next next next");
    expect(at("EXECUTING", [row("SUBMITTING")]).p.steps.join(" ")).toBe("done held done bank next next");
    const lost = at("FAILED", [row("SUBMITTING")]);
    expect(lost.p.steps.join(" ")).toBe("done held done unknown next next");
    expect([lost.stop, lost.word]).toEqual(["paid", "Unknown"]);
    expect(lost.says.paid).toMatch(/Look at the bank before you pay/);
    for (const g of [at("APPROVED"), lost]) { expect(g.says.signed).toMatch(SIGNED); expect(g.says.checked).not.toMatch(NOTHING); }
  });
  it("a request that a hold stands on was asked for, and cannot be signed now", () => {
    const got = en(inv("waiting_cfo", { proposal_id: "P-1" }), [], { pr: pr("PENDING_APPROVAL", false), held: true });
    expect(got.p.steps.join(" ")).toBe("done held next next next next");
    expect(got.says.signed).toBe("Nobody can sign this while it is stopped.");
  });
  it("says that a person said no only when the engine says so: replaced terms and a later rejection are neither", () => {
    const no = (status: string | null, r: object[] = [], signed = false) => en(inv("rejected", { proposal_id: "P-1", ...(signed ? { paid_at: DAY(4) } : {}) }), r, status ? { pr: pr(status, signed) } : {});
    expect(no("REJECTED").p.steps.join(" ")).toBe("done done refused next next next");
    expect(no("REJECTED").says.signed).toMatch(/said no/);
    for (const g of [no("SUPERSEDED"), no("EXPIRED"), no(null)]) { expect(g.p.steps.slice(0, 2)).toEqual(["done", "refused"]); expect(Object.values(g.says).join(" ")).not.toMatch(/said no|nothing was paid/i); }
    const after = no("EXECUTED", [row("CANCELLED")], true);
    expect(after.p.steps.slice(0, 4)).toEqual(["done", "done", "done", "back"]);
    expect(Object.values(after.says).join(" ")).not.toMatch(/said no|nothing was paid/i);
  });
  it("says that the proof, the approval and the entry belong together only when the register matched them", () => {
    const proof = (o: object) => en(inv("paid", { proposal_id: "P-1", paid_at: DAY(5) }), [row("PAID", "P-1", o)], { pr: pr("EXECUTED", true) }).says.proof;
    expect(proof({})).toMatch(/belong to one payment/);
    for (const o of [{ reconciliation: "amount_mismatch", flags: ["amount_mismatch"] }, { flags: ["not_settled"] }, { reconciliation: undefined }]) expect(proof(o), JSON.stringify(o)).not.toMatch(/belong to one payment/);
  });
  it("does not call the invoice's own figures exact: the terms are what the card below shows", () => {
    for (const l of ["en", "nl"] as const) for (const signer of [true, false]) expect(L[l](inv("waiting_cfo", { proposal_id: "P-1" }), [], { pr: pr("PENDING_APPROVAL", false), signer }).says.signed).not.toMatch(/exact|precies/i);
  });
  it("sent is not paid, whatever the register counts as moved", () => {
    expect(en(inv("waiting_cfo", { proposal_id: "P-1" }), [row("SENT")], {}).p.steps.slice(2, 4)).toEqual(["done", "bank"]);
  });
  it("a file for the company's own bank keeps its state in the read model's own word for it", () => {
    for (const s of ["waiting_cfo", "bank_file"]) expect(en(inv(s, { proposal_id: "P-1", own_bank: { state: "returned", on: null, flag: null } }), [], { pr: pr("EXECUTED", true) }).p.steps.slice(1, 4)).toEqual(["done", "done", "back"]);
  });
});

// ---- Every combination ----------------------------------------------------------------------------------------------------
const PROPOSAL = [null, "PENDING_APPROVAL", "APPROVED", "REJECTED", "EXPIRED", "SUPERSEDED", "EXECUTING", "EXECUTED", "FAILED", "NEEDS_REAPPROVAL", "SOMETHING_NEW"] as const;
const TRANSFER = [null, "SUBMITTING", "IN_APPROVAL", "SCHEDULED", "PROCESSING", "SENT", "PAID", "FAILED", "CANCELLED", "REFUSED", "SOMETHING_NEW"] as const;
const INVOICE = ["ready", "waiting_cfo", "needs_review", "needs_vendor", "blocked", "rejected", "paid", "something_new"];

describe("every combination of what the engine can hold", () => {
  for (const l of ["en", "nl"] as const) it(`never says signed, paid or nothing paid without this payment's own record (${l})`, () => {
    let seen = 0; const bad: string[] = [];
    // Whose row it is: this proposal's, or an older one's that is over.
    for (const p of PROPOSAL) for (const signed of [true, false]) for (const x of TRANSFER) for (const mine of [true, false]) for (const s of INVOICE) for (const held of [true, false]) for (const was of [true, false]) {
      if (p === "PENDING_APPROVAL" && signed) continue; // the engine has no note of a signature before there is one
      const id = mine ? "P-1" : "P-0", rows = x ? [{ ...row(x), approval: { ...row(x).approval, proposal_id: id } }] : [];
      const got = L[l](inv(s, { proposal_id: s === "ready" ? null : "P-1", ...(was ? { paid_at: DAY(4) } : {}) }), rows, { pr: p && s !== "ready" ? pr(p, signed) : null, held });
      const T = Object.fromEntries(KEYS.map((k, n) => [k, got.p.steps[n]!])), all = Object.values(got.says).join(" "), own = mine && s !== "ready" ? x : null; seen++;
      const wrong = (why: string) => bad.push(`${why}: proposal ${p}${signed ? " signed" : ""}, transfer ${x}${mine ? "" : " (older)"}, invoice ${s}${held ? ", held" : ""}${was ? ", paid before" : ""} -> ${got.p.steps.join(" ")} | ${all}`);
      const approved = (p && s !== "ready" && signed) || own !== null, paidNow = s === "paid" || own === "PAID", unsigned = p === "PENDING_APPROVAL" || p === "REJECTED";
      if (SIGNED.test(all) && !approved) wrong("signed with no signature on record");
      if (T.signed === "done" && got.p.by === "you" && !approved) wrong("a seal with no signature on record");
      if (/left on|vertrok op|is paid\.|is betaald\.|paid and proved|betaald en bewezen/i.test(all.replace(NOT_YET, "")) && !paidNow) wrong("paid, and no record says so");
      if (T.paid === "done" && !paidNow) wrong("a coin, and no record says so");
      // Nothing paid: only while the engine's own state says that nothing can have left.
      const gone = own !== null || ["EXECUTING", "EXECUTED", "FAILED"].includes(String(p)) && s !== "ready";
      if (NOTHING.test(all) && gone) wrong("nothing paid, while a payment may have left");
      if (/said no|zei nee/.test(all) && !(p === "REJECTED" && s !== "ready")) wrong("a no that nobody recorded");
      if (/nobody (has been|is) asked|niemand gevraagd/i.test(all) && approved) wrong("nobody asked, over a signature");
      if (unsigned && s !== "ready" && s !== "paid" && own === null && T.signed === "done") wrong("signed while it waits");
      if (T.paid === "back" && !(was && ["FAILED", "CANCELLED", "REFUSED"].includes(String(own)))) wrong("came back, and it was never paid");
      if (p === "FAILED" && own === "SUBMITTING" && s === "waiting_cfo" && !/look at the bank before you pay|kijk bij de bank voor/i.test(got.says.paid!)) wrong("a lost answer without its warning");
      const live = p !== null && s !== "ready", going = live && (p === "EXECUTING" || p === "EXECUTED");
      if (T.signed === "wait" && !(live && p === "PENDING_APPROVAL")) wrong("you sign, and no request on record waits");
      if (T.paid === "bank" && !(["IN_APPROVAL", "SCHEDULED", "PROCESSING", "SENT"].includes(String(own)) || own === "SUBMITTING" && going)) wrong("at the bank, and no record says it went");
      if (KEYS.some((k, n) => T[k] === "unknown" && got.names[n] === got.word)) wrong("a list's word that names a step nobody knows of");
    }
    expect(seen).toBeGreaterThan(5000);
    expect([bad.length, ...bad.slice(0, 6)]).toEqual([0]);
  });
});

describe("which row, and which words", () => {
  it("a payout sent again after the first was refused is on its way, whichever row comes first", () => {
    for (const rows of [[row("CANCELLED"), row("SUBMITTING")], [row("SUBMITTING"), row("CANCELLED")]]) expect(en(inv("waiting_cfo", { proposal_id: "P-1" }), rows, { pr: pr("EXECUTED", true) }).p.steps[3]).toBe("bank");
    expect(en(inv("paid", { proposal_id: "P-1" }), [row("CANCELLED"), row("PAID")], {}).p.steps.join(" ")).toBe("done done done done done done");
  });
  it("a request the page could not read is unknown, never waiting: it may be signed or sent already", () => {
    const got = en(inv("waiting_cfo", { proposal_id: "P-1" }), [], {});
    expect(got.p.steps.join(" ")).toBe("done done unknown unknown unknown unknown");
    expect(Object.values(got.says).join(" ")).not.toMatch(NOTHING);
  });
  it("has the engine say who said no or took it back, in the one shape this page reads", () => {
    const said = { as: "no", by: "Ann", at: DAY(5), proposal_id: "P-1", closed: true };
    expect(en(inv("rejected", { proposal_id: "P-1", withdrawn: said }), [], { pr: pr("REJECTED", false) }).says.signed).toMatch(/^Ann said no on .* Nothing was paid on this request\.$/);
    // It never makes a signature go away.
    expect(en(inv("rejected", { proposal_id: "P-1", paid_at: DAY(4), withdrawn: said }), [row("CANCELLED")], { pr: pr("EXECUTED", true) }).p.steps.slice(2, 4)).toEqual(["done", "back"]);
  });
  it("says no once, and signed with a passkey once: what the sentence says is not said again under it", () => {
    for (const l of ["en", "nl"] as const) {
      const more = runPage<(kind: string) => string>(html, `(kind)=>{const no=kind==='no',b=el('div','');TH_SAID={id:'AP-1',rows:[no?{at:'${DAY(5)}',b:pmw('no'),s:pmw('no_s')}:{at:'${DAY(3)}',b:pmw('sign',{who:'Ann'}),s:pmw('sign_s',{with:NL?'Getekend met een passkey':'Signed with a passkey',amount:'10'})}]};stepMore(b,'signed',{id:'AP-1',proposal_id:'P-1'},tcw(no?'s_refused':'s_you'),false);return b.textContent}`,
        { origin: ORIGIN, meta: "purser-cloud", stored: { "purser.cloud.language": l, "purser.cloud.session": JSON.stringify({ token: "test", exp: Date.now() + 3_600_000, slug: "acme" }) } });
      expect(more("no")).toBe("");
      expect(more("sign")).toMatch(l === "en" ? /^3 Dec.*Ann signed$/ : /^3 dec.*Ann tekende$/);
    }
  });
  it("money that came back is not also told as a payment the bank never made", () => {
    const said = runPage<(back: boolean) => string>(html, `(back)=>{const b=el('div','');TH_SAID={id:'AP-1',rows:[{at:'${DAY(5)}',b:pmw('fail'),s:'',bad:true}]};stepMore(b,'paid',{id:'AP-1'},tcw(back?'p_back':'p_failed'),false);return b.textContent}`, { origin: ORIGIN, meta: "purser-cloud", stored: {} });
    expect(said(true)).toMatch(/^5 Dec.*Came back$/); expect(said(false)).toMatch(/The bank did not pay it$/);
  });
  it("only a paid invoice's page leads with its signed note: elsewhere what a person has to do comes first", () => {
    expect(html).toMatch(/\(cur0\.status==='paid'\?\$\('#thread'\)\|\|top:split\)/);
  });
  it("a late answer about the invoice before says nothing on this one", () => {
    const after = runPage<string>(html, `(()=>{TH_SAID={id:'AP-2',rows:[{b:'mine'}]};threadSay('AP-1',{rows:[{b:'theirs'}]});return JSON.stringify(TH_SAID)})()`, { origin: ORIGIN, meta: "purser-cloud", stored: {} });
    expect(JSON.parse(after)).toEqual({ id: "AP-2", rows: [{ b: "mine" }] });
  });
});

// ---- The same, from a real ledger: what the engine itself writes, not what this file says it writes --------------------------
describe("from the engine's own ledger", () => {
  const run = async (settle: boolean, then: (w: { db: ReturnType<typeof openDb>; awx: FakeAirwallex; id: string; first: string; transfer: string; sync(): Promise<unknown>; told(held?: boolean): Told; file(): Promise<string> }) => Promise<void>) => {
    const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "thread-truth-"));
    try {
      const db = permitTypedApprovals(openDb(":memory:")), awx = new FakeAirwallex();
      // One second apart, so a record's order is its time's order.
      let t = Date.now() - 30_000; const now = () => new Date(t += 1000);
      const deps: InboxDeps = { dir, now, reader: { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker };
      await seedTreasury(db, awx, awx);
      const out = await ingestDocument(db, deps, { bytes: await pdfOf(EN), filename: "en.pdf", source: "upload" }); if (out.kind !== "invoice") throw new Error(out.kind);
      const id = out.invoice.id, file = async () => { const f = await payApInvoice(db, awx, id, now()); if (f.kind !== "proposed") throw new Error(f.reason); return f.proposal.proposal_id; };
      const first = await file(); approveHere(db, first, now());
      const r = await executeInvoicePayment(db, awx, settle ? awx : null, first);
      const told = (held = false) => { const i = { ...publicInvoice(apInvoice(db, id)!), unsettled: [] } as { proposal_id: string | null }, p = i.proposal_id ? db.prepare("SELECT proposal_id AS id, status, terms_sha256 FROM proposals WHERE proposal_id = ?").get(i.proposal_id) : null; return en(i, transactionRegister(db).rows, { pr: p, held }); };
      await then({ db, awx, id, first, transfer: r.transfer.id, sync: () => syncPayments(db, { ...deps, rail: awx }), told, file });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };
  it("paid, and then sent back by the bank", () => run(true, async (w) => {
    await w.sync(); expect(w.told().p.steps.slice(0, 4)).toEqual(["done", "done", "done", "done"]);
    await w.awx.transitionTransfer(w.transfer, "FAILED"); checkEvent(w.db, "payout.transfer.failed", { id: w.transfer, status: "FAILED" }, new Date()); await w.sync();
    const got = w.told(); expect(apInvoice(w.db, w.id)!.status).toBe("needs_review");
    expect(got.p.steps.slice(0, 4)).toEqual(["done", "done", "done", "back"]); expect(got.says.paid).toMatch(/sent it back/); expect(Object.values(got.says).join(" ")).not.toMatch(NOTHING);
  }));
  it("sent, and refused before it was paid", () => run(false, async (w) => {
    await w.sync(); expect(w.told().p.steps.slice(2, 4)).toEqual(["done", "bank"]); expect(w.told(true).p.steps.slice(1, 4), "held meanwhile").toEqual(["held", "done", "bank"]);
    await w.awx.transitionTransfer(w.transfer, "FAILED"); await w.sync();
    expect(w.told().p.steps.slice(0, 4)).toEqual(["done", "done", "done", "failed"]);
  }));
  it("refused at the create, given back and filed again: the new request waits, with nothing of the old one", () => run(false, async (w) => {
    w.db.prepare("UPDATE transfers SET status = 'CANCELLED', transfer_id = NULL").run(); w.awx.transfers.length = 0; /* refused at the create: the bank holds nothing */ w.db.prepare("UPDATE proposals SET status = 'FAILED' WHERE proposal_id = ?").run(w.first); await w.sync();
    expect(apInvoice(w.db, w.id)!.status).toBe("ready"); expect(w.told().p.steps.join(" ")).toBe("done done next next next next");
    const second = await w.file(); expect(second).not.toBe(w.first); expect(transactionRegister(w.db).rows.some((r) => r.approval.proposal_id === w.first), "the old row is still in the register").toBe(true);
    const got = w.told(); expect(got.p.steps.join(" ")).toBe("done done wait next next next"); expect(Object.values(got.says).join(" ")).not.toMatch(SIGNED);
  }));
});

// ---- The review's probes: what the page and the list say, beside what the ledger holds ------------------------------------
describe("at the bank and you sign each need a record of their own", () => {
  const world = async () => {
    const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "thread-record-")), db = permitTypedApprovals(openDb(":memory:")), awx = new FakeAirwallex();
    let t = Date.now() - 60_000; const now = () => new Date(t += 1000);
    const deps: InboxDeps = { dir, now, reader: { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker };
    await seedTreasury(db, awx, awx);
    const add = async (text: string) => { const o = await ingestDocument(db, deps, { bytes: await pdfOf(text), filename: "a.pdf", source: "upload" }); if (o.kind !== "invoice") throw new Error(o.kind); return o.invoice.id; };
    const ask = async (id: string) => { const f = await payApInvoice(db, awx, id, now()); if (f.kind !== "proposed") throw new Error(f.reason); return f.proposal.proposal_id; };
    /** The invoice's page (the engine answered) and a list that got only the read model. */
    const look = (id: string) => { const i = { ...publicInvoice(apInvoice(db, id)!), unsettled: [] } as { proposal_id: string | null }, p = i.proposal_id ? db.prepare("SELECT proposal_id AS id, status, terms_sha256 FROM proposals WHERE proposal_id = ?").get(i.proposal_id) as { id: string } : null, note = p && signedNote(db, p.id), rows = transactionRegister(db).rows;
      return { page: en(i, rows, { pr: p && { ...p, ...(note ? { signed_note: note } : {}) } }), list: en(i, rows, {}) }; };
    return { dir, db, awx, now, add, ask, look, sync: () => syncPayments(db, { ...deps, rail: awx }), done: () => rmSync(dir, { recursive: true, force: true }) };
  };
  const signedOne = async (settle: boolean) => { const w = await world(), id = await w.add(EN), p = await w.ask(id); approveSigned(w.db, p, w.now()); const r = await executeInvoicePayment(w.db, w.awx, settle ? w.awx : null, p); return { ...w, id, p, transfer: r.transfer.id }; };
  const reminder = (w: { add(t: string): Promise<string> }) => w.add(`${EN}\nReminder: please pay`);

  it("returned, and the same invoice comes in again: the first keeps its own row, whichever invoice the register files it under", async () => {
    const w = await signedOne(true); try {
      await w.sync(); await w.awx.transitionTransfer(w.transfer, "FAILED"); checkEvent(w.db, "payout.transfer.failed", { id: w.transfer, status: "FAILED" }, new Date()); await w.sync();
      const second = await reminder(w); expect(transactionRegister(w.db).rows.find((r) => r.invoice && r.approval.proposal_id === w.p)!.invoice!.ap_id, "the payment stays with the invoice it was signed for").toBe(w.id);
      expect(w.look(w.id).page.p.steps.slice(2, 4)).toEqual(["done", "back"]);
      const copy = w.look(second).page; expect(copy.p.steps[3]).toBe("next"); expect(Object.values(copy.says).join(" ")).not.toMatch(SIGNED);
    } finally { w.done(); }
  });
  it("refused by the bank, and the same invoice comes in again", async () => {
    const w = await signedOne(false); try { await w.sync(); await w.awx.transitionTransfer(w.transfer, "FAILED"); await w.sync(); await reminder(w); expect(w.look(w.id).page.p.steps.slice(2, 4)).toEqual(["done", "failed"]); } finally { w.done(); }
  });
  it("sent, and the same invoice comes in again: at the bank on the page and in the list", async () => {
    const w = await signedOne(false); try { await reminder(w); const { page, list } = w.look(w.id); expect([page.p.steps[3], list.p.steps[3], list.word]).toEqual(["bank", "bank", "At the bank"]); } finally { w.done(); }
  });
  it("a lost answer is unknown on the page and in the list, also when the same invoice comes in again", async () => {
    const w = await world(); try {
      const id = await w.add(EN), p = await w.ask(id); approveSigned(w.db, p, w.now()); let sent = false;
      const rail = new Proxy(w.awx, { get: (t, k) => { const v = (t as unknown as Record<string | symbol, unknown>)[k]; if (k === "createTransfer") return async () => { sent = true; throw new Error("socket hang up"); }; return typeof v !== "function" ? v : async (...x: unknown[]) => { if (sent) throw new Error("timeout"); return (v as (...a: unknown[]) => unknown).apply(t, x); }; } });
      await expect(executeInvoicePayment(w.db, rail, null, p)).rejects.toThrow();
      expect(transactionRegister(w.db).rows.find((r) => r.invoice && r.approval.proposal_id === p)!.status).toBe("SUBMITTING");
      for (const again of [false, true]) { if (again) await reminder(w); const { page, list } = w.look(id); expect([page.p.steps[3], list.p.steps[3], list.word]).toEqual(["unknown", "unknown", "Unknown"]); expect(page.says.paid).toMatch(/Look at the bank before you pay/); }
    } finally { w.done(); }
  });
  it("a line of a signed batch never asks for a signature, and a signed batch that was cancelled is not told as if nobody had signed", async () => {
    const w = await world(); try {
      const bill = (no: string, net: string, vat: string, total: string) => EN.replace(/BTX-2026-21/g, no).replace("1,554.62", net).replace("295.38", vat).replace("1,850.00", total);
      const a = await w.add(bill("BTX-2026-31", "1,100.00", "209.00", "1,309.00")), b = await w.add(bill("BTX-2026-32", "1,480.00", "281.20", "1,761.20")); await payApInvoices(w.db, w.awx, [a, b], w.now());
      const batch = (w.db.prepare("SELECT proposal_id FROM proposals WHERE kind LIKE '%batch%'").get() as { proposal_id: string }).proposal_id; approveSigned(w.db, batch, w.now());
      const before = w.look(a); expect([before.page.p.steps[2], before.list.p.steps[2], before.list.word]).toEqual(["done", "unknown", "Unknown"]);
      expect(cancelApproved(w.db, batch, { by: "cfo", how: "test" }, w.now()).ok).toBe(true);
      const after = w.look(a).page; expect(after.p.steps[2]).toBe("unknown"); expect(Object.values(after.says).join(" ")).not.toMatch(/request to sign is over|nobody is asked/i);
    } finally { w.done(); }
  });
  it("what the engine refuses to have signed is held, with its reason, and asks for no signature", () => {
    for (const [flag, why] of [["copy_held", /same number and total/], ["supplier_collects", /collects this itself/], ["payee_frozen", /stopped payments to this supplier/]] as const) for (const l of ["en", "nl"] as const) {
      const got = L[l](inv("waiting_cfo", { proposal_id: "P-1" }), [], { pr: pr("PENDING_APPROVAL", false, { [flag]: true }) });
      expect(got.p.steps.slice(1, 3), flag).toEqual(["held", "next"]); if (l === "en") expect(got.says.checked).toMatch(why);
    }
  });
  it("where there is no engine, the first screen's own record says who decided: signed is signed, and what became of it is not guessed", () => {
    const at = (o: object) => en(inv("waiting_cfo", { proposal_id: "P-1" }), [], o);
    expect(at({ asks: true }).p.steps[2]).toBe("wait");
    expect([at({ stand: "signed" }).p.steps.slice(2, 4), at({ stand: "signed" }).word]).toEqual([["done", "unknown"], "Signed, on its way"]);
    expect(at({ stand: "alone" }).p.by).toBe("alone");
    for (const stand of ["running", "guard", "blocked", "unfinished"]) expect(at({ stand }).p.steps.slice(2, 4), stand).toEqual(["unknown", "unknown"]);
  });
  it("refused inside the bank after it was sent: unknown with its row, and also when the register could not be read", async () => {
    const w = await signedOne(false); try {
      await w.awx.transitionTransfer(w.transfer, "APPROVAL_REJECTED" as Parameters<typeof w.awx.transitionTransfer>[1]); await w.sync();
      const i = { ...publicInvoice(apInvoice(w.db, w.id)!), unsettled: [] }, p = { id: w.p, ...(w.db.prepare("SELECT status, terms_sha256 FROM proposals WHERE proposal_id = ?").get(w.p) as { status: string }), signed_note: signedNote(w.db, w.p) };
      expect([(i as { status: string }).status, p.status]).toEqual(["waiting_cfo", "EXECUTED"]);
      for (const rows of [transactionRegister(w.db).rows, []]) expect(en(i, rows, { pr: p }).p.steps.slice(2, 4)).toEqual(["done", "unknown"]);
    } finally { w.done(); }
  });
  it("a file for the company's own bank that was begun and never made is not at the bank", () => {
    for (const status of ["EXECUTING", "EXECUTED"]) expect(en(inv("waiting_cfo", { proposal_id: "P-1" }), [], { pr: pr(status, true, { kind: "bank_file_payment" }) }).p.steps.slice(2, 4), status).toEqual(["done", "unknown"]);
  });
  it("a payment somebody decided on never says in a word that it waits for a signature", () => {
    const at = (l: "en" | "nl", o: object, i = {}) => L[l](inv("waiting_cfo", { proposal_id: "P-1", status_words: "Waits for the CFO's Face ID", ...i }), [], o).word;
    expect([at("en", { pr: pr("APPROVED", true) }), at("nl", { pr: pr("APPROVED", true) })]).toEqual(["Signed", "Getekend"]);
    expect([at("en", { pr: pr("APPROVED", false) }), at("en", { stand: "alone" })]).toEqual(["Approval", "On its way"]);
  });
});
