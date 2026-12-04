// The second channel for large payments (src/policy/secondChannel.ts, checked by the execution guard in
// src/policy/approvals.ts): at or above the company's threshold, a payment approved with the CFO's passkey does not run
// until a second device (signed Web Push notice, second passkey assertion) or a second approver confirms the same terms
// hash with a fresh nonce. Refusals: none yet; a replay (same assertion, or an old assertion for a new nonce); the
// approving credential (same device); the approver as their own second person; another proposal's confirmation; an
// expired challenge; a revoked device; an agent registering a device. Each with the guard still refusing.
import { ed25519 } from "@noble/curves/ed25519.js";
import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { beginExecution, createProposal, nextProposalId } from "../src/policy/approvals.js";
import { blockedApprovals } from "../src/policy/blocked.js";
import { loosens } from "../src/policy/loosens.js";
import { confirmationChallenge, confirmSecondChannel, noticeRef, notifySecondDevices, openSecondChannel, openSecondDeviceWindow, registerSecondDevice, requestSecondDeviceWindow, revokeSecondDevice, SECOND_CHANNEL_KEY, secondChannelNeeded, secondChannelRefusal, signedNoticeByRef, verifyNotice, type SignedNotice } from "../src/policy/secondChannel.js";
import { useEnrolmentSealKey } from "../src/passkey/seal.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { approveSigned, cosePublicKeyOf, TEST_ORIGIN, TEST_RP, testPasskey } from "./support/signedApproval.js";

const T0 = new Date("2026-12-04T09:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const SEED = new Uint8Array(32).fill(5);
let counter = 0;

function company(threshold = "5000.00"): DB {
  const db = openDb(":memory:");
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)").run(SECOND_CHANNEL_KEY, threshold, T0.toISOString());
  return db;
}
function payment(db: DB, amount: string): { id: string; sha: string } {
  const id = nextProposalId(db);
  const terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: at(120).toISOString().replace(/\.\d{3}Z$/, "Z"), amount, currency: "EUR", vendor: "Bergtex Textil GmbH", invoice_no: `BTX-${id}`, iban_last4: "3000", bic: "COBADEFFXXX" } as Terms;
  const p = createProposal(db, { terms, createdBy: "treasury" }, T0);
  return { id, sha: p.terms_sha256 };
}
const sign = (auth: FakeAuthenticator, challenge: string) => auth.sign({ challenge, origin: TEST_ORIGIN, rpId: TEST_RP, counter: ++counter });
const PUSH = { endpoint: "https://web.push.apple.com/QGx3", keys: { p256dh: "B".repeat(87), auth: "A".repeat(22) } };
/** A window the person's passkey opened (L3): its id and what the new device signs. */
function openWindow(db: DB, person = "cfo", now = T0): { windowId: string; challenge: string } {
  const req = requestSecondDeviceWindow(db, "human", now);
  const open = openSecondDeviceWindow(db, { windowId: req.window_id, response: sign(testPasskey(db, person, now), req.challenge) }, "human", now);
  return { windowId: open.window_id, challenge: open.challenge };
}
const deviceInput = (dev: FakeAuthenticator, w: { windowId: string; challenge: string }, person = "cfo", signer: FakeAuthenticator = dev) =>
  ({ windowId: w.windowId, credentialId: dev.credentialId, person, label: `${person}'s iPad`, publicKey: cosePublicKeyOf(dev), rpId: TEST_RP, origin: TEST_ORIGIN, push: PUSH, response: sign(signer, w.challenge) });
function device(db: DB, person = "cfo"): FakeAuthenticator {
  const dev = new FakeAuthenticator();
  registerSecondDevice(db, deviceInput(dev, openWindow(db, person), person), "human", T0);
  return dev;
}
const status = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;

describe("which payments need it", () => {
  it("at or above the threshold (and a payment with no euro value); below it, or with the threshold unset, none", () => {
    const db = company();
    const big = payment(db, "5000.00");
    const small = payment(db, "4999.99");
    const row = (id: string) => db.prepare("SELECT kind, terms_json FROM proposals WHERE proposal_id = ?").get(id) as { kind: string; terms_json: string };
    expect(secondChannelNeeded(db, row(big.id))).toBe(true);
    expect(secondChannelNeeded(db, row(small.id))).toBe(false);
    expect(secondChannelNeeded(db, { kind: "supplier_payment", terms_json: JSON.stringify({ kind: "supplier_payment", amount: "10.00", currency: "USD" }) })).toBe(true);
    db.prepare("UPDATE settings SET value = '' WHERE key = ?").run(SECOND_CHANNEL_KEY);
    expect(secondChannelNeeded(db, row(big.id))).toBe(false);
  });

  it("off, or a higher threshold, loosens the policy (Face ID); a lower one tightens", () => {
    expect(loosens({ key: SECOND_CHANNEL_KEY, from: "5000.00", to: "" })).toBe(true);
    expect(loosens({ key: SECOND_CHANNEL_KEY, from: "5000.00", to: "9000.00" })).toBe(true);
    expect(loosens({ key: SECOND_CHANNEL_KEY, from: "5000.00", to: "1000.00" })).toBe(false);
    expect(loosens({ key: SECOND_CHANNEL_KEY, from: "", to: "1000.00" })).toBe(false);
  });
});

describe("(a) a second device", () => {
  it("the guard refuses without it (a wait, not a block); the signed notice shows the same hash; the device's confirmation lets it run", async () => {
    const db = company();
    const { id, sha } = payment(db, "6000.00");
    approveSigned(db, id, T0);
    expect(() => beginExecution(db, id, () => {}, at(1))).toThrow(`${id}: second channel: ${id} is at or above the company's threshold for a second confirmation (EUR 5000.00) and has none`);
    expect(status(db, id)).toBe("APPROVED");
    expect(blockedApprovals(db, at(1))).toEqual([]);
    const dev = device(db);
    const sent: { endpoint: string; payload: string }[] = [];
    const { challenge, sent: statuses } = await notifySecondDevices(db, id, { send: async (s, payload) => { sent.push({ endpoint: s.endpoint, payload }); return 201; }, seed: SEED, now: at(1) });
    expect(statuses).toEqual([201]);
    // The push wakes the device and carries nothing of the terms (Web Push is ECDH P-256, classical); the device fetches
    // the signed notice by the push's reference over Purser's own TLS.
    const wake = JSON.parse(sent[0]!.payload) as { type: string; ref: string };
    expect(Object.keys(wake).sort()).toEqual(["body", "ref", "title", "type"]);
    const { ref: _ref, ...shown } = wake as Record<string, string>;
    expect(JSON.stringify(shown)).not.toMatch(/6000|Bergtex|EUR|COBADEFF|3000/);
    expect(wake.ref).toBe(noticeRef(challenge.nonce));
    const notice: SignedNotice = signedNoticeByRef(db, wake.ref, SEED, at(1));
    expect(notice.notice).toMatchObject({ proposal_id: id, terms_sha256: sha, nonce: challenge.nonce, amount: "6000.00", currency: "EUR", payee: "Bergtex Textil GmbH", account_last4: "3000" });
    expect(verifyNotice(notice, ed25519.getPublicKey(SEED))).toBe(true);
    expect(verifyNotice({ ...notice, notice: { ...notice.notice, amount: "6.00" } }, ed25519.getPublicKey(SEED))).toBe(false);
    expect(challenge.challenge).toBe(confirmationChallenge(sha, challenge.nonce));
    expect(confirmSecondChannel(db, { nonce: challenge.nonce, response: sign(dev, challenge.challenge) }, at(2))).toMatchObject({ proposal_id: id, channel: "device", person: "cfo" });
    beginExecution(db, id, () => {}, at(3));
    expect(status(db, id)).toBe("EXECUTING");
  });

  it("replay refused: the same assertion again, and an old assertion offered for a new nonce", () => {
    const db = company();
    const { id } = payment(db, "6000.00");
    approveSigned(db, id, T0);
    const dev = device(db);
    const c1 = openSecondChannel(db, id, "device", at(1));
    const signed = sign(dev, c1.challenge);
    confirmSecondChannel(db, { nonce: c1.nonce, response: signed }, at(2));
    expect(() => confirmSecondChannel(db, { nonce: c1.nonce, response: signed }, at(2))).toThrow("this challenge was already used: a confirmation is never replayed");
    const c2 = openSecondChannel(db, id, "device", at(3));
    expect(() => confirmSecondChannel(db, { nonce: c2.nonce, response: signed }, at(3))).toThrow("this assertion was already recorded");
    const other = sign(dev, c1.challenge);
    expect(() => confirmSecondChannel(db, { nonce: c2.nonce, response: other }, at(3))).toThrow("second confirmation refused: the passkey signed other terms");
    expect(db.prepare("SELECT COUNT(*) AS n FROM second_channel_confirmations").get()).toEqual({ n: 1 });
  });

  it("same device refused: the credential that approved never confirms, and is never registered as a second device", () => {
    const db = company();
    const { id } = payment(db, "6000.00");
    approveSigned(db, id, T0);
    const phone = testPasskey(db, "cfo", T0);
    const c = openSecondChannel(db, id, "device", at(1));
    expect(() => confirmSecondChannel(db, { nonce: c.nonce, response: sign(phone, c.challenge) }, at(2))).toThrow("the credential that approved the payment cannot also confirm it");
    expect(() => registerSecondDevice(db, deviceInput(phone, openWindow(db)), "human", T0)).toThrow("this credential is a passkey that approves payments");
    expect(() => beginExecution(db, id, () => {}, at(3))).toThrow("second channel");
  });

  it("bound to the exact terms: another proposal's confirmation moved onto this one does not verify at the guard", () => {
    const db = company();
    const a = payment(db, "6000.00");
    const b = payment(db, "6000.00");
    approveSigned(db, a.id, T0);
    approveSigned(db, b.id, T0);
    const dev = device(db);
    const c = openSecondChannel(db, a.id, "device", at(1));
    confirmSecondChannel(db, { nonce: c.nonce, response: sign(dev, c.challenge) }, at(2));
    const row = db.prepare("SELECT * FROM second_channel_confirmations WHERE proposal_id = ?").get(a.id) as Record<string, string>;
    db.prepare("INSERT INTO second_channel_confirmations (nonce, proposal_id, terms_sha256, channel, credential_id, person, assertion_sha256, assertion_json, verified_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run("f".repeat(64), b.id, b.sha, row.channel, row.credential_id, row.person, "0".repeat(64), row.assertion_json, row.verified_at);
    expect(secondChannelRefusal(db, b.id)).toMatch(/no stored confirmation verifies over its exact terms/);
    expect(() => beginExecution(db, b.id, () => {}, at(3))).toThrow("second channel");
    beginExecution(db, a.id, () => {}, at(3));
  });

  it("an expired challenge, a revoked device, and an agent registering a device are refused", () => {
    const db = company();
    const { id } = payment(db, "6000.00");
    approveSigned(db, id, T0);
    const dev = device(db);
    const c = openSecondChannel(db, id, "device", at(1));
    expect(() => confirmSecondChannel(db, { nonce: c.nonce, response: sign(dev, c.challenge) }, at(17))).toThrow("this challenge expired");
    const c2 = openSecondChannel(db, id, "device", at(18));
    confirmSecondChannel(db, { nonce: c2.nonce, response: sign(dev, c2.challenge) }, at(19));
    revokeSecondDevice(db, dev.credentialId, "human", at(20));
    expect(() => beginExecution(db, id, () => {}, at(21))).toThrow("the second device that confirmed was revoked before the payment began");
    const robot = new FakeAuthenticator();
    expect(() => registerSecondDevice(db, deviceInput(robot, openWindow(db, "cfo", at(20))), "claude", at(20))).toThrow("only a person registers a second device");
    expect(() => confirmSecondChannel(db, { nonce: "zz", response: {} }, at(21))).toThrow();
  });
});

describe("(b) a second approver (four eyes)", () => {
  it("another person's passkey confirms; the approver's own, under any channel, does not", () => {
    const db = company();
    const { id } = payment(db, "6000.00");
    approveSigned(db, id, T0, "cfo");
    const anna = testPasskey(db, "anna", T0);
    const cfo = testPasskey(db, "cfo", T0);
    const c = openSecondChannel(db, id, "person", at(1));
    expect(() => confirmSecondChannel(db, { nonce: c.nonce, response: sign(cfo, c.challenge) }, at(2))).toThrow("the credential that approved the payment cannot also confirm it");
    const c2 = openSecondChannel(db, id, "person", at(2));
    // A second device of the approver is not a second person.
    const dev = device(db);
    expect(() => confirmSecondChannel(db, { nonce: c2.nonce, response: sign(dev, c2.challenge) }, at(2))).toThrow("not an enrolled passkey of a second approver");
    const c3 = openSecondChannel(db, id, "person", at(3));
    expect(confirmSecondChannel(db, { nonce: c3.nonce, response: sign(anna, c3.challenge) }, at(3))).toMatchObject({ channel: "person", person: "anna" });
    beginExecution(db, id, () => {}, at(4));
    expect(status(db, id)).toBe("EXECUTING");
  });

  it("the approver named on the approval is never the second person, even with another passkey under their name", () => {
    const db = company();
    const { id } = payment(db, "6000.00");
    // The approval names anna (signed with the cfo label's key): anna's own passkey, another credential, is still not a
    // second person for it.
    approveSigned(db, id, T0, "cfo", "anna");
    const anna = testPasskey(db, "anna", T0);
    const c = openSecondChannel(db, id, "person", at(1));
    expect(() => confirmSecondChannel(db, { nonce: c.nonce, response: sign(anna, c.challenge) }, at(2))).toThrow("anna approved this payment; a second approver is another person (four eyes)");
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'second_channel.refused'").get()).toEqual({ n: 1 });
  });
});

describe("enrolling a second device (L3): a window the CFO's passkey opens, and proof the device holds its key", () => {
  const devices = (db: DB) => (db.prepare("SELECT COUNT(*) AS n FROM second_channel_devices").get() as { n: number }).n;

  it("enrols one device in a window the CFO's passkey opened, signed by the very key it registers; the device then confirms", () => {
    const db = company();
    const { id } = payment(db, "6000.00");
    approveSigned(db, id, T0);
    const dev = device(db);
    expect(devices(db)).toBe(1);
    const reg = db.prepare("SELECT payload_json FROM audit_log WHERE event = 'second_channel.device_registered'").get() as { payload_json: string };
    expect(JSON.parse(reg.payload_json)).toMatchObject({ person: "cfo", opened_by: "cfo" });
    const c = openSecondChannel(db, id, "device", at(1));
    confirmSecondChannel(db, { nonce: c.nonce, response: sign(dev, c.challenge) }, at(2));
    beginExecution(db, id, () => {}, at(3));
  });

  it("refused: no window, a window nobody opened, and a raw public key with no signature from its device", () => {
    const db = company();
    const dev = new FakeAuthenticator();
    const req = requestSecondDeviceWindow(db, "human", T0);
    expect(() => registerSecondDevice(db, deviceInput(dev, { windowId: "W-0000000000000000", challenge: req.challenge }), "human", T0)).toThrow("no second-device enrolment window");
    expect(() => registerSecondDevice(db, deviceInput(dev, { windowId: req.window_id, challenge: req.challenge }), "human", T0)).toThrow("the CFO's passkey has not opened it");
    const w = openWindow(db);
    // The raw public key as before, with no assertion: refused by its parse.
    const { response: _none, ...raw } = deviceInput(dev, w);
    expect(() => registerSecondDevice(db, raw, "human", T0)).toThrow();
    expect(devices(db)).toBe(0);
  });

  it("refused: the window opened by anything but an active, sealed passkey, or by a passkey signing anything but its challenge", () => {
    const db = company();
    const req = requestSecondDeviceWindow(db, "human", T0);
    const cfo = testPasskey(db, "cfo", T0);
    // Not a passkey that approves: a stranger's authenticator.
    expect(() => openSecondDeviceWindow(db, { windowId: req.window_id, response: sign(new FakeAuthenticator(), req.challenge) }, "human", T0)).toThrow("not an active passkey");
    // The CFO's passkey, but over an approval's challenge, not the window's.
    expect(() => openSecondDeviceWindow(db, { windowId: req.window_id, response: sign(cfo, challengeFor("a".repeat(64))) }, "human", T0)).toThrow("the enrolment window is not opened");
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'second_channel.enrolment_refused'").get()).toEqual({ n: 2 });
    // An agent never asks for, or opens, a window.
    expect(() => requestSecondDeviceWindow(db, "claude", T0)).toThrow("only a person");
    expect(() => openSecondDeviceWindow(db, { windowId: req.window_id, response: sign(cfo, req.challenge) }, "payer", T0)).toThrow("only a person");
    // A passkey written in without the ceremony's seal (sealing on) opens nothing.
    try {
      useEnrolmentSealKey("s".repeat(40));
      expect(() => openSecondDeviceWindow(db, { windowId: req.window_id, response: sign(cfo, req.challenge) }, "human", T0)).toThrow("enrolment seal is missing");
    } finally {
      useEnrolmentSealKey(undefined);
    }
    // A revoked passkey opens nothing.
    db.prepare("UPDATE passkeys SET status = 'REVOKED' WHERE credential_id = ?").run(cfo.credentialId);
    expect(() => openSecondDeviceWindow(db, { windowId: req.window_id, response: sign(cfo, req.challenge) }, "human", T0)).toThrow("not an active passkey");
  });

  it("refused: a device that signs with another key, signs the open challenge instead, or is another person's", () => {
    const db = company();
    const dev = new FakeAuthenticator();
    const w = openWindow(db);
    expect(() => registerSecondDevice(db, deviceInput(dev, w, "cfo", new FakeAuthenticator()), "human", T0)).toThrow("did not sign the window's challenge with the key it registers");
    const req = requestSecondDeviceWindow(db, "human", T0);
    const open = openSecondDeviceWindow(db, { windowId: req.window_id, response: sign(testPasskey(db, "cfo", T0), req.challenge) }, "human", T0);
    expect(() => registerSecondDevice(db, deviceInput(dev, { windowId: open.window_id, challenge: req.challenge }), "human", T0)).toThrow("did not sign the window's challenge");
    expect(() => registerSecondDevice(db, deviceInput(dev, w, "anna"), "human", T0)).toThrow("opened by cfo's passkey, for cfo's own second device, not anna's");
    expect(devices(db)).toBe(0);
  });

  it("refused: a window used once, and one that expired", () => {
    const db = company();
    const w = openWindow(db);
    registerSecondDevice(db, deviceInput(new FakeAuthenticator(), w), "human", T0);
    expect(() => registerSecondDevice(db, deviceInput(new FakeAuthenticator(), w), "human", T0)).toThrow("is used");
    const late = openWindow(db);
    expect(() => registerSecondDevice(db, deviceInput(new FakeAuthenticator(), late), "human", at(16))).toThrow("expired");
    expect(devices(db)).toBe(1);
  });

  it("sealed with the seal key, when there is one", () => {
    try {
      useEnrolmentSealKey("s".repeat(40));
      const db = company();
      device(db);
      expect((db.prepare("SELECT seal FROM second_channel_devices").get() as { seal: string | null }).seal).toMatch(/^[0-9a-f]{64}$/);
    } finally {
      useEnrolmentSealKey(undefined);
    }
  });
});
