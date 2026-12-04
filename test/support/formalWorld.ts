// The conformance vectors of the approval model (formal/vectors/approval-guard.json) and a test ledger built to a base
// vector: shared by test/formal-approval-conformance.test.ts (the model against the TypeScript guard) and
// test/verified-guard-core.test.ts (the model, the TypeScript guard and the verified Rust core, all three).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "vitest";
import { openDb, type DB } from "../../src/db/open.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../../src/lib/terms.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../../src/passkey/ledger.js";
import { processRegistration, type InboxItem } from "../../src/passkey/process.js";
import { assertionSha256, challengeFor } from "../../src/passkey/webauthn.js";
import { createProposal, nextProposalId } from "../../src/policy/approvals.js";
import { FakeAuthenticator } from "../../src/redteam/authenticator.js";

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

async function enrolCfo(db: DB): Promise<FakeAuthenticator> {
  const phone = new FakeAuthenticator();
  const { window, code } = openEnrolment(db, { rpId: RP, origin: ORIGIN }, NOW);
  const r = await processRegistration(db, item("registration", { code, credential: phone.register({ challenge: window.challenge, origin: ORIGIN, rpId: RP }) }), { label: "max" }, NOW);
  expect(r.status).toBe("pending");
  confirmPasskey(db, fingerprintOf(phone.spkiSha256), NOW);
  return phone;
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
