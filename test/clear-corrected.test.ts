// A corrected invoice has a way to payment (22 Dec 2026; src/ap/correct.ts, src/lib/holdClear.ts, src/ap/holdClearance.ts):
// an owner compares each field with the document and says so with their passkey, and the payment then always waits for the
// CFO's own signature. Refusals first: an account that was blocked stays blocked while it is the one to be paid, whatever
// name stands above it; another correction, also one back to the same value, ends the clearing and every confirmation asked
// for before it; nothing that cannot be answered by looking is cleared beside it; it is never paid alone, by any path; one
// character changed after the reasons were shown is refused. Then the whole way: misread, corrected, cleared, signed, paid
// once. No network, test money.
import { runInNewContext } from "node:vm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { FIX_JS } from "../cloud/src/consoleFix.js";
import { correctionOf, correctionView } from "../src/ap/correct.js";
import { useDocStore } from "../src/ap/docStore.js";
import { holdAsked, standingClearance } from "../src/ap/holdClearance.js";
import { clearPossibleDuplicate, clearReasons, recheck } from "../src/ap/inbox.js";
import { payApInvoice, syncPayments } from "../src/ap/pay.js";
import { apInvoice } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { CLEARABLE_HOLDS, CLEARED_FINDING, holdWays, type HoldReason } from "../src/lib/holdClear.js";
import type { CorrectionFields } from "../src/lib/correctionFields.js";
import { approveWithinLimit } from "../src/policy/approvals.js";
import { cancelWindowOf } from "../src/policy/cooldown.js";
import { policyApprovalCheck } from "../src/policy/signedApproval.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";
import { onFile } from "./fakes/onFile.js";
import { pdfOf, scanPdf } from "./fakes/pdf.js";
import { addPerson, boundProof, ORIGIN, RP, signIn, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const PERSON = "u_owner1", NOTE = "compared it with the paper invoice", NEW = "Noordzee Drukkers B.V.";
/** Another supplier on file, with its account. */
const THEIRS = { name: "Waterland Verpakking B.V.", iban: "NL20INGB0001234567", bic: "INGBNL2A" };
const ON_FILE = "DE89370400440532013000", OTHER = "NL91ABNA0417164300", SAME_END = "NL30RABO0301234567";
/** EUR 119.00: within the limit to pay alone. */
const SMALL = EN.replace("1,554.62", "100.00").replace("295.38", "19.00").replace("1,850.00", "119.00");
const TYPED = { vendor: "Bergtex Textil GmbH", invoice_no: "BTX-P-9", issue_date: "2026-11-02", due_date: "2026-12-02", currency: "EUR", total: "119.00" };
interface F { code: string; level: string; detail: string; signals?: { code: string }[] }

async function engine(o: { alone?: boolean } = {}) {
  const db = openDb(":memory:"), docs = new Map<string, Buffer>();
  let broken = false;
  useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => (broken ? Buffer.from("no pdf at all") : docs.get(p)!) });
  const store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } }, bank = standInBank(store);
  const reader = { ask: async (_a: unknown, fallback: () => unknown) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) };
  const host = new EngineHost({
    db, reader, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)),
    rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Clear Co", lang: "en" }, vault: null, feed: null,
    ...(o.alone ? { aloneLimit: { currency: "EUR", amount: "500.00" } } : {}),
  } as never);
  await host.seed();
  onFile(db, THEIRS);
  return {
    db, host, bank, breaks: () => { broken = true; },
    upload: async (text: string) => (await host.upload({ bytes: await pdfOf(text), filename: "a.pdf" })).invoice!,
    scan: async () => (await host.upload({ bytes: await scanPdf(), filename: "photo.pdf" })).invoice!,
    fix: async (id: string, fields: CorrectionFields) => { const r = await host.correctInvoice({ person: PERSON, invoice_id: id, fields }); if (!r.ok) throw new Error(r.reason); return r.invoice; },
    clear: (id: string, sha = holdAsked(row(db, id)).hold_sha256) => clearReasons(db, {}, id, { by: PERSON, actor: "human", note: NOTE, hold_sha256: sha }),
  };
}
const row = (db: DB, id: string) => apInvoice(db, id)!;
const finding = (db: DB, id: string, code: string) => (row(db, id).findings as F[]).find((f) => f.code === code);
const held = (db: DB, id: string) => (row(db, id).findings as F[]).filter((f) => f.level !== "warn").map((f) => f.code).sort();
/** The invoice as if nobody could make out who sent it. */
const unnamed = (db: DB, id: string, over: Record<string, string> = {}) => {
  const reading = { ...row(db, id).reading, vendor: "", ...over };
  db.prepare("UPDATE ap_invoices SET vendor = '', reading_json = ? WHERE id = ?").run(JSON.stringify(reading), id);
};
/** An invoice with that account and its holder on the page. */
const printed = (s: { name: string; iban: string; bic: string }) => EN.replace("DE89 3704 0044 0532 0130 00", s.iban).replace("BIC: COBADEFFXXX", `Account holder: ${s.name}\nBIC: ${s.bic}`);
const sent = (db: DB) => (db.prepare("SELECT COUNT(*) AS n FROM transfers").get() as { n: number }).n;

describe("an account that was blocked stays blocked while it is the one to be paid", { timeout: 60_000 }, () => {
  const starts: [string, (e: Awaited<ReturnType<typeof engine>>) => Promise<string>, CorrectionFields][] = [
    ["typed over the one that was read", async (e) => (await e.upload(EN)).id, { iban: OTHER }],
    ["typed where none was read", async (e) => (await e.upload(EN.replace(/^IBAN.*\n/m, "").replace(/^BIC.*\n/m, ""))).id, { iban: OTHER }],
    ["typed for a photo nobody could read", async (e) => (await e.scan()).id, { ...TYPED, iban: OTHER }],
  ];
  it.each(starts)("%s: under every other supplier name, and never cleared", async (_what, start, fields) => {
    const e = await engine();
    const id = await start(e);
    await e.fix(id, fields);
    expect(finding(e.db, id, "possible_fraud")).toMatchObject({ level: "block" });
    for (const vendor of [NEW, "Zuiderkade Papier B.V.", "Bergtex Textil GmbH", NEW]) {
      await e.fix(id, { vendor });
      expect(row(e.db, id), vendor).toMatchObject({ vendor, status: "blocked" });
      expect(finding(e.db, id, "possible_fraud"), vendor).toMatchObject({ level: "block" });
    }
    // Nor by another field, another account in between, or a check of its own.
    await e.fix(id, { due_date: "2026-11-30" });
    await e.fix(id, { iban: "DE02120300000000202051" });
    await e.fix(id, { iban: OTHER });
    await recheck(e.db, {}, [id]);
    expect(row(e.db, id).status).toBe("blocked");
    await expect(e.clear(id)).rejects.toThrow(/called back on a number already on file/);
    expect(await e.host.addSupplier(id, { by: PERSON, how: "called them", address: { street: "Kade 1", city: "Delft", postcode: "2611 AA" } })).toMatchObject({ ok: false });
    expect(await e.host.propose(id)).toMatchObject({ ok: false });
  });

  it.each(starts)("%s: typing the account on file ends it", async (_what, start, fields) => {
    const e = await engine();
    const id = await start(e);
    await e.fix(id, fields);
    await e.fix(id, { vendor: NEW });
    await e.fix(id, { vendor: "Bergtex Textil GmbH", iban: ON_FILE });
    expect(finding(e.db, id, "possible_fraud")).toBeUndefined();
    expect(row(e.db, id).status).toBe("needs_review");
    expect((await e.clear(id)).cleared).toBe(true);
  });

  // Review of 22 Dec 2026, M1: in another currency nothing says how the account is paid, so nothing is checked about it.
  // On a readable invoice its own BIC line, of another bank than the typed account's, blocks as well: once more without one.
  const noBic: (typeof starts)[number] = ["typed over the one that was read, with no BIC line", async (e) => (await e.upload(EN.replace(/^BIC.*\n/m, ""))).id, { iban: OTHER }];
  it.each([...starts, noBic])("%s: another currency in between ends nothing", async (_what, start, fields) => {
    const e = await engine();
    const id = await start(e);
    await e.fix(id, { ...fields, vendor: "Bergtex Textil GmbH", iban: THEIRS.iban });
    expect(finding(e.db, id, "possible_fraud")).toMatchObject({ level: "block" });
    await e.fix(id, { currency: "JPY" });
    await e.fix(id, { vendor: THEIRS.name, currency: "EUR" });
    expect(finding(e.db, id, "possible_fraud")).toMatchObject({ level: "block" });
    await expect(e.clear(id)).rejects.toThrow(/called back on a number already on file/);
  });

  // M2: the document's own account, over a supplier that was not read, or is not on file.
  it.each([["not read", (t: string) => t.replace("Bergtex Textil GmbH\n", "").replace(/^Textilweg.*\n/m, "")], ["not on file", (t: string) => t.replaceAll("Bergtex Textil GmbH", NEW)]] as const)("the account the document asks for, its supplier %s: blocked under one supplier's name, it stays so under its owner's", async (_what, doc) => {
    const e = await engine();
    const { id, vendor } = await e.upload(doc(EN).replace("DE89 3704 0044 0532 0130 00", THEIRS.iban).replace("COBADEFFXXX", THEIRS.bic));
    e.db.prepare("UPDATE ap_invoices SET vendor = ?, reading_json = json_set(reading_json, '$.vendor', ?) WHERE id = ?").run(...(_what === "not read" ? ["", ""] : [vendor, vendor]), id);
    await recheck(e.db, {}, [id]);
    await e.fix(id, { vendor: "Bergtex Textil GmbH" });
    expect(finding(e.db, id, "possible_fraud")).toMatchObject({ level: "block" });
    await e.fix(id, { vendor: THEIRS.name });
    expect(finding(e.db, id, "possible_fraud")).toMatchObject({ level: "block" });
    await expect(e.clear(id)).rejects.toThrow(/called back on a number already on file/);
  });

  // M3: one UK account is one account, as a sort code with a number and as its IBAN.
  it("the account the document prints as a sort code and a number, typed as its IBAN, is still that account", async () => {
    const e = await engine();
    const UK = { name: "Harbour Rope Ltd", iban: "GB:202015:55555555", bic: "BUKBGB22" };
    onFile(e.db, UK);
    const { id } = await e.upload(EN.replaceAll("EUR", "GBP").replace(/^IBAN.*$/m, "Sort code: 20-20-15\nAccount number: 55555555").replace(/^BIC.*\n/m, ""));
    unnamed(e.db, id, { bank_country: "GB" });
    expect(row(e.db, id).reading).toMatchObject({ iban: "", account_number: "55555555", routing_type: "sort_code", routing_value: "202015", currency: "GBP" });
    await e.fix(id, { vendor: "Bergtex Textil GmbH" });
    expect(finding(e.db, id, "possible_fraud")).toMatchObject({ level: "block", signals: [expect.objectContaining({ code: "bank_details_changed" })] });
    await e.fix(id, { vendor: UK.name, iban: "GB33BUKB20201555555555" });
    expect(finding(e.db, id, "possible_fraud")).toMatchObject({ level: "block" });
    await expect(e.clear(id)).rejects.toThrow(/called back on a number already on file/);
  });

  // M4: only the printed holder told the two suppliers apart.
  it("a supplier that is not on file over an account with another holder printed: blocked, and still so under the holder's name", async () => {
    const e = await engine();
    const { id } = await e.upload(printed(THEIRS));
    unnamed(e.db, id);
    await e.fix(id, { vendor: NEW });
    expect(finding(e.db, id, "possible_fraud")!.signals!.map((x) => x.code)).toEqual(["account_name_mismatch"]);
    await e.fix(id, { vendor: THEIRS.name });
    expect(finding(e.db, id, "possible_fraud")).toMatchObject({ level: "block" });
    await expect(e.clear(id)).rejects.toThrow(/called back on a number already on file/);
  });

  it("the supplier's own name typed wrong, with it printed as the holder, then right: that block ends", async () => {
    const e = await engine();
    const { id } = await e.upload(printed({ name: "Bergtex Textil GmbH", iban: ON_FILE, bic: "COBADEFFXXX" }));
    unnamed(e.db, id);
    await e.fix(id, { vendor: "Bergtex Textll GmbH" });
    expect(finding(e.db, id, "possible_fraud")!.signals!.map((x) => x.code)).toContain("lookalike_vendor");
    await e.fix(id, { vendor: "Bergtex Textil GmbH" });
    expect(finding(e.db, id, "possible_fraud")).toBeUndefined();
    expect((await e.clear(id)).cleared).toBe(true);
  });

  it("a document that could not be checked for want of a currency: its own supplier's name over that account still counts once there is one", async () => {
    const e = await engine();
    const { id } = await e.upload(EN.replace("DE89 3704 0044 0532 0130 00", THEIRS.iban).replace("COBADEFFXXX", THEIRS.bic));
    e.db.prepare("UPDATE ap_invoices SET currency = 'JPY', reading_json = json_set(reading_json, '$.currency', 'JPY') WHERE id = ?").run(id);
    await recheck(e.db, {}, [id]);
    expect(finding(e.db, id, "possible_fraud")).toBeUndefined();
    await e.fix(id, { currency: "EUR", vendor: THEIRS.name });
    expect(finding(e.db, id, "possible_fraud")).toMatchObject({ level: "block" });
    await expect(e.clear(id)).rejects.toThrow(/called back on a number already on file/);
  });

  it("a document that cannot be read at this check is not checked on an empty text: nothing it was held for ends", async () => {
    const e = await engine();
    // The holder on the page is another one than the supplier: only the document's own words say so.
    const { id } = await e.upload(EN.replace("BIC: COBADEFFXXX", "Account holder: Jan Willem Pietersen\nBIC: COBADEFFXXX"));
    expect(finding(e.db, id, "possible_fraud")).toMatchObject({ level: "block" });
    await e.fix(id, { due_date: "2026-11-30" });
    expect(row(e.db, id).status).toBe("blocked");
    e.breaks();
    await e.fix(id, { due_date: "2026-12-01" });
    await recheck(e.db, {}, [id]);
    expect(finding(e.db, id, "possible_fraud")).toMatchObject({ level: "block" });
    await expect(e.clear(id)).rejects.toThrow(/called back/);
  });

  it("two accounts that end in the same four characters are told apart in words, in English and in Dutch; one typed back is not", async () => {
    const e = await engine();
    const { id } = await e.upload(EN.replace("DE89 3704 0044 0532 0130 00", "NL20 INGB 0001 2345 67").replace("COBADEFFXXX", "INGBNL2A"));
    await e.fix(id, { iban: SAME_END });
    expect(correctionView(correctionOf(e.db, id)!).fields.filter((f) => f.field === "iban")).toEqual([{ field: "iban", read: "…4567", now: "…4567 (differs earlier in the number)" }]);
    expect(finding(e.db, id, "corrected")!.detail).toContain("account: read \u201c…4567\u201d, now \u201c…4567 (differs earlier in the number)\u201d");
    const page = (NL: boolean) => runInNewContext(`${FIX_JS};fxVal("iban", "…4567 (differs earlier in the number)")`, { document: {}, location: { hash: "" }, NL }) as string;
    expect([page(false), page(true)]).toEqual(["…4567 (differs earlier in the number)", "…4567 (verschilt eerder in het nummer)"]);
    await e.fix(id, { iban: "NL20INGB0001234567" });
    expect(correctionView(correctionOf(e.db, id)!).fields.filter((f) => f.field === "iban")).toEqual([{ field: "iban", read: "…4567", now: "…4567" }]);
  });

  it("a supplier's name typed wrong over its own account, then right: only the name was wrong, so that block ends", async () => {
    const e = await engine();
    const { id } = await e.upload(EN);
    await e.fix(id, { vendor: "Bergtex Textll GmbH" });
    expect(finding(e.db, id, "possible_fraud")).toMatchObject({ level: "block" });
    await e.fix(id, { vendor: "Bergtex Textil GmbH" });
    expect(finding(e.db, id, "possible_fraud")).toBeUndefined();
  });
});

describe("a clearing covers the one correction it was given for", { timeout: 60_000 }, () => {
  it("another correction ends it, and so does the same value typed away and back", async () => {
    const e = await engine();
    const { id } = await e.upload(EN);
    await e.fix(id, { due_date: "2026-11-30" });
    const first = holdAsked(row(e.db, id));
    expect((await e.clear(id)).invoice.status).toBe("ready");
    expect(finding(e.db, id, "corrected")).toMatchObject({ level: "warn" });
    await e.fix(id, { due_date: "2026-12-01" });
    expect(row(e.db, id).status).toBe("needs_review");
    expect(standingClearance(e.db, { id })).toBeNull();
    await e.fix(id, { due_date: "2026-11-30" });
    // The invoice reads as it did when they looked, and still they are asked again.
    const now = holdAsked(row(e.db, id));
    expect(now.content_sha256).toBe(first.content_sha256);
    expect(now.hold_sha256).not.toBe(first.hold_sha256);
    expect([row(e.db, id).status, held(e.db, id)]).toEqual(["needs_review", ["corrected"]]);
    await expect(e.clear(id, first.hold_sha256)).rejects.toThrow(/changed since you were asked/);
    await recheck(e.db, {}, [id]);
    expect(row(e.db, id).status).toBe("needs_review");
    await expect(payApInvoice(e.db, e.bank, id)).rejects.toThrow(/not ready to pay/);
  });

  it("one character changed after the reasons were read is refused, in what was read or in what it is now", async () => {
    const e = await engine();
    const { id } = await e.upload(EN);
    await e.fix(id, { due_date: "2026-11-30", reference: "Order 4711" });
    const asked = holdAsked(row(e.db, id));
    const text = asked.reasons.find((r) => r.code === "corrected")!.detail;
    // Each field on the page is in the words that are signed, and no other one.
    const { fields } = e.host.invoice(id)!.fix!;
    expect([...text.matchAll(/: read (\u201c[^\u201d]*\u201d|nothing), now (\u201c[^\u201d]*\u201d|nothing)/g)].map((m) => [m[1], m[2]]))
      .toEqual(fields.map((f) => [f.read, f.now].map((x) => (x ? `\u201c${x}\u201d` : "nothing"))));
    const { fxSigned } = runInNewContext(`${FIX_JS};({fxSigned})`, { document: {}, location: { hash: "" }, NL: false }) as { fxSigned(s: string): { fields: unknown } };
    expect(JSON.parse(JSON.stringify(fxSigned(text).fields))).toEqual(fields);
    const before = e.db.prepare("SELECT findings_json, reading_json FROM ap_invoices WHERE id = ?").get(id) as { findings_json: string; reading_json: string };
    for (const [col, was, is] of [["findings_json", "Order 4711", "Order 4712"], ["findings_json", "read \u201cBTX-2026-21\u201d", "read \u201cBTX-2026-2l\u201d"], ["reading_json", ON_FILE, `${ON_FILE.slice(0, -5)}2${ON_FILE.slice(-4)}`]] as const) {
      expect(before[col], is).toContain(was);
      e.db.prepare(`UPDATE ap_invoices SET ${col} = ? WHERE id = ?`).run(before[col].replace(was, is), id);
      await expect(e.clear(id, asked.hold_sha256), is).rejects.toThrow(/changed since you were asked/);
      e.db.prepare(`UPDATE ap_invoices SET ${col} = ? WHERE id = ?`).run(before[col], id);
    }
    expect((await e.clear(id, asked.hold_sha256)).cleared).toBe(true);
  });

  it("never beside a reason that looking cannot answer", async () => {
    expect(CLEARABLE_HOLDS.has("corrected")).toBe(true);
    const f = (code: string, level = "review", more: object = {}) => ({ code, level, detail: code, ...more });
    for (const [other, next] of [[f("possible_fraud", "block"), "callback"], [f("bank_details_changed"), "callback"], [f("duplicate", "block"), "reject"], [f("sum_mismatch", "block"), "reject"], [f("possible_duplicate", "review", { twin_of: "AP-1", other_supplier: true }), "compare"], [f("possible_duplicate"), "reject"], [f("credit_note"), "reject"], [f("a_new_reason"), "reject"]] as const) {
      expect(holdWays([f("corrected"), other]), other.code).toMatchObject({ clear: false, because: other.code, next });
      expect(holdWays([other, f("corrected")]), other.code).toMatchObject({ clear: false });
    }
    const e = await engine();
    await e.upload(EN);
    const { id } = await e.upload(`${EN}\nSecond print`);
    await e.fix(id, { due_date: "2026-11-30" });
    expect(held(e.db, id)).toContain("duplicate");
    await expect(e.clear(id)).rejects.toThrow(/cannot be answered by looking at it/);
    expect(row(e.db, id).status).toBe("blocked");
  });

  it("an account of a supplier not on file: cleared, it still waits for the call-back and the CFO's word on the account", async () => {
    const e = await engine();
    const { id } = await e.upload(EN.replaceAll("Bergtex Textil GmbH", NEW).replace(/^IBAN.*\n/m, "").replace(/^BIC.*\n/m, ""));
    await e.fix(id, { iban: OTHER });
    const c = await e.clear(id);
    expect([c.cleared, c.invoice.status]).toEqual([true, "needs_vendor"]);
    expect(await e.host.propose(id)).toMatchObject({ ok: false });
    expect(sent(e.db)).toBe(0);
  });
});

describe("a cleared corrected invoice is never paid alone", { timeout: 60_000 }, () => {
  it("within the limit, it is filed for the CFO", async () => {
    const e = await engine({ alone: true });
    const { id } = await e.upload(SMALL);
    await e.fix(id, { due_date: "2026-11-30" });
    expect((await e.clear(id)).invoice.status).toBe("ready");
    const r = await e.host.propose(id);
    expect(r).toMatchObject({ ok: true, proposal: { status: "PENDING_APPROVAL" }, alone_declined: { by: "code" } });
    expect(sent(e.db)).toBe(0);
  });

  it("the one gate every agent path goes through refuses it by its terms, whatever the invoice's findings say, and so does execution", async () => {
    const e = await engine({ alone: true });
    const { id } = await e.upload(SMALL);
    await e.fix(id, { due_date: "2026-11-30" });
    await e.clear(id);
    // The findings gone: an autopilot, an early payer, a task mandate or a batch would find nothing on the invoice.
    e.db.prepare("UPDATE ap_invoices SET findings_json = '[]' WHERE id = ?").run(id);
    const r = await e.host.propose(id);
    if (!r.ok) throw new Error(r.reason);
    expect(r.proposal.status).toBe("PENDING_APPROVAL");
    const no = /a person corrected this invoice, so the CFO signs it/;
    expect(approveWithinLimit(e.db, { proposalId: r.proposal.id, limit: { currency: "EUR", amount: "500.00" }, rule: "test", agent: "payer" })).toMatchObject({ ok: false, reason: expect.stringMatching(no) });
    const p = e.db.prepare("SELECT terms_sha256 AS h FROM proposals WHERE proposal_id = ?").get(r.proposal.id) as { h: string };
    e.db.prepare("INSERT INTO approvals (proposal_id, decision, approver, method, approved_sha256, typed_prefix, created_at) VALUES (?, 'APPROVED', 'policy', 'policy', ?, '', '2026-12-22T00:00:00Z')").run(r.proposal.id, p.h);
    expect(policyApprovalCheck(e.db, r.proposal.id, { signature: false })).toMatchObject({ ok: false, reason: expect.stringMatching(no) });
    expect(sent(e.db)).toBe(0);
  });
});

describe("the invoice it was compared with, already before the CFO", { timeout: 60_000 }, () => {
  it.each(["their passkey", "their word on the pair"])("%s ended: once its request runs out it is checked again, never ready on the old word", async (how) => {
    const e = await engine();
    const a = await e.upload(EN), b = await e.upload(EN.replaceAll("BTX-2026-21", "BTX-2026-40"));
    if (how === "their passkey") await e.clear(b.id);
    else await clearPossibleDuplicate(e.db, {}, b.id, { by: PERSON, actor: "human", note: NOTE, twins: [a.id] });
    const r = await e.host.propose(b.id);
    if (!r.ok) throw new Error(r.reason);
    await e.fix(a.id, { due_date: "2026-11-30" });
    // What is being signed is left as it is; its time runs out.
    expect(row(e.db, b.id).status).toBe("waiting_cfo");
    const late = new Date(Date.parse((e.db.prepare("SELECT expires_at AS t FROM proposals WHERE proposal_id = ?").get(r.proposal.id) as { t: string }).t) + 1000);
    const [next] = await syncPayments(e.db, { now: () => late, bills: null });
    expect(next).toMatchObject({ id: b.id, status: "needs_review", proposal_id: null });
    expect(finding(e.db, b.id, "possible_duplicate")).toMatchObject({ level: "review", twin_of: a.id });
    const to = (e.db.prepare("SELECT json_extract(payload_json, '$.to') AS s FROM audit_log WHERE event = 'ap.status' AND subject = ? ORDER BY seq").all(b.id) as { s: string }[]).map((x) => x.s);
    // It was ready before its request; what came after is read out of the same rows.
    expect(to).toContain("ready");
    expect(to.slice(to.lastIndexOf("waiting_cfo") + 1)).toEqual(["needs_review"]);
    expect(await e.host.propose(b.id)).toMatchObject({ ok: false });
  });

  it("nobody corrected the other one: ready again as before", async () => {
    const e = await engine();
    await e.upload(EN);
    const b = await e.upload(EN.replaceAll("BTX-2026-21", "BTX-2026-40"));
    await e.clear(b.id);
    const r = await e.host.propose(b.id);
    if (!r.ok) throw new Error(r.reason);
    const [next] = await syncPayments(e.db, { now: () => new Date(Date.now() + 400 * 86_400_000), bills: null });
    expect(next).toMatchObject({ id: b.id, status: "ready" });
  });
});

describe("through Purser Cloud, with everybody's own passkey", { timeout: 120_000 }, () => {
  const ledgers = new Map<string, DB>();
  let c: TestCloud, A: TestTenant, clerk: TestPerson, phone: FakeAuthenticator, counter = 0;
  const db = () => ledgers.get(A.id)!;
  const start = async (slug: string, o: object) => {
    A = await c.tenant(slug, o); clerk = await addPerson(c, slug, A.session, "clerk", "Carl Clerk"); phone = new FakeAuthenticator("platform"); counter = 0;
    const s = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
    expect((await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
  };
  beforeAll(() => { c = testCloud({ engine: true, secureDefaults: true, onLedger: (t, l) => { ledgers.set(t, l); } }); });
  afterAll(() => { vi.useRealTimers(); c.close(); });
  const post = (path: string, body: object, key = A.session) => c.req("POST", path, { key, body });
  const correct = (id: string, body: object) => post(`/v1/engine/invoices/${id}/correction`, body, clerk.session);
  const prove = (id: string) => boundProof(c, A.session, A.ownerPasskey, { action: "clear_hold", target: id, text: NOTE });
  const clear = (id: string, proof: object, key = A.session) => post(`/v1/engine/invoices/${id}/hold-cleared`, { note: NOTE, ...proof }, key);
  interface Proposal { id: string; status: string; terms_sha256: string; challenge: string; facts: [string, string][]; warnings: string[] }
  const sign = (p: Proposal, challenge = p.challenge) => post(`/v1/engine/proposals/${p.id}/approve`, { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) });

  it("misread, corrected by the clerk, cleared by the owner, signed by the CFO, paid once", async () => {
    await start("northwind", {});
    const up = await post("/v1/engine/documents", { filename: "bill.pdf", base64: Buffer.from(await pdfOf(SMALL)).toString("base64") });
    const id = (up.json.invoice as { id: string }).id;
    // The mistake of a reader: EUR 1,190.00 where the document says EUR 119.00.
    db().prepare("UPDATE ap_invoices SET total = '1190.00', reading_json = json_set(reading_json, '$.total', '1190.00') WHERE id = ?").run(id);
    expect((await correct(id, { total: "119.00" })).json.invoice).toMatchObject({ status: "needs_review", payable: false, hold: { clear: true } });
    expect((await post(`/v1/engine/invoices/${id}/pay`, {})).status).toBe(409);
    // Not the clerk who typed it, not a key, and not without the passkey.
    for (const key of [clerk.session, A.key]) expect((await post("/v1/engine/hold-actions/challenge", { action: "clear_hold", target: id, text: NOTE }, key)).status).toBe(403);
    expect((await clear(id, {})).status).toBe(400);
    // Asked, then typed away and back by the clerk: the confirmation the owner has open is for an invoice that is not this one any more.
    const old = await prove(id);
    await correct(id, { total: "1190.00" });
    await correct(id, { total: "119.00" });
    expect((await clear(id, old)).status).toBe(403);
    const asked = await post("/v1/engine/hold-actions/challenge", { action: "clear_hold", target: id, text: NOTE });
    expect((asked.json.reasons as HoldReason[]).map((r) => r.detail).join()).toContain("total: read \u201c1190.00\u201d, now \u201c119.00\u201d (3 corrections)");
    const cleared = await clear(id, await prove(id));
    expect(cleared.status, JSON.stringify(cleared.json)).toBe(200);
    expect(cleared.json.invoice).toMatchObject({ status: "ready", payable: true, proposal: null });
    const paid = await post(`/v1/engine/invoices/${id}/pay`, {});
    expect(paid.status, JSON.stringify(paid.json)).toBe(200);
    const p = paid.json.proposal as Proposal;
    expect(p.status).toBe("PENDING_APPROVAL");
    expect(p.facts).toContainEqual(["Door een persoon aangepast: totaal", "\u201c119.00\u201d; Purser las \u201c1190.00\u201d"]);
    expect(sent(db())).toBe(0);
    // Signed over anything else: refused. Signed over these terms: it waits its window, and goes out once.
    expect((await sign(p, Buffer.alloc(32, 7).toString("base64url"))).json.status).not.toBe("approved");
    expect(db().prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(p.id)).toEqual({ status: "PENDING_APPROVAL" });
    expect(sent(db())).toBe(0);
    const signed = await sign(p);
    expect(signed.json, JSON.stringify(signed.json)).toMatchObject({ status: "approved", settled: null, cooldown_until: expect.any(String) });
    expect((await correct(id, { total: "118.00" })).status).toBe(409);
    const again = () => c.req("POST", `/v1/engine/proposals/${p.id}/retry`, { key: A.session });
    expect((await again()).status).toBe(409);
    expect(sent(db())).toBe(0);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 11 * 60_000 });
    c.clock.now = new Date(c.clock.now.getTime() + 11 * 60_000);
    A.session = await signIn(c, "northwind", A.ownerPasskey);
    // The confirmation of what was signed reached nobody here (no alert target): a person releases it, with their passkey.
    expect((await again()).status).toBe(409);
    expect(sent(db())).toBe(0);
    const released = await c.req("POST", `/v1/engine/proposals/${p.id}/release`, { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: {} });
    expect(released.status, JSON.stringify(released.json)).toBe(200);
    await again();
    expect((await post(`/v1/engine/invoices/${id}/pay`, {})).status).toBe(409);
    expect(db().prepare("SELECT amount, currency, status FROM transfers").all()).toEqual([{ amount: "119.00", currency: "EUR", status: "PAID" }]);
  });

  it("a practice invoice a person corrected and cleared keeps the cancel window: it never goes out at once", async () => {
    await start("veldhoven-bikes", { pilot: true });
    expect((await post("/v1/sandbox/generate", { pack: "mixed", n: 10 })).status).toBe(201);
    const items = (await c.req("GET", "/v1/engine/invoices", { key: A.session })).json.items as { id: string; status: string; currency: string; total: string; due_date: string }[];
    const inv = items.filter((i) => i.status === "ready" && i.currency === "EUR").sort((x, y) => Number(x.total) - Number(y.total))[0]!;
    // Typed away and back: every value is again what Purser printed, and still a person was in it.
    await correct(inv.id, { due_date: "2027-03-01" });
    expect((await correct(inv.id, { due_date: inv.due_date })).status).toBe(200);
    expect((await clear(inv.id, await prove(inv.id))).json.invoice).toMatchObject({ status: "ready" });
    const p = (await post(`/v1/engine/invoices/${inv.id}/pay`, {})).json.proposal as Proposal & { practice_now?: true };
    expect(p.practice_now).toBeUndefined();
    const signed = await sign(p);
    expect(signed.json, JSON.stringify(signed.json)).toMatchObject({ status: "approved", settled: null, cooldown_until: expect.any(String) });
    expect(cancelWindowOf(db(), p.id)).toMatchObject({ minutes: 10 });
    expect(sent(db())).toBe(0);
  });
});
