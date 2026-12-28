// A key of a model the FIDO Alliance reports unsafe (src/passkey/modelStatus.ts) beyond the approval itself (26 Dec 2026):
// it lets no second confirmation device in, confirms no payment as the second person, says "yes" to no changed bank
// account, takes no "no" about an account back, binds no post-quantum key and confirms no recovery of one. Breaks if one
// of these still counts; if what such a key signed before stops counting; or if a "no", which only ever holds a payment, is
// refused. The runner and each company's engine in Purser Cloud run this same code. No network.
import { describe, expect, it } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { startPqLeg } from "../src/passkey/pqLeg.js";
import { confirmLegRecovery, requestLegRecovery } from "../src/passkey/pqLegRecovery.js";
import { applyModelList } from "../src/passkey/pqSecurityKeyLeg.js";
import { createProposal, nextProposalId } from "../src/policy/approvals.js";
import { addSupplierContact, CALLBACK_KEY, callbackTask, openCallbackTask, recordCallbackOutcome, standingConfirmation, statementToSign, type CallbackOutcome } from "../src/policy/callbackVerify.js";
import { confirmSecondChannel, openSecondChannel, openSecondDeviceWindow, registerSecondDevice, requestSecondDeviceWindow, SECOND_CHANNEL_KEY, secondChannelRefusal } from "../src/policy/secondChannel.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { approveSigned, cosePublicKeyOf, TEST_ORIGIN, TEST_RP, testPasskey } from "./support/signedApproval.js";

const T0 = new Date("2026-12-04T09:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const MODEL = "6a5f1c3e-1111-4222-8333-444455556666";
const UNSAFE = /reports this kind of key as unsafe/;
let counter = 0, no = 0;
const sign = (k: FakeAuthenticator, challenge: string) => k.sign({ challenge, origin: TEST_ORIGIN, rpId: TEST_RP, counter: ++counter });
function ledger(...settings: [string, string][]): DB {
  const db = openDb(":memory:");
  for (const [k, v] of settings) db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)").run(k, v, T0.toISOString());
  return db;
}
/** This person's key, of the model a later list stops. */
function keyOf(db: DB, person: string): FakeAuthenticator {
  const k = testPasskey(db, person, T0);
  db.prepare("UPDATE passkeys SET aaguid = ? WHERE credential_id = ?").run(MODEL, k.credentialId);
  return k;
}
const list = (db: DB, now: Date, stopped = true) => applyModelList(db, { no: ++no, nextUpdate: "2027-02-01", models: stopped ? [{ aaguid: MODEL, status: "REVOKED", description: "Bad Key 5" }] : [] }, now);

describe("a second confirmation device", () => {
  const open = (db: DB, k: FakeAuthenticator, now: Date) => { const w = requestSecondDeviceWindow(db, "human", now); return openSecondDeviceWindow(db, { windowId: w.window_id, response: sign(k, w.challenge) }, "human", now); };
  const register = (db: DB, w: { window_id: string; challenge: string }, now: Date) => { const dev = new FakeAuthenticator();
    return registerSecondDevice(db, { windowId: w.window_id, credentialId: dev.credentialId, person: "cfo", label: "iPad", publicKey: cosePublicKeyOf(dev), rpId: TEST_RP, origin: TEST_ORIGIN, push: null, response: sign(dev, w.challenge) }, "human", now); };
  it("its window is not opened by such a key, and one opened just before lets no device in; a model nobody reports does both", () => {
    const db = ledger(), k = keyOf(db, "cfo");
    register(db, open(db, k, T0), T0);
    const before = open(db, k, at(1));
    list(db, at(2));
    expect(() => open(db, k, at(3))).toThrow(UNSAFE);
    expect(() => register(db, before, at(3))).toThrow(UNSAFE);
    expect(db.prepare("SELECT COUNT(*) AS n FROM second_channel_devices").get()).toEqual({ n: 1 });
    expect((db.prepare("SELECT payload_json FROM audit_log WHERE event = 'second_channel.enrolment_refused' ORDER BY seq").all() as { payload_json: string }[]).map((r) => (JSON.parse(r.payload_json) as { step: string }).step)).toEqual(["open", "register"]);
    list(db, at(4), false);
    register(db, open(db, k, at(5)), at(5));
  });
});

describe("the second person's confirmation of a large payment", () => {
  function approved(db: DB): string {
    const id = nextProposalId(db), terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: at(120).toISOString().replace(/\.\d{3}Z$/, "Z"), amount: "6000.00", currency: "EUR", vendor: "Bergtex Textil GmbH", invoice_no: `BTX-${id}`, iban_last4: "3000", bic: "COBADEFFXXX", beneficiary_id: "ben" } as Terms;
    createProposal(db, { terms, createdBy: "treasury" }, T0);
    approveSigned(db, id, T0, "cfo");
    return id;
  }
  it("is not given by such a key; the one it gave before stands, and one recorded after the stop does not", () => {
    const db = ledger([SECOND_CHANNEL_KEY, "5000.00"]), anna = keyOf(db, "anna"), first = approved(db), second = approved(db);
    const confirm = (id: string, now: Date) => { const c = openSecondChannel(db, id, "person", now); return confirmSecondChannel(db, { nonce: c.nonce, response: sign(anna, c.challenge) }, now); };
    confirm(first, at(1));
    list(db, at(2));
    expect(secondChannelRefusal(db, first)).toBeNull();
    expect(() => confirm(second, at(3))).toThrow(UNSAFE);
    expect(secondChannelRefusal(db, second)).toMatch(/has none/);
    db.prepare("UPDATE second_channel_confirmations SET verified_at = ? WHERE proposal_id = ?").run(at(3).toISOString(), first);
    expect(secondChannelRefusal(db, first)).toMatch(UNSAFE);
  });
});

describe("the call that confirms a changed bank account", () => {
  const VENDOR = "Bergtex Textil GmbH", IBAN = "DE02100100100006820101";
  function task(db: DB): string {
    addSupplierContact(db, { vendor: VENDOR, kind: "phone", value: "+49 7121 555 0199", source: "contract", sourceRef: "Rahmenvertrag 2025" }, "human", new Date("2026-11-01T09:00:00Z"));
    return openCallbackTask(db, { vendor: VENDOR, accountSha256: ibanSha(IBAN), accountLast4: IBAN.slice(-4), changeRef: "B-0001", requestedAt: T0.toISOString(), source: null, arrivedWith: "" }, "treasury", T0).task_id;
  }
  const say = (db: DB, id: string, k: FakeAuthenticator, outcome: CallbackOutcome, now: Date) => recordCallbackOutcome(db, { taskId: id, outcome, recordedAt: now.toISOString(), response: sign(k, statementToSign(db, id, outcome, now).challenge) }, "human", now);
  it("such a key says no 'yes', also over a statement made just before; its 'no' counts, and its earlier 'yes' stands", () => {
    const db = ledger([CALLBACK_KEY, "on"]), k = keyOf(db, "cfo"), id = task(db);
    list(db, at(5));
    expect(() => say(db, id, k, "CONFIRMED_ON_KNOWN_CONTACT", at(6))).toThrow(UNSAFE);
    const early = { taskId: id, outcome: "CONFIRMED_ON_KNOWN_CONTACT", recordedAt: at(4).toISOString(), response: sign(k, statementToSign(db, id, "CONFIRMED_ON_KNOWN_CONTACT", at(4)).challenge) };
    expect(() => recordCallbackOutcome(db, early, "human", at(6))).toThrow(UNSAFE);
    expect(callbackTask(db, id)!.status).toBe("OPEN");
    expect(say(db, id, k, "DENIED_BY_SUPPLIER", at(7)).status).toBe("FAILED");

    const other = ledger([CALLBACK_KEY, "on"]), k2 = keyOf(other, "cfo"), id2 = task(other);
    expect(say(other, id2, k2, "CONFIRMED_ON_KNOWN_CONTACT", at(1)).status).toBe("CONFIRMED");
    list(other, at(5));
    expect(standingConfirmation(other, VENDOR, ibanSha(IBAN))).toHaveProperty("task");
  });
});

describe("post-quantum keys", () => {
  it("such a key binds none, and confirms no recovery of one", () => {
    const db = ledger(), k = keyOf(db, "cfo"), rp = { rpId: TEST_RP, origin: TEST_ORIGIN };
    expect(startPqLeg(db, { partner: k.credentialId, ...rp }, T0).challenge).toBeTruthy();
    const r = requestLegRecovery(db, { partner: k.credentialId, by: "cfo", reason: "the phone with the post-quantum key broke" }, "human", T0);
    list(db, at(1));
    expect(() => startPqLeg(db, { partner: k.credentialId, ...rp }, at(2))).toThrow(UNSAFE);
    // Asked for before the report, it is not confirmed after it; asked for after it, it is refused at once.
    expect(() => requestLegRecovery(db, { partner: k.credentialId, by: "cfo", reason: "the phone with the post-quantum key broke" }, "human", at(2))).toThrow(/of a kind reported unsafe/);
    expect(() => confirmLegRecovery(db, { recoveryId: r.recovery_id, response: sign(k, r.challenge) }, "human", at(3))).toThrow(UNSAFE);
  });
});
