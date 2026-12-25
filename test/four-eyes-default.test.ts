// Controls A2 (5 Dec 2026): four eyes is ON by default for a business account in Purser Cloud. A real company's engine
// writes Purser Cloud's defaults where it has no value yet (src/policy/companyDefaults.ts CLOUD_COMPANY_DEFAULTS):
// above EUR 10,000.00 a payment needs the passkeys of two different people, counted by the existing rule
// (src/policy/samePeople.ts: the same account, or the same name, is one person). A /try test company sets it off,
// labelled as the demo's own value; a threshold the CFO set is never overwritten.
// Breaks if a payment above the default threshold is approved by one person, by two keys of one account, or by two
// accounts under one name; if a payment at or below it needs two; or if the default overwrites the company's own value.
import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { openEnrolment, recordPasskey } from "../src/passkey/ledger.js";
import { applyCompanyDefaults, CLOUD_COMPANY_DEFAULTS, FOUR_EYES_DEFAULT_EUR, SYSTEM_DEFAULT_EVENT, TRY_DEMO_DEFAULTS } from "../src/policy/companyDefaults.js";
import { createProposal, decide, nextProposalId } from "../src/policy/approvals.js";
import { fourEyes } from "../src/policy/fourEyes.js";
import { policyValue } from "../src/policy/rules.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { cosePublicKeyOf, TEST_ORIGIN, TEST_RP } from "./support/signedApproval.js";
import { approvalHashOf } from "../src/metal/ownersExecute.js";
import { assertionSha256, challengeFor } from "../src/passkey/webauthn.js";

const T0 = new Date("2026-12-05T09:00:00Z");
let counter = 0;

/** A real company in Purser Cloud, as its engine's seed starts it. */
function business(): DB {
  const db = openDb(":memory:");
  applyCompanyDefaults(db, CLOUD_COMPANY_DEFAULTS, T0);
  db.exec("CREATE TABLE IF NOT EXISTS engine_passkey_people (credential_id TEXT PRIMARY KEY, person TEXT NOT NULL)");
  return db;
}
function key(db: DB, label: string, account: string | null): FakeAuthenticator {
  const auth = new FakeAuthenticator();
  const first = !db.prepare("SELECT 1 FROM passkeys WHERE status = 'ACTIVE' LIMIT 1").get();
  const how = first ? {} : /^[a-z][a-z0-9-]+$/.test(label) ? { addPerson: label } : { extraKey: label };
  const { window } = openEnrolment(db, { rpId: TEST_RP, origin: TEST_ORIGIN, ...how }, T0);
  recordPasskey(db, { window, credentialId: auth.credentialId, publicKey: cosePublicKeyOf(auth), counter: 0, transports: null, aaguid: null, registrationJson: "{}", label }, T0);
  if (account) db.prepare("INSERT INTO engine_passkey_people (credential_id, person) VALUES (?, ?)").run(auth.credentialId, account);
  return auth;
}
function payment(db: DB, amount: string): string {
  const id = nextProposalId(db);
  const terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: new Date(T0.getTime() + 7_200_000).toISOString().replace(/\.\d{3}Z$/, "Z"), amount, currency: "EUR", vendor: "Bergtex Textil GmbH", invoice_no: `BTX-${id}`, iban_last4: "3000", bic: "COBADEFFXXX" } as Terms;
  createProposal(db, { terms, createdBy: "treasury" }, T0);
  return id;
}
function approve(db: DB, id: string, label: string, auth: FakeAuthenticator): string {
  const p = db.prepare("SELECT kind, terms_json, terms_sha256 FROM proposals WHERE proposal_id = ?").get(id) as { kind: string; terms_json: string; terms_sha256: string };
  const signed = approvalHashOf(p);
  const response = auth.sign({ challenge: challengeFor(signed), origin: TEST_ORIGIN, rpId: TEST_RP, counter: ++counter });
  const sha = assertionSha256(response);
  try {
    return db.transaction((): string => {
      const r = decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver: label, method: "passkey", signedSha256: signed, passkey: { credentialId: auth.credentialId, assertionSha256: sha } }, T0);
      db.prepare("INSERT INTO passkey_assertions (assertion_sha256, proposal_id, credential_id, terms_sha256, assertion_json, counter, outcome, verified_at) VALUES (?, ?, ?, ?, ?, ?, 'APPROVED', ?)")
        .run(sha, id, auth.credentialId, p.terms_sha256, JSON.stringify(response), counter, T0.toISOString());
      return r;
    })();
  } catch (e) { return (e as Error).message; }
}
const status = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;

describe("four eyes on by default for a business account (A2)", () => {
  it("starts a real company at EUR 10,000.00, labelled as Purser Cloud's default; a /try test company at off, labelled as the demo's", () => {
    const db = business();
    expect(FOUR_EYES_DEFAULT_EUR).toBe("10000.00");
    expect(policyValue(db, "approval.four_eyes_eur")).toBe("10000.00");
    const rec = JSON.parse((db.prepare("SELECT payload_json FROM audit_log WHERE event = ? AND subject = 'approval.four_eyes_eur'").get(SYSTEM_DEFAULT_EVENT) as { payload_json: string }).payload_json) as { label: string };
    expect(rec.label).toMatch(/Purser Cloud's secure default/);
    const demo = openDb(":memory:");
    applyCompanyDefaults(demo, TRY_DEMO_DEFAULTS, T0);
    expect(policyValue(demo, "approval.four_eyes_eur")).toBe("");
  });

  it("an existing company gets it at its engine's next start, but a value the company already has is never overwritten", () => {
    const old = openDb(":memory:");
    old.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('approval.cooldown_minutes', '10', ?)").run(T0.toISOString());
    expect(applyCompanyDefaults(old, CLOUD_COMPANY_DEFAULTS, T0)).toEqual(["approval.four_eyes_eur", "payee.callback_verify", "approval.pq_required", "approval.pq_large_eur"]);
    const own = openDb(":memory:");
    own.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('approval.four_eyes_eur', '2500.00', ?)").run(T0.toISOString());
    applyCompanyDefaults(own, CLOUD_COMPANY_DEFAULTS, T0);
    expect(policyValue(own, "approval.four_eyes_eur")).toBe("2500.00");
  });

  it("above the threshold one person is not enough; two different people are", () => {
    const db = business();
    const carla = key(db, "carla", "u-1");
    const anna = key(db, "anna", "u-2");
    const big = payment(db, "10000.01");
    expect(fourEyes(db, { kind: "invoice_payment", terms_json: (db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(big) as { terms_json: string }).terms_json })).toBe(true);
    expect(approve(db, big, "carla", carla)).toBe("PENDING_APPROVAL");
    expect(status(db, big)).toBe("PENDING_APPROVAL");
    expect(approve(db, big, "anna", anna)).toBe("APPROVED");
    // At the threshold, one person approves.
    const at = payment(db, "10000.00");
    expect(approve(db, at, "carla", carla)).toBe("APPROVED");
  });

  it("refuses the same person twice: two keys of one account, or two accounts under one name", () => {
    const db = business();
    const carla = key(db, "carla", "u-1");
    const ferreira = key(db, "ferreira", "u-1");
    const big = payment(db, "25000.00");
    expect(approve(db, big, "carla", carla)).toBe("PENDING_APPROVAL");
    expect(approve(db, big, "ferreira", ferreira)).toMatch(/the same account as carla.*a second person must approve it/);
    expect(status(db, big)).toBe("PENDING_APPROVAL");

    const db2 = business();
    const max = key(db2, "max", "u-1");
    const max2 = key(db2, "Max (laptop)", "u-9");
    const p2 = payment(db2, "25000.00");
    expect(approve(db2, p2, "max", max)).toBe("PENDING_APPROVAL");
    expect(approve(db2, p2, "Max (laptop)", max2)).toMatch(/already approved.*a second person/);
    expect(status(db2, p2)).toBe("PENDING_APPROVAL");
  });

  // docs/cfo-policy.md "A company with one person who may sign", docs/security/fraud-defense.md and /faq say this.
  it("one signer alone neither adds a supplier nor switches four eyes off; what another person proposed, one signature approves", () => {
    const db = business();
    const olaf = key(db, "olaf", "u-1");
    const file = (terms: Record<string, unknown>): string => {
      const id = nextProposalId(db);
      createProposal(db, { terms: { schema: TERMS_SCHEMA, proposal_id: id, expires_at: "2026-12-05T11:00:00Z", ...terms } as unknown as Terms, createdBy: "human" }, T0);
      return id;
    };
    const off = (by: string) => file({ kind: "policy_change", proposed_by: by, changes: [{ key: "approval.four_eyes_eur", from: "10000.00", to: "" }] });
    const add = file({ kind: "payee_add", add_id: "A-0001", vendor: "Bergtex Textil GmbH", iban: "DE89370400440532013000" });
    expect(approve(db, add, "olaf", olaf)).toBe("PENDING_APPROVAL");
    expect(approve(db, add, "olaf", olaf)).toMatch(/a second person must approve it/);
    expect(status(db, add)).toBe("PENDING_APPROVAL");
    const own = off("olaf");
    expect(approve(db, own, "olaf", olaf)).toMatch(/cannot approve it \(segregation of duties\)/);
    expect(status(db, own)).toBe("PENDING_APPROVAL");
    expect(approve(db, off("anna"), "olaf", olaf)).toBe("APPROVED");
  });
});
