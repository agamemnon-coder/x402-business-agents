// Web Push is ECDH P-256 (RFC 8291), a browser standard Purser cannot change: what a push carries could be read once
// P-256 falls. So a push says only that something waits, and an opaque reference; the content is fetched over Purser's
// own hybrid TLS (src/lib/pushPayload.ts, docs/security/post-quantum.md, "Web Push"). No network.
import { ed25519 } from "@noble/curves/ed25519.js";
import { describe, expect, it } from "vitest";
import { pushMessage } from "../worker/src/core.js";
import { openDb, type DB } from "../src/db/open.js";
import { pushPayloadRefusal, PUSH_FIELDS } from "../src/lib/pushPayload.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { createProposal, nextProposalId } from "../src/policy/approvals.js";
import { confirmSecondChannel, notifySecondDevices, openSecondDeviceWindow, registerSecondDevice, requestSecondDeviceWindow, SECOND_CHANNEL_KEY, signedNoticeByRef, verifyNotice } from "../src/policy/secondChannel.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { approveSigned, cosePublicKeyOf, TEST_ORIGIN, TEST_RP, testPasskey } from "./support/signedApproval.js";

const T0 = new Date("2026-12-04T09:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const SEED = new Uint8Array(32).fill(7);
// A made-up IBAN in a German IBAN's shape whose check digits (00) no real IBAN can have: never an account.
const IBAN = "DE00123456789012345678";
const PAYEE = "Bergtex Textil GmbH";

/** No amount, no payee, no IBAN or account, in any field a push shows. */
function expectNothingSensitive(payload: string): void {
  const shown = Object.entries(JSON.parse(payload) as Record<string, string>).filter(([k]) => k !== "ref").map(([, v]) => v).join("\n");
  expect(shown).not.toMatch(/\d[.,]\d{2}\b/); // an amount
  expect(shown).not.toMatch(/\b(?:EUR|USD|GBP)\b/);
  expect(shown).not.toContain(PAYEE);
  expect(shown).not.toMatch(/DE00|9012345678|3000/); // the IBAN, whole or in part
  expect(Object.keys(JSON.parse(payload) as object).every((k) => (PUSH_FIELDS as readonly string[]).includes(k))).toBe(true);
}

describe("a push payload carries no amount, payee or IBAN", () => {
  it("the relay's push for a proposal says what waits and where, never its terms (even when the proposal carries them)", () => {
    const proposal = { proposal_id: "P-0042", kind: "invoice_payment", amount: "6000.00", currency: "EUR", vendor: PAYEE, iban: IBAN, canonical: JSON.stringify({ amount: "6000.00", vendor: PAYEE, iban: IBAN }) };
    const payload = JSON.stringify(pushMessage(proposal));
    expectNothingSensitive(payload);
    expect(pushPayloadRefusal(payload, [proposal.amount, proposal.vendor, proposal.iban])).toBeNull();
    expect(JSON.parse(payload)).toEqual({ title: "Payment needs your signature", body: expect.stringContaining("P-0042"), url: "/approve/P-0042" });
  });

  it("refuses a payload with an amount, a currency amount, an IBAN, a long account number, the payee's name or another field", () => {
    const ok = { title: "Payment needs your signature", body: "P-0042 waits.", url: "/approve/P-0042" };
    const refused = (extra: Record<string, unknown>, sensitive: string[] = []) => pushPayloadRefusal(JSON.stringify({ ...ok, ...extra }), sensitive);
    expect(refused({})).toBeNull();
    expect(refused({ body: "Pay 6,000.00 today" })).toMatch(/amount/);
    expect(refused({ body: "EUR 6000 waits" })).toMatch(/amount/);
    expect(refused({ body: "€6000 waits" })).toMatch(/amount/);
    expect(refused({ body: `to ${IBAN}` })).toMatch(/IBAN/);
    expect(refused({ body: "to DE00 1234 5678 9012 3456 78" })).toMatch(/IBAN/);
    expect(refused({ body: "account 9012345678" })).toMatch(/long number|account/);
    expect(refused({ body: "ending 3000 at Bergtex" }, [PAYEE, "Bergtex"])).toMatch(/payment's own details|account/);
    expect(refused({ body: "to Bergtex" }, ["Bergtex"])).toMatch(/payment's own details/);
    expect(refused({ amount: "6000.00" })).toMatch(/carries no "amount"/);
    expect(refused({ terms: { amount: 1 } })).toMatch(/carries no "terms"/);
    expect(refused({ ref: "not-hex" })).toMatch(/opaque digest/);
    expect(pushPayloadRefusal("[1]")).toMatch(/JSON object/);
    expect(pushPayloadRefusal("x".repeat(2000))).toMatch(/at most 1024 bytes/);
  });

  it("the second channel wakes the device with an opaque reference; the signed notice comes only by fetching it, and only while the challenge is open", async () => {
    const db: DB = openDb(":memory:");
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)").run(SECOND_CHANNEL_KEY, "5000.00", T0.toISOString());
    const id = nextProposalId(db);
    const terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: at(120).toISOString().replace(/\.\d{3}Z$/, "Z"), amount: "6000.00", currency: "EUR", vendor: PAYEE, invoice_no: `BTX-${id}`, iban_last4: "3000", bic: "COBADEFFXXX" } as Terms;
    createProposal(db, { terms, createdBy: "treasury" }, T0);
    approveSigned(db, id, T0);
    const dev = new FakeAuthenticator();
    // Since review-fixes a device enrols only inside a window the CFO's own passkey opened, signing its challenge.
    const req = requestSecondDeviceWindow(db, "human", T0);
    const sign = (a: FakeAuthenticator, challenge: string, counter: number) => a.sign({ challenge, origin: TEST_ORIGIN, rpId: TEST_RP, counter });
    const win = openSecondDeviceWindow(db, { windowId: req.window_id, response: sign(testPasskey(db, "cfo", T0), req.challenge, 90) }, "human", T0);
    registerSecondDevice(db, { windowId: win.window_id, credentialId: dev.credentialId, person: "cfo", label: "cfo's iPad", publicKey: cosePublicKeyOf(dev), rpId: TEST_RP, origin: TEST_ORIGIN, push: { endpoint: "https://web.push.apple.com/QGx3", keys: { p256dh: "B".repeat(87), auth: "A".repeat(22) } }, response: sign(dev, win.challenge, 1) }, "human", T0);
    const sent: string[] = [];
    const { challenge } = await notifySecondDevices(db, id, { send: async (_s, payload) => { sent.push(payload); return 201; }, seed: SEED, now: at(1) });
    expect(sent).toHaveLength(1);
    expectNothingSensitive(sent[0]!);
    expect(sent[0]).not.toContain(id);
    expect(sent[0]).not.toContain(challenge.nonce);
    const { ref } = JSON.parse(sent[0]!) as { ref: string };
    // Fetched by its reference: the full signed notice, checked against the pinned notice key.
    const notice = signedNoticeByRef(db, ref, SEED, at(2));
    expect(notice.notice).toMatchObject({ proposal_id: id, amount: "6000.00", payee: PAYEE, account_last4: "3000" });
    expect(verifyNotice(notice, ed25519.getPublicKey(SEED))).toBe(true);
    // Refused: a made-up reference, the reference after the challenge expired, and after it was used.
    expect(() => signedNoticeByRef(db, "0".repeat(32), SEED, at(2))).toThrow(/no open second-device challenge/);
    expect(() => signedNoticeByRef(db, "nothex", SEED, at(2))).toThrow(/not a notice reference/);
    expect(() => signedNoticeByRef(db, ref, SEED, at(30))).toThrow(/expired/);
    confirmSecondChannel(db, { nonce: challenge.nonce, response: dev.sign({ challenge: challenge.challenge, origin: TEST_ORIGIN, rpId: TEST_RP, counter: 1 }) }, at(3));
    expect(() => signedNoticeByRef(db, ref, SEED, at(3))).toThrow(/no open second-device challenge/);
  });
});
