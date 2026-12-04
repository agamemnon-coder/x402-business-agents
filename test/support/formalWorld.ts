// The conformance vectors of the approval model (formal/vectors/approval-guard.json) and a test ledger built to a vector:
// worldOf for a base vector, shared by test/formal-approval-conformance.test.ts (the model against the TypeScript guard)
// and test/verified-guard-core.test.ts (the model, the TypeScript guard and the verified Rust core, all three); and one
// builder per group whose code is in the tree (notary, payee, hybrid, keylog), used by the conformance test.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { expect } from "vitest";
import { cosign } from "../../notary/src/cosign.js";
import { ibanSha } from "../../src/agents/invoice.js";
import { audit } from "../../src/audit/log.js";
import { checkThenProposePayeeAdd, executePayeeAdd, recordPayeeAddVerification, requestPayeeAdd } from "../../src/ap/vendors.js";
import { openDb, type DB } from "../../src/db/open.js";
import { keyLogSignerFromSeed } from "../../src/keylog/head.js";
import { logEnrolment, logLegEnrolment, logRevocation } from "../../src/keylog/hooks.js";
import { adoptActiveKeys, useKeyLog } from "../../src/keylog/log.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../../src/lib/terms.js";
import { cosignatureSha256, NOTARY_TABLES, notaryRequirement } from "../../src/notary/guard.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../../src/passkey/ledger.js";
import { processAssertion, processRegistration, type InboxItem } from "../../src/passkey/process.js";
import { ensurePqLegTables, finishPqLeg, legById, pqBindHash, PQ_AUTHENTICATOR_AAGUID, recordPqAssertion, startPqLeg } from "../../src/passkey/pqLeg.js";
import { assertionSha256, challengeFor } from "../../src/passkey/webauthn.js";
import { createProposal, nextProposalId } from "../../src/policy/approvals.js";
import { COOLING_HOURS_KEY } from "../../src/policy/payeeCooling.js";
import { FakeAuthenticator } from "../../src/redteam/authenticator.js";
import { FakeAirwallex } from "../fakes/airwallex.js";
import { notaryWorld, type NotaryName } from "./notaryWorld.js";
import { SoftLeg } from "./pqLeg.js";
import { standInBank } from "./standInBank.js";

export const ROOT = join(__dirname, "..", "..");
const RP = "purser.example";
const ORIGIN = `https://${RP}`;
export const NOW = new Date("2026-12-04T10:00:00Z");

export type Approval = { t: string; k: string; legs: string[] } | { t: "none"; k: "none"; legs: [] };
export interface View {
  t: string; sha: string; appr: Approval; sigs: [string, string, string][]; log: { ev: string; k: string; ty: string; how: string }[];
  logOk: boolean; cooled: string[]; rows: [string, string, number][]; cos: [string, string][]; payee: string; tier: Record<string, string>;
  dbKeys: string[]; dbType: Record<string, string>;
}
export interface Vector { group: string; view: View; pass: boolean; refusal: string }
export const vectorsFile = (): { groups: Record<string, { vectors: number; pass: number }>; vectors: Vector[] } =>
  JSON.parse(readFileSync(join(ROOT, "formal/vectors/approval-guard.json"), "utf8")) as { groups: Record<string, { vectors: number; pass: number }>; vectors: Vector[] };

let tickets = 0;
let counter = 0;
const item = (kind: InboxItem["kind"], body: unknown): InboxItem =>
  ({ ticket: `t-${++tickets}`, kind, proposal_id: null, body: JSON.stringify(body), received_at: NOW.toISOString() });

async function enrolCfo(db: DB, at = NOW): Promise<FakeAuthenticator> {
  return enrolKey(db, { label: "max" }, at);
}

/** The model's terms: t0 as proposed, t1 another amount to the same payee, t2 another payee. */
export function termsOf(id: string): Record<string, Terms> {
  const t0 = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: "2026-12-04T11:00:00Z", amount: "12.00", currency: "EUR", vendor: "Bergtex Textil GmbH", invoice_no: "BTX-1" } as Terms;
  return { t0, t1: { ...t0, amount: "9999.00" } as Terms, t2: { ...t0, vendor: "Attacker Ltd" } as Terms };
}
const other = (t: string) => (t === "t0" ? "t1" : "t0");
export const outcome = (f: () => unknown): { pass: true; value: unknown } | { pass: false; why: string } => {
  try { return { pass: true, value: f() }; } catch (e) { return { pass: false, why: (e as Error).message }; }
};

/** A ledger built to a base vector: what an attacker with write access to the database, or the CFO, left there. */
export async function worldOf(v: View): Promise<{ db: DB; id: string; terms: Record<string, Terms> }> {
  const db = openDb(":memory:");
  const cfo = await enrolCfo(db);
  const attacker = new FakeAuthenticator(); // kA: never enrolled
  const id = nextProposalId(db);
  const terms = termsOf(id);
  createProposal(db, { terms: terms.t0!, createdBy: "treasury" as never }, NOW);
  const hash = (t: string) => termsHash(terms[t]!);
  // The stored terms and the hash column, as the vector has them.
  db.prepare("UPDATE proposals SET terms_json = ?, terms_sha256 = ?, status = 'APPROVED' WHERE proposal_id = ?").run(JSON.stringify(terms[v.t]), hash(v.sha), id);
  if (v.appr.t !== "none") {
    const phone = v.appr.k === "kC" ? cfo : attacker;
    if (phone === attacker) {
      // kA is in no log: the attacker writes its key into the passkeys table itself (the enrolment ceremony never
      // sealed it, src/passkey/seal.ts), so the stored signature can name it.
      const row = db.prepare("SELECT * FROM passkeys").get() as Record<string, unknown>;
      const cose = Buffer.from((attacker as unknown as { cosePublicKey: Uint8Array }).cosePublicKey).toString("base64url");
      expect(row.public_key).toBe(Buffer.from((cfo as unknown as { cosePublicKey: Uint8Array }).cosePublicKey).toString("base64url"));
      const probe = attacker.sign({ challenge: challengeFor(hash("t0")), origin: ORIGIN, rpId: RP, counter: 0 });
      db.prepare("INSERT INTO passkeys (credential_id, public_key, counter, transports, rp_id, origin, label, aaguid, registration_json, enrolled_at, status) VALUES (?, ?, 0, NULL, ?, ?, 'mallory', NULL, '{}', ?, 'ACTIVE')")
        .run(probe.id, cose, RP, ORIGIN, "2026-12-01T00:00:00Z");
    }
    // The signature the vector says exists is over the approved terms; otherwise the same key's genuine signature over
    // other terms is filed under them (a signature that does not verify over these terms).
    const exists = v.sigs.some(([l, k, t]) => l === "es" && k === v.appr.k && t === v.appr.t);
    const signedOver = exists ? v.appr.t : other(v.appr.t);
    const credential = phone.sign({ challenge: challengeFor(hash(signedOver)), origin: ORIGIN, rpId: RP, counter: ++counter });
    db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES (?, 'APPROVED', ?, ?, 'passkey', ?, ?)")
      .run(id, hash(v.appr.t), "max (passkey)", hash(v.appr.t).slice(0, 8), NOW.toISOString());
    db.prepare("INSERT INTO passkey_assertions (assertion_sha256, proposal_id, credential_id, terms_sha256, assertion_json, counter, outcome, verified_at) VALUES (?, ?, ?, ?, ?, ?, 'APPROVED', ?)")
      .run(assertionSha256(credential), id, credential.id, hash(v.sha), JSON.stringify(credential), counter, NOW.toISOString());
  }
  if (v.log.some((e) => e.ev === "revoke" && e.k === "kC")) db.prepare("UPDATE passkeys SET status = 'REVOKED'").run();
  return { db, id, terms };
}

// --- notary: the notary quorum (src/notary/guard.ts) -------------------------------------------------------------------

/**
 * The notary group's world for one tier: a ledger with the CFO's passkey approval over a real invoice payment (the
 * model's appr kC with its ES256 signature over t0, BaseLog), a notary policy adopted the real way (genesis pin, the
 * three notaries' receipts), and the invoice in tier B (default tiers) or C. Each vector's co-signature rows are then
 * filed by `notaryRows`.
 */
export async function notaryTierWorld(tier: "B" | "C") {
  return notaryWorld(tier === "C" ? { tiers: ["50.00", "200.00"] } : {});
}
type NotaryTier = Awaited<ReturnType<typeof notaryWorld>>;

/**
 * Files the vector's co-signature rows: for each row <<N, t0, c>> a co-signature by notary N filed under these terms
 * and request id (c: its first or second one, at another time). Where the vector says N's co-signature verifies
 * (<<N, t0>> in cos) it is N's genuine co-signature over exactly these terms; where it does not, it is N's genuine
 * co-signature over other terms (t1's hash), filed under these: a row that does not verify, as a database writer makes.
 */
export function notaryRows(w: NotaryTier, v: View, now: Date): void {
  w.db.exec(NOTARY_TABLES);
  w.db.exec("DELETE FROM notary_cosignatures");
  const terms = JSON.parse((w.db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(w.proposalId) as { terms_json: string }).terms_json) as Terms & { transfer_request_id: string };
  const sha = termsHash(terms);
  const otherSha = termsHash({ ...terms, amount: "9999.00" } as Terms);
  const policy = notaryRequirement(w.db)!.policySha256;
  for (const [n, t, c] of v.rows) {
    if (t !== "t0") throw new Error(`a notary row over ${t}: not in the vectors`);
    const verifies = v.cos.some(([m, u]) => m === n && u === t);
    const at = new Date(now.getTime() - (c === 1 ? 120_000 : 60_000)).toISOString();
    const cos = cosign(w.notaries[n as NotaryName].keys, verifies ? sha : otherSha, policy, terms.transfer_request_id, at);
    const json = JSON.stringify(cos);
    w.db.prepare("INSERT INTO notary_cosignatures VALUES (?, ?, ?, ?, ?, ?, ?)").run(cosignatureSha256(json), w.proposalId, sha, terms.transfer_request_id, cos.key_id, json, at);
  }
}

// --- payee: the new-payee cooling-off (src/policy/payeeCooling.ts) ----------------------------------------------------

const ATTACKER_IBAN = "DE02100100100006820101";
const BERGTEX_IBAN = "DE89370400440532013000";

/** The CFO's passkey signs the exact stored terms of `proposalId`, and Purser records the approval (the real path). */
async function approveByPasskey(db: DB, phone: FakeAuthenticator, proposalId: string, at: Date): Promise<void> {
  const hash = (db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_sha256: string }).terms_sha256;
  const credential = phone.sign({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: ++counter });
  const r = await processAssertion(db, { ...item("assertion", { proposal_id: proposalId, terms_sha256: hash, credential }), proposal_id: proposalId, received_at: at.toISOString() }, at);
  if (r.status !== "approved") throw new Error(`${proposalId} was not approved: ${JSON.stringify(r)}`);
}

/**
 * A ledger built to a payee vector. t0 pays Bergtex, a payee on file from before (no cooling-off); t2 pays a new payee
 * (Attacker Ltd), and the vector's payee state is that payee's:
 *   absent   never added: its account is not on file;
 *   cooling  added (payee_add, signed with the CFO's passkey, run) an hour ago, with the policy's 72-hour cooling-off;
 *   passed   added the same way 73 hours ago: the cooling-off is over;
 *   vetoed   added the same way 73 hours ago, and the CFO blocked the payee in its cooling-off (the policy's counterparty
 *            block, a tightening): refused with the cooling-off over, so by the veto alone.
 * The payment itself (terms[t]) is approved with the CFO's passkey over exactly its terms, as the model's Good(t).
 */
export async function payeeWorldOf(v: View): Promise<{ db: DB; id: string; terms: Terms }> {
  const db = openDb(":memory:");
  const cfo = await enrolCfo(db, new Date(NOW.getTime() - 100 * 3_600_000));
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, '72', ?)").run(COOLING_HOURS_KEY, NOW.toISOString());
  db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_bergtex', 'Bergtex Textil GmbH', ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(BERGTEX_IBAN.slice(-4), ibanSha(BERGTEX_IBAN));
  let attacker = { id: "ben_attacker_never_added", method: "SWIFT" };
  if (v.payee !== "absent") {
    const added = new Date(NOW.getTime() - (v.payee === "cooling" ? 1 : 73) * 3_600_000);
    const req = requestPayeeAdd(db, { vendor: "Attacker Ltd", iban: ATTACKER_IBAN, bic: "PBNKDEFFXXX", source: null }, "treasury", added);
    recordPayeeAddVerification(db, req.add_id, { by: "max", how: "called Attacker Ltd on the number in our records; confirmed the account", actor: "human", address: { street: "Hauptstrasse 1", city: "Berlin", postcode: "10115" } }, added);
    const p = await checkThenProposePayeeAdd(db, standInBank(), req.add_id, "treasury", added);
    await approveByPasskey(db, cfo, p.proposal_id, added);
    await executePayeeAdd(db, new FakeAirwallex(), p.proposal_id, {}, added);
    attacker = db.prepare("SELECT beneficiary_id AS id, method FROM beneficiaries WHERE name = 'Attacker Ltd' AND status = 'ACTIVE'").get() as typeof attacker;
    if (v.payee === "vetoed") db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('counterparty:Attacker Ltd', 'blocked', ?)").run(NOW.toISOString());
  }
  const id = nextProposalId(db);
  const base = termsOf(id);
  const bergtex = { ...base.t0, beneficiary_id: "ben_bergtex", beneficiary_name: "Bergtex Textil GmbH", method: "SWIFT" } as Terms;
  const terms: Record<string, Terms> = { t0: bergtex, t2: { ...bergtex, vendor: "Attacker Ltd", beneficiary_id: attacker.id, beneficiary_name: "Attacker Ltd", method: attacker.method } as Terms };
  createProposal(db, { terms: terms[v.t]!, createdBy: "treasury" as never }, NOW);
  await approveByPasskey(db, cfo, id, NOW);
  return { db, id, terms: terms[v.t]! };
}

// --- hybrid: the hybrid passkey's two legs (src/passkey/pqLeg.ts, pqLegGuard.ts) --------------------------------------

/** A passkey enrolled through the real ceremony (sealed), as `label`: replacing the person's key, or another person's. */
async function enrolKey(db: DB, o: { label: string; replace?: boolean; addPerson?: string }, at: Date): Promise<FakeAuthenticator> {
  const phone = new FakeAuthenticator();
  const { window, code } = openEnrolment(db, { rpId: RP, origin: ORIGIN, ...(o.replace ? { replace: true } : {}), ...(o.addPerson ? { addPerson: o.addPerson } : {}) }, at);
  const r = await processRegistration(db, { ...item("registration", { code, credential: phone.register({ challenge: window.challenge, origin: ORIGIN, rpId: RP }) }), received_at: at.toISOString() }, { label: o.label }, at);
  expect(r.status).toBe("pending");
  confirmPasskey(db, fingerprintOf(phone.spkiSha256), at);
  return phone;
}

/** Binds a post-quantum leg (ML-DSA-65, the Purser PQ Authenticator's bytes) to `hw` the real way (finishPqLeg). */
async function bindLeg(db: DB, hw: FakeAuthenticator, at: Date): Promise<SoftLeg> {
  const leg = new SoftLeg(-49);
  const C = { origin: ORIGIN, rpId: RP };
  const w = startPqLeg(db, { partner: hw.credentialId, ...C }, at);
  const credential = await leg.register({ challenge: w.challenge, ...C });
  const ch = challengeFor(pqBindHash(hw.credentialId, leg.id, leg.spkiSha256));
  const r = await finishPqLeg(db, { partner: hw.credentialId, credential, partner_binding: hw.sign({ challenge: ch, ...C, counter: ++counter }), pq_binding: await leg.sign({ challenge: ch, ...C }) }, at);
  if (!r.ok) throw new Error(`the leg was not bound: ${r.reason}`);
  return leg;
}

/**
 * Files an approval of `id` as the ledger keeps it: the approval row over hash(appr.t), and for each leg of the approval
 * key a stored signature: over appr.t where the vector says that leg's signature exists, otherwise the same key's
 * genuine signature over other terms filed under these (one that does not verify), as worldOf does for ES256. A key
 * without a post-quantum leg (`leg` null) has no ML-DSA signature to file.
 */
async function fileApproval(db: DB, id: string, terms: Record<string, Terms>, v: View, hw: FakeAuthenticator, leg: SoftLeg | null, at: Date): Promise<void> {
  const hash = (t: string) => termsHash(terms[t]!);
  const signs = (l: string) => v.sigs.some(([x, k, t]) => x === l && k === v.appr.k && t === v.appr.t);
  const C = { origin: ORIGIN, rpId: RP };
  const es = hw.sign({ challenge: challengeFor(hash(signs("es") ? v.appr.t : other(v.appr.t))), ...C, counter: ++counter });
  db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES (?, 'APPROVED', ?, ?, 'passkey', ?, ?)")
    .run(id, hash(v.appr.t), "max (passkey)", hash(v.appr.t).slice(0, 8), at.toISOString());
  db.prepare("INSERT INTO passkey_assertions (assertion_sha256, proposal_id, credential_id, terms_sha256, assertion_json, counter, outcome, verified_at) VALUES (?, ?, ?, ?, ?, ?, 'APPROVED', ?)")
    .run(assertionSha256(es), id, es.id, hash(v.sha), JSON.stringify(es), counter, at.toISOString());
  if (!leg) return;
  const pq = await leg.sign({ challenge: challengeFor(hash(signs("ml") ? v.appr.t : other(v.appr.t))), ...C });
  const row = legById(db, leg.id)!;
  recordPqAssertion(db, { proposalId: id, termsSha256: hash(v.sha), leg: row, pq, counter: row.counter + 1 }, at);
}

/**
 * A ledger built to a hybrid vector (HybLog): the CFO's classical passkey kC enrolled first (a new company: "require
 * hybrid approvals" on), then the CFO's hybrid key kH enrolled to replace it (kC revoked when kH is confirmed) and its
 * post-quantum leg bound; the payment t0 approved, by kC or kH as the vector says, with the legs it has.
 */
export async function hybridWorldOf(v: View): Promise<{ db: DB; id: string; terms: Record<string, Terms> }> {
  const db = openDb(":memory:");
  const kC = await enrolKey(db, { label: "max" }, new Date(NOW.getTime() - 3 * 3_600_000));
  const kH = await enrolKey(db, { label: "max", replace: true }, new Date(NOW.getTime() - 2 * 3_600_000));
  const leg = await bindLeg(db, kH, new Date(NOW.getTime() - 3_600_000));
  const id = nextProposalId(db);
  const terms = termsOf(id);
  createProposal(db, { terms: terms.t0!, createdBy: "treasury" as never }, NOW);
  db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(id);
  await fileApproval(db, id, terms, v, v.appr.k === "kH" ? kH : kC, v.appr.k === "kH" ? leg : null, NOW);
  return { db, id, terms };
}


/**
 * A leg bound to `hw` before operator keys were refused a leg: its row, its pq_leg.enrolled audit row and its key-log
 * entry (logLegEnrolment, a pq_approval_key on the engine's pq_bound word), as completeLegBinding wrote them then.
 */
export function legacyLeg(db: DB, hw: FakeAuthenticator, leg: SoftLeg, at: Date): void {
  ensurePqLegTables(db);
  const cose = Buffer.from(isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 7], [3, -49], [-1, leg.publicKey]]))).toString("base64url");
  db.transaction(() => {
    db.prepare(`INSERT INTO pq_legs (credential_id, partner_credential_id, public_key, spki_sha256, alg, aaguid, counter, rp_id, origin, label, binding_json, enrolled_at, status)
      VALUES (?, ?, ?, ?, -49, ?, 0, ?, ?, 'anna', '{}', ?, 'ACTIVE')`).run(leg.id, hw.credentialId, cose, leg.spkiSha256, PQ_AUTHENTICATOR_AAGUID, RP, ORIGIN, at.toISOString());
    audit(db, "human", "pq_leg.enrolled", leg.id, { partner: hw.credentialId, alg: "ML-DSA-65", aaguid: PQ_AUTHENTICATOR_AAGUID, spki_sha256: leg.spkiSha256, requirement: "on" }, at);
    logLegEnrolment(db, { credential_id: leg.id, public_key: cose, rp_id: RP, origin: ORIGIN, partner: hw.credentialId }, at);
  })();
}

// --- keylog: the approver-key log (src/keylog/log.ts) ------------------------------------------------------------------

/**
 * A ledger built to a keylog vector, with the company's key log on (useKeyLog, a log key from a fixed test seed): the
 * CFO's key kC enrolled and logged as the log's first key; kA enrolled through the ceremony as another person and logged
 * on an operator's word (logEnrolment, "cosigned") with its 72-hour cooling-off, 73 hours ago when the vector has it
 * cooled, an hour ago when not. A hybrid kA: binding a leg to it is refused (an operator's key binds no leg), so it is
 * one bound before that rule (legacyLeg: the leg, its audit row and its key-log entry as the binding wrote them then).
 * A revoked kA is revoked in the log alone (logRevocation,
 * "veto"), its database row left ACTIVE, so only the log refuses it. A log that is not consistent (logOk false): Purser
 * last saw a head of another log of the same size (a fork). The payment t0 is approved by the vector's key with its legs.
 */
export async function keylogWorldOf(v: View): Promise<{ db: DB; id: string; terms: Record<string, Terms> }> {
  const db = openDb(":memory:");
  const signer = keyLogSignerFromSeed(Buffer.alloc(32, 7), "0f".repeat(16));
  const on = (lastSeen: { size: number; root: string } | null) => useKeyLog(db, { tenantId: "t_formal", logId: signer.logId, pinned: signer, signer, lastSeen });
  on(null);
  const hour = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
  const kC = await enrolKey(db, { label: "max" }, hour(100));
  expect(adoptActiveKeys(db, hour(100))).toBe(1);
  const cooled = v.cooled.includes("kA");
  const enrolled = cooled ? hour(73) : hour(1);
  const kA = await enrolKey(db, { label: "anna", addPerson: "anna" }, enrolled);
  db.transaction(() => logEnrolment(db, { credential_id: kA.credentialId, replaces: null, how: "cosigned", by: "an operator", notBefore: new Date(enrolled.getTime() + 72 * 3_600_000).toISOString() }, enrolled))();
  let leg: SoftLeg | null = null;
  if (v.log.some((e) => e.ev === "enrol" && e.k === "kA" && e.ty === "hybrid")) {
    // Binding a leg to an operator's key is refused, cooled off or not; the hybrid kA is one bound before that rule.
    await expect(bindLeg(db, kA, hour(0.5))).rejects.toThrow(/does not hold as the CFO's and active: approval key .* (was enrolled on an operator's word and approves nothing before|was enrolled on an operator's word \(cosigned\), not by the CFO)/);
    leg = new SoftLeg(-49);
    legacyLeg(db, kA, leg, hour(0.5));
  }
  if (v.log.some((e) => e.ev === "revoke" && e.k === "kA")) db.transaction(() => logRevocation(db, { credential_id: kA.credentialId, how: "veto", by: "max" }, new Date(enrolled.getTime() + 60_000)))();
  const entries = (db.prepare("SELECT COUNT(*) AS n FROM keylog_entries").get() as { n: number }).n;
  // Purser's last seen head: none (this log, consistent), or one of another log of the same size (a fork).
  on(v.logOk ? null : { size: entries, root: createHash("sha256").update("another log").digest("hex") });
  const id = nextProposalId(db);
  const terms = termsOf(id);
  createProposal(db, { terms: terms.t0!, createdBy: "treasury" as never }, NOW);
  db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(id);
  await fileApproval(db, id, terms, v, v.appr.k === "kA" ? kA : kC, v.appr.k === "kA" ? leg : null, NOW);
  return { db, id, terms };
}
