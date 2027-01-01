// The Purser Key emulator against Purser's own server code (hardware/purser-key/firmware, scripts/purser-key/emulator.ts):
// the firmware, run as a child process, is enrolled as the CFO's hardware passkey (ES256) and as its post-quantum leg
// (ML-DSA-87) exactly as any authenticator is, binds the two with one press, and approves an invoice payment whose
// terms it shows on its own screen. Breaks if the server accepts ES256 alone or ML-DSA alone once the leg is bound; if
// the device signs terms whose hash is not the challenge (a cent changed after the display, a host lying about the
// terms); if a bidi override in a payee name reaches a signature; if a replayed assertion is accepted (counter); if no
// press still signs. Refusals first. Test money only: the terms are fictional.
//
// The suite needs the emulator binary: a cargo build of hardware/purser-key/firmware (attempted offline once here);
// without Rust it is skipped and says so.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { openDb, type DB } from "../src/db/open.js";
import { canonicalTerms, TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { confirmPasskey, fingerprintOf, openEnrolment, spkiSha256OfCose } from "../src/passkey/ledger.js";
import { processAssertion, processRegistration, type InboxItem } from "../src/passkey/process.js";
import { checkPqLeg, finishPqLeg, pqBindHash, PURSER_KEY_EMULATOR_AAGUID, recordPqAssertion, startPqLeg } from "../src/passkey/pqLeg.js";
import { PURSER_PQ_AAGUIDS } from "../src/passkey/pqLegGuard.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { beginExecution, createProposal } from "../src/policy/approvals.js";
import { executePolicyChange, proposePolicyChange } from "../src/executors/policyChange.js";
import { PQ_PIN_FALLBACK_KEY } from "../src/policy/pqPolicyRule.js";
import { pinFallbackAllowed } from "../src/passkey/pqLegGuard.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { emulatorBinary, PurserKeyEmulator, PurserKeyError } from "../scripts/purser-key/emulator.js";
import { isoBase64URL, parseAuthenticatorData, decodeAttestationObject } from "@simplewebauthn/server/helpers";

const RP = "kit11.example.workers.dev";
const ORIGIN = `https://${RP}`;
const C = { origin: ORIGIN, rpId: RP };
const PIN = "4071";
const t0 = new Date("2026-12-04T10:00:00Z");
const BIN = emulatorBinary({ build: true });
let tickets = 0;
const item = (kind: InboxItem["kind"], body: unknown, proposalId: string | null = null): InboxItem =>
  ({ ticket: `pke-${++tickets}`, kind, proposal_id: proposalId, body: JSON.stringify(body), received_at: t0.toISOString() });

/** Fictional invoice-payment terms the device can show (an example IBAN, not an account). */
const payment = (id: string, amount = "1850.00", payee = "Demo Supplier GmbH"): Terms => ({
  schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: "2026-12-04T18:00:00Z",
  payee, iban: "DE89370400440532013000", invoice_no: "DS-2026-0042", amount, currency: "EUR",
});

/** The new credential's COSE public key, from its registration. */
function publicKeyOf(r: { response: { attestationObject: string } }): string {
  const att = decodeAttestationObject(isoBase64URL.toBuffer(r.response.attestationObject));
  return isoBase64URL.fromBuffer(parseAuthenticatorData(att.get("authData")).credentialPublicKey!);
}

if (!BIN) console.warn("purser-key-emulator.test.ts: skipped, the Purser Key emulator could not be built (needs Rust and the crates offline)");

describe.skipIf(!BIN)("the Purser Key emulator as Purser's approval key", () => {
  let key: PurserKeyEmulator;
  let db: DB;
  let hwId = "";
  let pqId = "";

  /** The engine's approval (src/engine/host.ts approve), as test/pq-leg.test.ts runs it. */
  async function approve(id: string, hash: string, signers: { hw?: AuthenticationResponseJSON; pq?: AuthenticationResponseJSON }) {
    const keyId = signers.hw?.id ?? signers.pq?.id ?? null;
    const leg = await checkPqLeg(db, { keyId, termsSha256: hash, pq: signers.pq });
    if (!leg.ok) return { status: "refused", message: leg.reason };
    const out = await processAssertion(db, item("assertion", { proposal_id: id, terms_sha256: hash, credential: signers.hw ?? signers.pq }, id), t0);
    if (out.status === "approved" && leg.leg) recordPqAssertion(db, { proposalId: id, termsSha256: hash, leg: leg.leg, pq: signers.pq, counter: leg.counter }, t0);
    return out;
  }

  const sign = (terms: Terms, challengeOf: Terms = terms) =>
    key.approve({ ...C, challenge: challengeFor(termsHash(challengeOf)), hwId, pqId, pin: PIN, terms: canonicalTerms(terms) });

  beforeAll(async () => {
    key = PurserKeyEmulator.start({ rpId: RP, origins: [ORIGIN], binary: BIN!, simulatedClock: true, timeoutMs: 1500 });
    key.autoPress = 2400; // the person reads the screen for 2.4 s, then presses
    await key.setPin(PIN);
    db = openDb(":memory:");
    // 1. The device's ES256 approval credential, enrolled as the CFO's hardware passkey.
    const { window, code } = openEnrolment(db, C, t0);
    const hw = await key.makeCredential({ ...C, challenge: window.challenge, alg: -7, pin: PIN });
    expect((await processRegistration(db, item("registration", { code, credential: hw }), { label: "cfo" }, t0)).status, "the ES256 credential enrols").not.toBe("refused");
    confirmPasskey(db, fingerprintOf(spkiSha256OfCose(publicKeyOf(hw))), t0);
    hwId = hw.id;
    // 2. Its ML-DSA-87 credential, bound to it as the post-quantum leg: both keys sign one binding in one press.
    const w = startPqLeg(db, { partner: hwId, ...C }, t0);
    // The emulator says how it verified (purser-uv "pin"). A PIN-verified leg counts only once the company allows it by
    // a signed policy change (review-fixes L1: approval.pq_pin_fallback, a loosening; no unsigned flag). The device
    // signs payment terms only, so a second approver of the company (a software passkey) signs that change here.
    const owner = new FakeAuthenticator();
    const ow = openEnrolment(db, { ...C, addPerson: "owner" }, t0);
    await processRegistration(db, item("registration", { code: ow.code, credential: owner.register({ challenge: ow.window.challenge, ...C }) }), { label: "owner" }, t0);
    confirmPasskey(db, fingerprintOf(owner.spkiSha256), t0);
    expect(pinFallbackAllowed(db)).toBe(false);
    const change = proposePolicyChange(db, { changes: [{ key: PQ_PIN_FALLBACK_KEY, to: "on" }], reason: "the company accepts the Purser Key's PIN-verified leg" }, "human", t0);
    const signed = await processAssertion(db, item("assertion", { proposal_id: change.proposal_id, terms_sha256: change.terms_sha256, credential: owner.sign({ challenge: challengeFor(change.terms_sha256), ...C, counter: 1 }) }, change.proposal_id), t0);
    expect(signed.status, JSON.stringify(signed)).toBe("approved");
    executePolicyChange(db, change.proposal_id, t0);
    expect(pinFallbackAllowed(db)).toBe(true);
    const pq = await key.makeCredential({ ...C, challenge: w.challenge, alg: -50, pin: PIN });
    pqId = pq.id;
    const bindChallenge = challengeFor(pqBindHash(hwId, pqId, spkiSha256OfCose(publicKeyOf(pq))));
    const bound = await key.approve({ ...C, challenge: bindChallenge, hwId, pqId, pin: PIN, bind: true });
    expect(key.screens.at(-2)?.kind).toBe("binding");
    const fin = await finishPqLeg(db, { partner: hwId, credential: pq, partner_binding: bound.credential, pq_binding: bound.pq }, t0);
    expect(fin, JSON.stringify(fin)).toMatchObject({ ok: true, label: "post-quantum passkey (ML-DSA-87, Purser Key emulator: software)" });
  }, 120_000);

  afterAll(() => key?.close());

  it("its AAGUID is one of Purser's own, so its legs must say how they verified (no special path)", () => {
    expect(PURSER_PQ_AAGUIDS).toContain(PURSER_KEY_EMULATOR_AAGUID);
    const row = db.prepare("SELECT aaguid, alg FROM pq_legs WHERE credential_id = ?").get(pqId);
    expect(row).toEqual({ aaguid: PURSER_KEY_EMULATOR_AAGUID, alg: -50 });
  });

  it("the device refuses terms whose hash is not the challenge: a cent changed after the display, or other terms", async () => {
    const terms = payment("P-0101");
    createProposal(db, { terms, createdBy: "payer" }, t0);
    // The browser holds the challenge of EUR 1,850.00; a compromised host shows the device 1,850.01.
    await expect(sign(payment("P-0101", "1850.01"), terms)).rejects.toMatchObject({ code: "challenge_mismatch" });
    expect(key.screens.at(-1)).toMatchObject({ kind: "refused", footer: "refused", reason: "The request is not for the terms on this screen." });
    // The host gets the device to sign 1,850.01 under its own challenge: the device shows 1,850.01 and signs it, and
    // Purser refuses it for the proposal of 1,850.00.
    const cent = await sign(payment("P-0101", "1850.01"));
    const out = await approve("P-0101", termsHash(terms), { hw: cent.credential, pq: cent.pq });
    expect(out.status).toBe("refused");
  });

  it("the device refuses a payee name with a bidi override; nothing is signed", async () => {
    const forged = payment("P-0102", "1850.00", "Demo \u202EHbmG reilppuS");
    await expect(sign(forged)).rejects.toBeInstanceOf(PurserKeyError);
    expect(key.screens.at(-1)).toMatchObject({ kind: "refused", reason: "The payee holds a text-direction control." });
  });

  it("no press, no signature: a timeout and a cancel sign nothing", async () => {
    const terms = payment("P-0103");
    key.next.push("none");
    await expect(sign(terms)).rejects.toMatchObject({ code: "user_action_timeout" });
    key.next.push("cancel");
    await expect(sign(terms)).rejects.toMatchObject({ code: "operation_denied" });
    key.next.push(300); // pressed before the screen could be read
    await expect(sign(terms)).rejects.toMatchObject({ code: "too_fast" });
  });

  it("Purser refuses the ES256 leg alone and the ML-DSA leg alone; both approve and the execution guard runs it", async () => {
    const terms = payment("P-0104");
    createProposal(db, { terms, createdBy: "payer" }, t0);
    const hash = termsHash(terms);
    const both = await sign(terms);
    expect(key.screens.slice(-2).map((s) => [s.kind, s.footer.replace(/:\d+$/, "")])).toEqual([["payment", "press-to-sign"], ["payment", "signed"]]);
    expect(key.screens.at(-1)!.png.subarray(1, 4).toString()).toBe("PNG");
    expect(await approve("P-0104", hash, { hw: both.credential })).toMatchObject({ status: "refused", message: expect.stringMatching(/the post-quantum one is missing/) });
    expect(await approve("P-0104", hash, { pq: both.pq })).toMatchObject({ status: "refused", message: expect.stringMatching(/alone approves nothing/) });
    expect(await approve("P-0104", hash, { hw: both.credential, pq: both.pq })).toMatchObject({ status: "approved" });
    expect(beginExecution(db, "P-0104", undefined, t0)).toEqual(terms);
  });

  it("a replayed assertion is refused by its counter; signing the same challenge again gives new counters", async () => {
    const terms = payment("P-0105");
    createProposal(db, { terms, createdBy: "payer" }, t0);
    const hash = termsHash(terms);
    const first = await sign(terms);
    const again = await sign(terms);
    const count = (r: AuthenticationResponseJSON) => parseAuthenticatorData(isoBase64URL.toBuffer(r.response.authenticatorData)).counter;
    // One counter per credential (hardware/purser-key firmware, #322): each leg goes up on its own.
    expect(count(again.credential)).toBeGreaterThan(count(first.credential));
    expect(count(again.pq)).toBeGreaterThan(count(first.pq));
    expect(await approve("P-0105", hash, { hw: again.credential, pq: again.pq })).toMatchObject({ status: "approved" });
    // The older assertion, replayed after the newer one was stored: its counter is not above the stored one.
    const replay = await checkPqLeg(db, { keyId: hwId, termsSha256: hash, pq: first.pq });
    expect(replay).toMatchObject({ ok: false, reason: expect.stringMatching(/counter/i) });
  });
});
