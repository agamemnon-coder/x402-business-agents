// A new supplier's verification and a supplier's denial (round 7, docs/security/fraud-defense.md "7. The verification
// step and a supplier's denial"; src/ap/vendors.ts recordPayeeAddVerification, proposePayeeAdd, executePayeeAdd).
// Refusals first: a verification naming the number the invoice's own text carries (a scan's transcription) is refused,
// audited and nothing recorded; a denial on the supplier's known contact for the account refuses the proposal; and a
// denial recorded after the CFO signed refuses the execution, nothing added at Airwallex, the supplier not on file.
// Then a verification on the company's own records lets the new supplier be added as before.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { seedTreasury } from "../src/agents/euroBill.js";
import { ingestDocument, type InboxDeps } from "../src/ap/inbox.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoice } from "../src/ap/store.js";
import { checkThenProposePayeeAdd, executePayeeAdd, recordPayeeAddVerification, requestPayeeAdd, requestPayeeAddForInvoice } from "../src/ap/vendors.js";
import { MANUFACTURER } from "../src/agents/euroBill.js";
import { openDb, type DB } from "../src/db/open.js";
import { addSupplierContact, deniedByAnother, openCallbackTask, recordCallbackOutcome, statementToSign, textOfSource, type CallbackOutcome } from "../src/policy/callbackVerify.js";
import { DE } from "./fakes/apInvoices.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { pdfOf } from "./fakes/pdf.js";
import { standInBank } from "./support/standInBank.js";
import { approveSigned, TEST_ORIGIN, TEST_RP, testPasskey } from "./support/signedApproval.js";

const now = new Date();
const BEFORE = new Date(now.getTime() - 30 * 86_400_000);
const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
const ADDRESS = { street: "Hafenstraße 9", city: "Hamburg", postcode: "20457" };
const VENDOR = "Lagerhaus Nord GmbH";
const IBAN = "DE75512108001245126199";
const SCAN_PHONE = "+49 40 5550 7788";
const KNOWN_PHONE = "+49 40 3011 2200";
const HOW = `called Lagerhaus Nord on ${KNOWN_PHONE} from our 2025 framework contract; their accounts team confirmed the IBAN`;
let counter = 0;

let dir: string;
let db: DB;
let awx: FakeAirwallex;
let deps: InboxDeps;
beforeEach(async () => {
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "payee-add-verif-"));
  db = openDb(":memory:");
  awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  deps = { dir, reader: parserOnly, now: () => now };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** The new supplier's invoice, with a scan transcription that prints a number "for questions". */
async function requested(): Promise<{ invoiceId: string; addId: string }> {
  const out = await ingestDocument(db, deps, { bytes: await pdfOf(DE), filename: "invoice.pdf", source: "upload" });
  if (out.kind !== "invoice") throw new Error(out.kind);
  const inv = out.invoice;
  db.prepare("INSERT INTO ap_scan_readings (invoice_id, doc_sha256, agreed, differ_json, boxes_json, readings, model, read_at, transcription) VALUES (?, ?, 1, '[]', '[]', 2, 'test', ?, ?)")
    .run(inv.id, inv.doc_sha256, now.toISOString(), `${DE}\nFragen zur Bankverbindung? Tel. ${SCAN_PHONE}`);
  return { invoiceId: inv.id, addId: requestPayeeAddForInvoice(db, inv.id, "treasury", now).add_id };
}
const addRow = (id: string) => db.prepare("SELECT status, verification_json FROM payee_adds WHERE add_id = ?").get(id) as { status: string; verification_json: string | null };
/** The CFO's passkey over the exact terms (a person's passkey is enrolled for the call-back, so no CLI approval stands). */
const approve = (id: string) => { approveSigned(db, id, now); };
/** The supplier, on its known number, says the account is not its own, signed with a person's passkey. */
function deny(addId: string, invoiceId: string, outcome: CallbackOutcome = "DENIED_BY_SUPPLIER"): void {
  addSupplierContact(db, { vendor: VENDOR, kind: "phone", value: KNOWN_PHONE, source: "contract" }, "human", BEFORE);
  const requestedAt = (db.prepare("SELECT created_at FROM payee_adds WHERE add_id = ?").get(addId) as { created_at: string }).created_at;
  const t = openCallbackTask(db, { vendor: VENDOR, accountSha256: ibanSha(IBAN), accountLast4: IBAN.slice(-4), changeRef: addId, requestedAt, source: invoiceId, arrivedWith: textOfSource(db, invoiceId) }, "treasury", now);
  const auth = testPasskey(db, "max", now);
  const s = statementToSign(db, t.task_id, outcome, now);
  recordCallbackOutcome(db, { taskId: t.task_id, outcome, recordedAt: now.toISOString(), response: auth.sign({ challenge: s.challenge, origin: TEST_ORIGIN, rpId: TEST_RP, counter: ++counter }) }, "human", now);
}

describe("a new supplier's verification", () => {
  it("is refused when it names the number the invoice's own text carries; nothing is recorded and the refusal is audited", async () => {
    const { addId } = await requested();
    expect(() => recordPayeeAddVerification(db, addId, { by: "the CFO", how: `called ${SCAN_PHONE.replace(/ /g, "")} as printed, they confirmed the IBAN`, actor: "human", address: ADDRESS }, now))
      .toThrow(/^the number ending 7788 in your verification appears in the document the change came with \(AP-\d+\)/);
    expect(addRow(addId)).toEqual({ status: "REQUESTED", verification_json: null });
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'payee.add_verification_refused'").get()).toEqual({ n: 1 });
  });

  it("stands on the company's own records, and the supplier is added as before", async () => {
    const { addId } = await requested();
    recordPayeeAddVerification(db, addId, { by: "the CFO", how: HOW, actor: "human", address: ADDRESS }, now);
    const p = await checkThenProposePayeeAdd(db, standInBank(), addId, "treasury", now);
    approve(p.proposal_id);
    await executePayeeAdd(db, awx, p.proposal_id, { now: () => now }, now);
    expect(db.prepare("SELECT status FROM beneficiaries WHERE name = ?").get(VENDOR)).toEqual({ status: "ACTIVE" });
  });
});

describe("a bill the Checker (Claude) held before its supplier was added", () => {
  const says = (action: string) => ({ beta: { messages: { create: async () => ({ content: [{ type: "tool_use", id: "t1", name: "decide", input: { action, reason: "It does not fit what this supplier sells.", findings: action === "hold" ? ["other"] : [] } }], stop_reason: "tool_use", model: "claude-haiku-5-5", usage: { input_tokens: 1, output_tokens: 1 }, _request_id: "req_1" }) } } }) as unknown as Anthropic;
  it.each([["asked again because of that, it says fine: its word ends, with a note", true, false], ["not asked, as in Purser Cloud: its word stands", false, true]])("%s", async (_what, agents, stands) => {
    deps = { ...deps, agents: true, claude: says("hold"), coder: null };
    const { addId, invoiceId } = await requested();
    recordPayeeAddVerification(db, addId, { by: "the CFO", how: HOW, actor: "human", address: ADDRESS }, now);
    const p = await checkThenProposePayeeAdd(db, standInBank(), addId, "treasury", now);
    approve(p.proposal_id);
    vi.stubEnv("KIT11_AP_AGENTS", agents ? "on" : "");
    try { await executePayeeAdd(db, awx, p.proposal_id, { now: () => now, claude: says("ask_cfo") }, now); } finally { vi.unstubAllEnvs(); }
    const codes = apInvoice(db, invoiceId)!.findings.map((f) => `${f.code}:${f.level}`);
    expect([codes.includes("checker_hold:review"), codes.includes("checker_word_ended:warn")]).toEqual([stands, !stands]);
  });
});

describe("a supplier's denial of a new supplier's account", () => {
  it("refuses the proposal: nothing is filed for the CFO", async () => {
    const { addId, invoiceId } = await requested();
    recordPayeeAddVerification(db, addId, { by: "the CFO", how: HOW, actor: "human", address: ADDRESS }, now);
    deny(addId, invoiceId);
    await expect(checkThenProposePayeeAdd(db, standInBank(), addId, "treasury", now)).rejects.toThrow(`${VENDOR} answered DENIED_BY_SUPPLIER on its known contact (CB-0001) for the account …6199: the change is not the supplier's; nothing is proposed or changed`);
    expect(db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE kind = 'payee_add'").get()).toEqual({ n: 0 });
  });

  /** The same account under a new name: its invoice, and the request to add that supplier, verified by a person. */
  async function secondName(vendor = "Speicher Sued GmbH") {
    const out = await ingestDocument(db, deps, { bytes: await pdfOf(DE.replaceAll(VENDOR, vendor).replace(/2026-(\d+)/, "2026-9$1")), filename: "second.pdf", source: "upload" });
    if (out.kind !== "invoice") throw new Error(out.kind);
    expect(out.invoice.reading).toMatchObject({ vendor, iban: IBAN });
    return out.invoice;
  }
  const verify = (id: string, vendor: string) => recordPayeeAddVerification(db, id, { by: "the CFO", how: `called ${vendor} on +49 40 9988 1100 from our 2025 framework contract; they confirmed the IBAN`, actor: "human", address: ADDRESS }, now);

  it("follows the account to another supplier's name: the invoice is held, and neither proposal nor execution puts it on file", async () => {
    const { addId, invoiceId } = await requested();
    deny(addId, invoiceId);
    const inv = await secondName();
    expect(inv.status).toBe("needs_review");
    expect(inv.findings).toContainEqual(expect.objectContaining({ code: "account_denied", level: "review", detail: expect.stringContaining(`denied by ${VENDOR} in call-back CB-0001`) as string }));
    const id = requestPayeeAdd(db, { vendor: "Speicher Sued GmbH", iban: IBAN, bic: "SOGEDEFFXXX", source: null }, "treasury", now).add_id;
    verify(id, "Speicher Sued");
    await expect(checkThenProposePayeeAdd(db, standInBank(), id, "treasury", now)).rejects.toThrow(`this account was denied by ${VENDOR} in call-back CB-0001`);
    expect(db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE kind = 'payee_add'").get()).toEqual({ n: 0 });
  });

  it("recorded after the CFO signed the other name: nothing is added at Airwallex", async () => {
    const { addId, invoiceId } = await requested();
    const id = requestPayeeAdd(db, { vendor: "Speicher Sued GmbH", iban: IBAN, bic: "SOGEDEFFXXX", source: null }, "treasury", now).add_id;
    verify(id, "Speicher Sued");
    const p = await checkThenProposePayeeAdd(db, standInBank(), id, "treasury", now);
    approve(p.proposal_id);
    deny(addId, invoiceId);
    await expect(executePayeeAdd(db, awx, p.proposal_id, { now: () => now }, now)).rejects.toThrow(`this account was denied by ${VENDOR} in call-back CB-0001`);
    expect(db.prepare("SELECT 1 FROM beneficiaries WHERE name = 'Speicher Sued GmbH'").get()).toBeUndefined();
  });

  it("a ledger that never had a call-back files the invoice; one whose call-backs cannot be read adds no payee", async () => {
    const none = () => expect(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'callback_tasks'").get()).toBeUndefined();
    none();
    expect(deniedByAnother(db, "Speicher Sued GmbH", ibanSha(IBAN))).toBeNull();
    none();
    const { addId, invoiceId } = await requested();
    deny(addId, invoiceId);
    const id = requestPayeeAdd(db, { vendor: "Speicher Sued GmbH", iban: IBAN, bic: "SOGEDEFFXXX", source: null }, "treasury", now).add_id;
    verify(id, "Speicher Sued");
    db.exec("ALTER TABLE callback_tasks RENAME COLUMN recorded_at TO unreadable");
    expect(() => deniedByAnother(db, "Speicher Sued GmbH", ibanSha(IBAN))).toThrow(/no such column/);
    await expect(checkThenProposePayeeAdd(db, standInBank(), id, "treasury", now)).rejects.toThrow();
    expect(db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE kind = 'payee_add'").get()).toEqual({ n: 0 });
  });

  it("\"the details differ\" stays with its own supplier: another name is not held by it", async () => {
    const { addId, invoiceId } = await requested();
    deny(addId, invoiceId, "DETAILS_DIFFER");
    expect((await secondName()).findings.map((f) => f.code)).not.toContain("account_denied");
    const id = requestPayeeAdd(db, { vendor: "Speicher Sued GmbH", iban: IBAN, bic: "SOGEDEFFXXX", source: null }, "treasury", now).add_id;
    verify(id, "Speicher Sued");
    expect((await checkThenProposePayeeAdd(db, standInBank(), id, "treasury", now)).kind).toBe("payee_add");
  });

  it("refuses the execution when recorded after the CFO signed: nothing is added at Airwallex, the supplier is not on file", async () => {
    const { addId, invoiceId } = await requested();
    recordPayeeAddVerification(db, addId, { by: "the CFO", how: HOW, actor: "human", address: ADDRESS }, now);
    const p = await checkThenProposePayeeAdd(db, standInBank(), addId, "treasury", now);
    approve(p.proposal_id);
    deny(addId, invoiceId, "DETAILS_DIFFER");
    await expect(executePayeeAdd(db, awx, p.proposal_id, { now: () => now }, now)).rejects.toThrow(/answered DETAILS_DIFFER on its known contact \(CB-0001\) for the account …6199/);
    expect(awx.payoutBeneficiaries.map((b) => b.bank.iban)).not.toContain(IBAN);
    expect(db.prepare("SELECT COUNT(*) AS n FROM beneficiaries WHERE name = ?").get(VENDOR)).toEqual({ n: 0 });
    expect((db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(p.proposal_id) as { status: string }).status).toBe("APPROVED");
  });
});

describe("a rail change (the supplier on file moved to its local route) and a denial recorded after signing", () => {
  it("is refused at execution like a new supplier: nothing is added at Airwallex, the SWIFT beneficiary stays", async () => {
    const req = requestPayeeAdd(db, { vendor: MANUFACTURER.name, iban: MANUFACTURER.iban, bic: MANUFACTURER.bic, source: null }, "treasury", now);
    recordPayeeAddVerification(db, req.add_id, { by: "the CFO", how: "called the supplier's accounts team on the number in our signed 2025 purchase contract; confirmed", actor: "human", address: ADDRESS }, now);
    const p = await checkThenProposePayeeAdd(db, standInBank(), req.add_id, "treasury", now);
    expect(JSON.parse(p.terms_json).replaces).toMatchObject({ method: "SWIFT" });
    approve(p.proposal_id);
    const iban = MANUFACTURER.iban.replace(/\s+/g, "").toUpperCase();
    addSupplierContact(db, { vendor: MANUFACTURER.name, kind: "phone", value: KNOWN_PHONE, source: "contract" }, "human", BEFORE);
    const t = openCallbackTask(db, { vendor: MANUFACTURER.name, accountSha256: ibanSha(iban), accountLast4: iban.slice(-4), changeRef: req.add_id, requestedAt: req.created_at, source: null, arrivedWith: "" }, "treasury", now);
    const auth = testPasskey(db, "max", now);
    const s = statementToSign(db, t.task_id, "DENIED_BY_SUPPLIER", now);
    recordCallbackOutcome(db, { taskId: t.task_id, outcome: "DENIED_BY_SUPPLIER", recordedAt: now.toISOString(), response: auth.sign({ challenge: s.challenge, origin: TEST_ORIGIN, rpId: TEST_RP, counter: ++counter }) }, "human", now);
    const before = awx.payoutBeneficiaries.length;
    await expect(executePayeeAdd(db, awx, p.proposal_id, { now: () => now }, now)).rejects.toThrow(`${MANUFACTURER.name} answered DENIED_BY_SUPPLIER on its known contact (CB-0001) for the account …${iban.slice(-4)}`);
    expect(awx.payoutBeneficiaries.length).toBe(before);
    expect(db.prepare("SELECT method FROM beneficiaries WHERE name = ? AND status = 'ACTIVE'").all(MANUFACTURER.name)).toEqual([{ method: "SWIFT" }]);
  });
});
