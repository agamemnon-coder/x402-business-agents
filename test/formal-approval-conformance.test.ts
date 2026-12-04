// Model and code cannot drift apart silently (docs/evidence/formal-model.md, "Linked to the code"). The vectors in
// formal/vectors/approval-guard.json are what the model's execution guard (formal/ApprovalGuard.tla, the operator the
// state machine PurserApproval.tla runs) decides on each input, as TLC printed it; npm run formal fails while the file
// differs from TLC's output. Here every vector of a group whose code is on this branch is replayed against the REAL
// guard: a test ledger is built to the vector (the stored terms and hash column, the approval row, the stored passkey
// signature, a revoked or unknown key), and beginExecution and hashFirst must decide what the model decides; where they
// pass, the terms they return must be the stored terms the model pays.
//
// Groups whose code is not on this branch yet (the hybrid passkey's two legs, the approver-key log, the notary quorum,
// the new-payee cooling-off) are not replayed: a tripwire fails this test as soon as that code is in the tree and its
// group is still unbound, so a binding is written when the code lands, not forgotten.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../src/passkey/ledger.js";
import { processRegistration, type InboxItem } from "../src/passkey/process.js";
import { assertionSha256, challengeFor } from "../src/passkey/webauthn.js";
import { beginExecution, createProposal, nextProposalId } from "../src/policy/approvals.js";
import { hashFirst } from "../src/policy/hashFirst.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";

const ROOT = join(__dirname, "..");
const RP = "purser.example";
const ORIGIN = `https://${RP}`;
const NOW = new Date("2026-12-04T10:00:00Z");

type Approval = { t: string; k: string; legs: string[] } | { t: "none"; k: "none"; legs: [] };
interface View { t: string; sha: string; appr: Approval; sigs: [string, string, string][]; log: { ev: string; k: string; ty: string; how: string }[];
  logOk: boolean; cooled: string[]; rows: [string, string, number][]; cos: [string, string][]; payee: string; tier: Record<string, string> }
interface Vector { group: string; view: View; pass: boolean; refusal: string }
const file = JSON.parse(readFileSync(join(ROOT, "formal/vectors/approval-guard.json"), "utf8")) as { groups: Record<string, { vectors: number; pass: number }>; vectors: Vector[] };

/** The code each group needs, and whether this branch binds the group to the real guard. */
const GROUPS: Record<string, { code: string[]; bound: boolean; what: string }> = {
  base: { code: ["src/policy/approvals.ts", "src/policy/hashFirst.ts", "src/policy/signedApproval.ts"], bound: true, what: "hash re-check, passkey signature over the exact terms, revoked or unknown key" },
  // The paths the merged branches use (integration, 4 Dec 2026): the leg model of pq-native-passkey with pq-hybrid-passkey's
  // worker kind (src/passkey/pqLeg.ts, its guard src/passkey/pqLegGuard.ts); key-transparency's src/keylog/log.ts;
  // approval-notary and notary-fixes' src/notary/guard.ts; payment-controls-2's src/policy/payeeCooling.ts.
  hybrid: { code: ["src/passkey/pqLeg.ts", "src/passkey/pqLegGuard.ts"], bound: false, what: "the hybrid passkey's ES256 and ML-DSA legs, no downgrade" },
  keylog: { code: ["src/keylog/log.ts"], bound: false, what: "the approver-key log: active at a consistent head, operator keys cool off" },
  notary: { code: ["src/notary/guard.ts"], bound: false, what: "the notary quorum: distinct pinned notaries per tier" },
  payee: { code: ["src/policy/payeeCooling.ts"], bound: false, what: "the new-payee cooling-off" },
};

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
function termsOf(id: string): Record<string, Terms> {
  const t0 = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: "2026-12-04T11:00:00Z", amount: "12.00", currency: "EUR", vendor: "Bergtex Textil GmbH", invoice_no: "BTX-1" } as Terms;
  return { t0, t1: { ...t0, amount: "9999.00" } as Terms, t2: { ...t0, vendor: "Attacker Ltd" } as Terms };
}
const other = (t: string) => (t === "t0" ? "t1" : "t0");
const outcome = (f: () => unknown): { pass: true; value: unknown } | { pass: false; why: string } => {
  try { return { pass: true, value: f() }; } catch (e) { return { pass: false, why: (e as Error).message }; }
};

/** A ledger built to a base vector: what an attacker with write access to the database, or the CFO, left there. */
async function worldOf(v: View): Promise<{ db: DB; id: string; terms: Record<string, Terms> }> {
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

describe("the model's guard and the real guard decide alike (formal/vectors/approval-guard.json)", () => {
  it("the vectors file is the model's, with every group named here", () => {
    expect(file.vectors.length).toBeGreaterThan(300);
    expect(Object.keys(file.groups).sort()).toEqual(Object.keys(GROUPS).sort());
    for (const [g, n] of Object.entries(file.groups)) expect(file.vectors.filter((v) => v.group === g)).toHaveLength(n.vectors);
    // Both verdicts occur in every group: a vector set where everything passes (or nothing does) proves little.
    for (const [g, n] of Object.entries(file.groups)) expect([g, n.pass > 0 && n.pass < n.vectors]).toEqual([g, true]);
  });

  const base = file.vectors.filter((v) => v.group === "base");
  it(`replays the ${base.length} base vectors against beginExecution and hashFirst`, async () => {
    let passed = 0;
    for (const v of base) {
      const { db, id, terms } = await worldOf(v.view);
      const first = outcome(() => hashFirst(db, id, NOW));
      const begin = outcome(() => beginExecution(db, id, () => {}, NOW));
      const got = { vector: v.view, hashFirst: first.pass, beginExecution: begin.pass };
      expect(got).toEqual({ vector: v.view, hashFirst: v.pass, beginExecution: v.pass });
      if (begin.pass) {
        // What the real guard hands the executor is the stored terms the model pays, and the CFO signed exactly them.
        expect(begin.value).toEqual(terms[v.view.t]);
        expect(v.view.appr.t).toBe(v.view.t);
        passed++;
      }
      db.close();
    }
    expect(passed).toBe(file.groups.base!.pass);
  }, 120_000);

  it("tripwire: a group's code in the tree is bound to its vectors", () => {
    for (const [g, spec] of Object.entries(GROUPS)) {
      const present = spec.code.every((p) => existsSync(join(ROOT, p)));
      // An unbound group whose code has landed fails here: write its binding in this file (worldOf for that group).
      expect({ group: g, what: spec.what, codePresent: present, bound: spec.bound || !present }).toEqual({ group: g, what: spec.what, codePresent: present, bound: true });
    }
  });
});
