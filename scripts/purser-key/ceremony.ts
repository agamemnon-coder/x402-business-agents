// The pilot ceremony with a Purser Key, against Purser's own approval code on an in-memory ledger: what a pilot CFO
// does once (enrol the key's ES256 credential as the hardware passkey, make its ML-DSA credential and bind it as the
// post-quantum leg, with one press) and then for every payment above the limit (approve the exact terms on the key,
// and the execution guard re-checks both signatures). The same steps as Purser Cloud's, without the network.
//
// Refusals first, on both sides, before anything is approved:
//   - the PIN: its tries are read first (getPinRetries costs none) and the run stops unless at least MIN_PIN_TRIES are
//     left; the PIN is tried exactly once, and a wrong PIN stops the run (the key blocks after 8 wrong PINs: never
//     test that); the PIN is never set or changed here;
//   - the key: one cent changed after the terms were hashed must be refused by the key itself (0xF1), and nothing signed;
//   - Purser: the signature over the real terms must be refused for the terms with one cent changed.
// Test money only: the payee, IBAN and amount are fictional, and nothing is paid. No secret is in the record: the
// credential ids are fingerprinted, the PIN never leaves this process except to the key.

import { createHash } from "node:crypto";
import { openDb } from "../../src/db/open.js";
import { canonicalTerms, TERMS_SCHEMA, termsHash, type Terms } from "../../src/lib/terms.js";
import { confirmPasskey, fingerprintOf, openEnrolment, spkiSha256OfCose } from "../../src/passkey/ledger.js";
import { processAssertion, processRegistration, type InboxItem } from "../../src/passkey/process.js";
import { checkPqLeg, finishPqLeg, pqBindHash, recordPqAssertion, startPqLeg } from "../../src/passkey/pqLeg.js";
import { pinFallbackAllowed, PURSER_PQ_AAGUIDS } from "../../src/passkey/pqLegGuard.js";
import { executePolicyChange, proposePolicyChange } from "../../src/executors/policyChange.js";
import { PQ_PIN_FALLBACK_KEY } from "../../src/policy/pqPolicyRule.js";
import { FakeAuthenticator } from "../../src/redteam/authenticator.js";
import { challengeFor } from "../../src/passkey/webauthn.js";
import { beginExecution, createProposal } from "../../src/policy/approvals.js";
import { decodeAttestationObject, isoBase64URL, parseAuthenticatorData } from "@simplewebauthn/server/helpers";
import { type PurserKeyClient, PurserKeyError } from "./client.js";

/** Below this many PIN tries left the run does not even ask for the PIN (the key blocks at 0 of 8). */
export const MIN_PIN_TRIES = 4;

export interface Step { step: string; ok: boolean; detail: string }
export interface CeremonyRecord {
  aaguid: string; algorithms: number[]; pinTriesBefore: number; steps: Step[];
  approved: boolean; termsSha256: string | null; counters: number[]; hw: string | null; pq: string | null;
}
export class CeremonyStop extends Error {}

const aaguidOf = (b: Uint8Array) => { const h = Buffer.from(b).toString("hex"); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`; };
const fp = (id: string) => createHash("sha256").update(`purser/key-run/v1\0${id}`).digest("hex").slice(0, 16);
const publicKeyOf = (r: { response: { attestationObject: string } }) =>
  isoBase64URL.fromBuffer(parseAuthenticatorData(decodeAttestationObject(isoBase64URL.toBuffer(r.response.attestationObject)).get("authData")).credentialPublicKey!);
const counterOf = (authenticatorData: string) => Buffer.from(authenticatorData, "base64url").readUInt32BE(33);

export interface CeremonyOptions {
  rpId: string; origin: string;
  /** Asked once, after the tries were read; null stops the run. */
  pin: (triesLeft: number) => Promise<string | null>;
  /** Told before each step that needs the person's touch on the key. */
  touch: (what: string) => void;
  now?: () => Date;
}

export async function runCeremony(key: PurserKeyClient, o: CeremonyOptions): Promise<CeremonyRecord> {
  const steps: Step[] = [];
  const rec: CeremonyRecord = { aaguid: "", algorithms: [], pinTriesBefore: 0, steps, approved: false, termsSha256: null, counters: [], hw: null, pq: null };
  const C = { rpId: o.rpId, origin: o.origin };
  const now = o.now ?? (() => new Date());
  const ok = (step: string, detail: string) => steps.push({ step, ok: true, detail });
  const stop: (step: string, detail: string) => never = (step, detail) => { steps.push({ step, ok: false, detail }); throw new CeremonyStop(`${step}: ${detail}`); };

  // 1. What the key says it is (no touch, no PIN).
  const info = await key.getInfo();
  const aaguid = info.get(3);
  rec.aaguid = aaguid instanceof Uint8Array && aaguid.length === 16 ? aaguidOf(aaguid) : "";
  rec.algorithms = ((info.get(10) as Map<string, unknown>[] | undefined) ?? []).map((a) => a.get("alg")).filter((x): x is number => typeof x === "number");
  const ext = (info.get(2) as string[] | undefined) ?? [];
  if (!PURSER_PQ_AAGUIDS.includes(rec.aaguid)) stop("getInfo", `AAGUID ${rec.aaguid || "none"} is not one of Purser's keys`);
  if (!ext.includes("purser-approval")) stop("getInfo", "the key does not offer the purser-approval extension");
  const pqAlg = rec.algorithms.includes(-50) ? -50 : rec.algorithms.includes(-49) ? -49 : stop("getInfo", "the key offers no ML-DSA algorithm");
  ok("getInfo", `AAGUID ${rec.aaguid}; algorithms ${rec.algorithms.join(", ")}; the post-quantum leg will be ${pqAlg === -50 ? "ML-DSA-87" : "ML-DSA-65"}`);

  // 2. The PIN: tries first, then exactly one try.
  rec.pinTriesBefore = await key.pinRetries();
  if (rec.pinTriesBefore === 0) stop("PIN", "the key reports 0 tries: no PIN is set, or it is blocked. Set a PIN with the hardware test script first; this run never sets one");
  if (rec.pinTriesBefore < MIN_PIN_TRIES) stop("PIN", `only ${rec.pinTriesBefore} PIN tries are left: not asking (the key blocks at 0). A correct PIN elsewhere restores them`);
  const pin = await o.pin(rec.pinTriesBefore);
  if (pin === null) stop("PIN", "no PIN given");
  try { await key.pinAuth(pin!, new Uint8Array(32)); } catch (e) {
    if (e instanceof PurserKeyError && e.code === "pin_invalid") stop("PIN", `wrong PIN; ${await key.pinRetries().catch(() => "unknown")} tries left. The run stops here and never tries again`);
    throw e;
  }
  ok("PIN", `${rec.pinTriesBefore} tries left before; the PIN was right`);

  // 3. Enrol the ES256 approval credential as the CFO's hardware passkey.
  const db = openDb(":memory:");
  let n = 0;
  const item = (kind: InboxItem["kind"], body: unknown, proposalId: string | null = null): InboxItem =>
    ({ ticket: `run-${++n}`, kind, proposal_id: proposalId, body: JSON.stringify(body), received_at: now().toISOString() });
  const { window, code } = openEnrolment(db, C);
  o.touch("make the ES256 approval credential");
  const hw = await key.makeCredential({ ...C, challenge: window.challenge, alg: -7, pin: pin! });
  const reg = await processRegistration(db, item("registration", { code, credential: hw }), { label: "pilot-cfo" }, now());
  if (reg.status === "refused") stop("enrol", `Purser refused the passkey: ${reg.message}`);
  confirmPasskey(db, fingerprintOf(spkiSha256OfCose(publicKeyOf(hw))), now());
  rec.hw = fp(hw.id);
  ok("enrol", `ES256 passkey enrolled (id ${rec.hw})`);

  // 4. The post-quantum leg: made in the key, bound by both keys over pqBindHash, which the key computes itself.
  const w = startPqLeg(db, { partner: hw.id, ...C });
  // The key's legs say they were verified by its PIN (purser-uv "pin"), which counts only once the company allows it by
  // a signed policy change (approval.pq_pin_fallback, a loosening; no unsigned flag). The key signs payment terms only,
  // so the company's second approver signs that change: here a software passkey stands in for the owner's.
  const owner = new FakeAuthenticator();
  const ow = openEnrolment(db, { ...C, addPerson: "owner" });
  if ((await processRegistration(db, item("registration", { code: ow.code, credential: owner.register({ challenge: ow.window.challenge, ...C }) }), { label: "owner" })).status === "refused") stop("policy", "the second approver's passkey was refused");
  confirmPasskey(db, fingerprintOf(owner.spkiSha256));
  const change = proposePolicyChange(db, { changes: [{ key: PQ_PIN_FALLBACK_KEY, to: "on" }], reason: "the company accepts the Purser Key's PIN-verified leg" }, "human");
  const allowed = await processAssertion(db, item("assertion", { proposal_id: change.proposal_id, terms_sha256: change.terms_sha256, credential: owner.sign({ challenge: challengeFor(change.terms_sha256), ...C, counter: 1 }) }, change.proposal_id));
  if (allowed.status !== "approved") stop("policy", `the PIN-verified leg was not allowed: ${allowed.status}`);
  executePolicyChange(db, change.proposal_id);
  if (!pinFallbackAllowed(db)) stop("policy", "the signed policy change did not take");
  ok("policy", "the company allows a PIN-verified post-quantum leg (a signed policy change; the owner's approval played by a software passkey)");
  o.touch(`make the ${pqAlg === -50 ? "ML-DSA-87" : "ML-DSA-65"} credential`);
  const pq = await key.makeCredential({ ...C, challenge: w.challenge, alg: pqAlg, pin: pin! });
  o.touch("bind the two keys (the key shows LINK KEYS where it has a screen)");
  const bound = await key.approve({ ...C, challenge: challengeFor(pqBindHash(hw.id, pq.id, spkiSha256OfCose(publicKeyOf(pq)))), hwId: hw.id, pqId: pq.id, pin: pin!, bind: true });
  const fin = await finishPqLeg(db, { partner: hw.id, credential: pq, partner_binding: bound.credential, pq_binding: bound.pq });
  if (!fin.ok) stop("bind", `Purser refused the binding: ${fin.reason}`);
  rec.pq = fp(pq.id);
  ok("bind", `post-quantum leg bound (id ${rec.pq}): ${fin.ok ? fin.label : ""}`);

  // 5. A fictional payment above the limit, and its exact terms.
  const expires = new Date(now().getTime() + 3_600_000).toISOString().replace(/\.\d{3}Z$/, "Z");
  const terms: Terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: "P-0042", expires_at: expires, payee: "Demo Supplier GmbH", iban: "DE89370400440532013000", invoice_no: "DS-2026-0042", amount: "1850.00", currency: "EUR" };
  createProposal(db, { terms, createdBy: "payer" });
  const hash = termsHash(terms);
  rec.termsSha256 = hash;

  // 6. Refusal on the key: one cent more after the hash was taken. The key must refuse, and sign nothing.
  const cent = { ...terms, amount: "1850.01" };
  o.touch("nothing: the key must refuse terms with one cent changed (do not touch)");
  try {
    await key.approve({ ...C, challenge: challengeFor(hash), hwId: hw.id, pqId: pq.id, pin: pin!, terms: canonicalTerms(cent) });
    stop("one cent changed (key)", "the key signed terms whose hash is not the challenge");
  } catch (e) {
    if (e instanceof CeremonyStop) throw e;
    if (!(e instanceof PurserKeyError) || e.code !== "challenge_mismatch") stop("one cent changed (key)", `refused, but not as the terms changing: ${(e as Error).message}`);
    ok("one cent changed (key)", "refused by the key: challenge_mismatch (0xF1), nothing signed");
  }

  // 7. The approval of the exact terms, both legs in one touch.
  o.touch(`approve EUR 1,850.00 to Demo Supplier GmbH (fictional), terms ${hash.slice(0, 8)}...${hash.slice(-8)}`);
  const signed = await key.approve({ ...C, challenge: challengeFor(hash), hwId: hw.id, pqId: pq.id, pin: pin!, terms: canonicalTerms(terms) });
  rec.counters = [counterOf(signed.credential.response.authenticatorData), counterOf(signed.pq.response.authenticatorData)];

  // 8. Refusal at Purser: the real signature for the terms with one cent changed.
  const wrong = await checkPqLeg(db, { keyId: hw.id, termsSha256: termsHash(cent), pq: signed.pq });
  if (wrong.ok) stop("one cent changed (Purser)", "Purser accepted the post-quantum leg for other terms");
  ok("one cent changed (Purser)", `refused: ${wrong.reason}`);

  // 9. Purser checks both legs over the exact terms; the execution guard checks again before it would pay.
  const leg = await checkPqLeg(db, { keyId: hw.id, termsSha256: hash, pq: signed.pq });
  if (!leg.ok) stop("approve", `post-quantum leg refused: ${leg.reason}`);
  const out = await processAssertion(db, item("assertion", { proposal_id: "P-0042", terms_sha256: hash, credential: signed.credential }, "P-0042"));
  if (out.status !== "approved") stop("approve", `Purser: ${out.status}${"message" in out ? ` (${String(out.message)})` : ""}`);
  if (leg.leg) recordPqAssertion(db, { proposalId: "P-0042", termsSha256: hash, leg: leg.leg, pq: signed.pq, counter: leg.counter });
  beginExecution(db, "P-0042");
  rec.approved = true;
  ok("approve", `approved; both legs verified and the execution guard re-checked them (counters ${rec.counters.join(", ")}); nothing is paid`);
  return rec;
}
