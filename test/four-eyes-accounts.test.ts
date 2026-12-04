// Four eyes by account AND by name (money path, src/policy/samePeople.ts): two keys are one person when they share an
// account (Purser Cloud's engine_passkey_people) OR a name as four eyes reads it. Accounts only ever add merges, so the
// count is never more than the name rule alone gave. Everywhere it is counted: decide() (the second signature), the
// execution guard (src/policy/signedApproval.ts), the re-verification (src/passkey/webauthn.ts) and the second approver
// of a large payment (src/policy/secondChannel.ts).
// Breaks if one account's two differently labelled keys ever count as two people; if two accounts under one name ever
// count as two (an owner's second account under their own name is not a second pair of eyes); if a key with an account
// and one without, under one name, are ever two; or if a count ever splits a group.
import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { openEnrolment, recordPasskey } from "../src/passkey/ledger.js";
import { beginExecution, createProposal, decide, nextProposalId } from "../src/policy/approvals.js";
import { countPeople, sameSigner } from "../src/policy/samePeople.js";
import { confirmSecondChannel, openSecondChannel, SECOND_CHANNEL_KEY } from "../src/policy/secondChannel.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { cosePublicKeyOf, TEST_ORIGIN, TEST_RP } from "./support/signedApproval.js";
import { approvalHashOf } from "../src/metal/ownersExecute.js";
import { assertionSha256, challengeFor } from "../src/passkey/webauthn.js";

const T0 = new Date("2026-12-04T09:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
let counter = 0;

function company(): DB {
  const db = openDb(":memory:");
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('approval.four_eyes_eur', '500.00', ?)").run(T0.toISOString());
  db.exec("CREATE TABLE IF NOT EXISTS engine_passkey_people (credential_id TEXT PRIMARY KEY, person TEXT NOT NULL)");
  return db;
}
/** A key labelled `label`: the first one, another person (a bare name), or another key under a name ("carla (finance)"). */
function key(db: DB, label: string, account: string | null): FakeAuthenticator {
  const auth = new FakeAuthenticator();
  const first = !db.prepare("SELECT 1 FROM passkeys WHERE status = 'ACTIVE' LIMIT 1").get();
  const how = first ? {} : /^[a-z][a-z0-9-]+$/.test(label) ? { addPerson: label } : { extraKey: label };
  const { window } = openEnrolment(db, { rpId: TEST_RP, origin: TEST_ORIGIN, ...how }, T0);
  recordPasskey(db, { window, credentialId: auth.credentialId, publicKey: cosePublicKeyOf(auth), counter: 0, transports: null, aaguid: null, registrationJson: "{}", label }, T0);
  if (account) db.prepare("INSERT INTO engine_passkey_people (credential_id, person) VALUES (?, ?)").run(auth.credentialId, account);
  return auth;
}
function payment(db: DB, amount = "1850.00"): string {
  const id = nextProposalId(db);
  const terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: at(120).toISOString().replace(/\.\d{3}Z$/, "Z"), amount, currency: "EUR", vendor: "Bergtex Textil GmbH", invoice_no: `BTX-${id}`, iban_last4: "3000", bic: "COBADEFFXXX" } as Terms;
  createProposal(db, { terms, createdBy: "treasury" }, T0);
  return id;
}
/** Each key, in turn, signs the payment's terms and decide() records it (the helper's key is looked up by label). */
function signAll(db: DB, id: string, keys: [string, FakeAuthenticator][]): string[] {
  return keys.map(([label, auth]) => {
    try { return approveSignedWith(db, id, label, auth); } catch (e) { return (e as Error).message; }
  });
}
/** `auth` (labelled `label`) signs the exact terms of `id`; the approval and the signature are recorded together. */
function approveSignedWith(db: DB, id: string, label: string, auth: FakeAuthenticator): string {
  const p = db.prepare("SELECT kind, terms_json, terms_sha256 FROM proposals WHERE proposal_id = ?").get(id) as { kind: string; terms_json: string; terms_sha256: string };
  const signed = approvalHashOf(p);
  const response = auth.sign({ challenge: challengeFor(signed), origin: TEST_ORIGIN, rpId: TEST_RP, counter: ++counter });
  const sha = assertionSha256(response);
  return db.transaction((): string => {
    const r = decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver: label, method: "passkey", signedSha256: signed, passkey: { credentialId: auth.credentialId, assertionSha256: sha } }, T0);
    db.prepare("INSERT INTO passkey_assertions (assertion_sha256, proposal_id, credential_id, terms_sha256, assertion_json, counter, outcome, verified_at) VALUES (?, ?, ?, ?, ?, ?, 'APPROVED', ?)")
      .run(sha, id, auth.credentialId, p.terms_sha256, JSON.stringify(response), counter, T0.toISOString());
    return r;
  })();
}
const status = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
const run = (db: DB, id: string) => { try { beginExecution(db, id, () => {}, at(5)); return "runs"; } catch (e) { return (e as Error).message; } };
const sign = (auth: FakeAuthenticator, challenge: string) => auth.sign({ challenge, origin: TEST_ORIGIN, rpId: TEST_RP, counter: ++counter });

describe("who is one person (the rule, as src/passkey/pqLegRecovery.ts sameWho)", () => {
  it("one account is one person whatever its keys' names; one name is one person whatever its accounts; mixed by the name", () => {
    expect(sameSigner({ name: "carla", account: "u-1" }, { name: "ferreira", account: "u-1" })).toBe(true);
    expect(sameSigner({ name: "carla", account: "u-1" }, { name: "carla", account: "u-2" })).toBe(true);
    expect(sameSigner({ name: "carla", account: "u-1" }, { name: "Carla (finance)", account: "u-2" })).toBe(true);
    expect(sameSigner({ name: "carla", account: "u-1" }, { name: "anna", account: "u-2" })).toBe(false);
    expect(sameSigner({ name: "carla", account: "u-1" }, { name: "Carla", account: null })).toBe(true);
    expect(sameSigner({ name: "carla", account: null }, { name: "anna", account: null })).toBe(false);
    expect(sameSigner({ name: "carla", account: null }, { name: " CARLA ", account: null })).toBe(true);
  });

  it("counts by merging, never splitting: a chain through a key without an account is one person", () => {
    expect(countPeople([{ name: "carla", account: "u-1" }, { name: "ferreira", account: "u-1" }])).toBe(1);
    expect(countPeople([{ name: "carla", account: "u-1" }, { name: "carla", account: "u-2" }])).toBe(1);
    expect(countPeople([{ name: "carla", account: "u-1" }, { name: "carla", account: null }, { name: "carla", account: "u-2" }])).toBe(1);
    // Transitive: anna shares carla's account, u-3 shares anna's name: those three are one; bob is another.
    expect(countPeople([{ name: "carla", account: "u-1" }, { name: "anna", account: "u-1" }, { name: "anna", account: "u-3" }, { name: "bob", account: "u-4" }])).toBe(2);
    // Case-folded names are one (before, the guard's label set told "carla" from "Carla").
    expect(countPeople([{ name: "carla", account: null }, { name: "Carla", account: null }])).toBe(1);
    expect(countPeople([])).toBe(0);
  });
});

describe("decide() and the execution guard count people by account", () => {
  it("one account with two differently labelled passkeys counts once: the second signature is refused, and the guard refuses a forged pair", () => {
    const db = company();
    const carla = key(db, "carla", "u-1");
    const ferreira = key(db, "ferreira", "u-1");
    const id = payment(db);
    const [first, second] = signAll(db, id, [["carla", carla], ["ferreira", ferreira]]);
    expect(first).toBe("PENDING_APPROVAL");
    expect(second).toMatch(/ferreira \(the same account as carla\) already approved .*a second person must approve it/);
    expect(status(db, id)).toBe("PENDING_APPROVAL");
  });

  it("the guard: two names approved before the accounts were known; once both keys are one account, the payment does not run", () => {
    const db = company();
    const carla = key(db, "carla", null);
    const ferreira = key(db, "ferreira", null);
    const id = payment(db);
    expect(signAll(db, id, [["carla", carla], ["ferreira", ferreira]])).toEqual(["PENDING_APPROVAL", "APPROVED"]);
    db.prepare("INSERT INTO engine_passkey_people (credential_id, person) VALUES (?, 'u-1'), (?, 'u-1')").run(carla.credentialId, ferreira.credentialId);
    expect(run(db, id)).toMatch(/needs the passkey signatures of 2 different people, and 1 verifies \(keys of one account count as one person\)/);
    expect(status(db, id)).toBe("APPROVED");
  });

  /** Both keys' genuine signatures over the payment's terms, and the approval naming both: what a two-account approval stores. */
  function approvedByBoth(db: DB, id: string, first: [string, FakeAuthenticator], second: [string, FakeAuthenticator]): void {
    expect(approveSignedWith(db, id, first[0], first[1])).toBe("PENDING_APPROVAL");
    const p = db.prepare("SELECT kind, terms_json, terms_sha256 FROM proposals WHERE proposal_id = ?").get(id) as { kind: string; terms_json: string; terms_sha256: string };
    const response = second[1].sign({ challenge: challengeFor(approvalHashOf(p)), origin: TEST_ORIGIN, rpId: TEST_RP, counter: ++counter });
    db.prepare("INSERT INTO passkey_assertions (assertion_sha256, proposal_id, credential_id, terms_sha256, assertion_json, counter, outcome, verified_at) VALUES (?, ?, ?, ?, ?, ?, 'APPROVED', ?)")
      .run(assertionSha256(response), id, second[1].credentialId, p.terms_sha256, JSON.stringify(response), counter, T0.toISOString());
    db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES (?, 'APPROVED', ?, ?, 'passkey', ?, ?)").run(id, p.terms_sha256, `${first[0]} + ${second[0]}`, p.terms_sha256.slice(0, 8), T0.toISOString());
    db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(id);
  }

  it("refuses: two accounts with the same display name are one person, at the guard and at decide()", () => {
    const db = company();
    const carla = key(db, "carla", "u-1");
    const namesake = key(db, "carla (finance)", "u-2");
    const id = payment(db);
    // Both keys' genuine signatures stored as a two-person approval: the guard counts one person and the payment never runs.
    approvedByBoth(db, id, ["carla", carla], ["carla (finance)", namesake]);
    expect(run(db, id)).toMatch(/needs the passkey signatures of 2 different people, and 1 verifies/);
    expect(status(db, id)).toBe("APPROVED");
    // decide(): the second account under the same name is the person who already approved; never recorded.
    const id2 = payment(db);
    expect(signAll(db, id2, [["carla", carla], ["carla (finance)", namesake]])).toEqual(["PENDING_APPROVAL", expect.stringMatching(/^carla already approved .*a second person must approve it/)]);
    expect(status(db, id2)).toBe("PENDING_APPROVAL");
    expect(db.prepare("SELECT COUNT(*) AS n FROM cosignatures WHERE proposal_id = ?").get(id2)).toEqual({ n: 1 });
    // Two accounts with two names are two people: the payment runs.
    const anna = key(db, "anna", "u-3");
    const id3 = payment(db);
    expect(signAll(db, id3, [["carla", carla], ["anna", anna]])).toEqual(["PENDING_APPROVAL", "APPROVED"]);
    expect(run(db, id3)).toBe("runs");
  });

  it("the mixed case refuses: one key with an account and one without, under one name, are one person (decide and the guard)", () => {
    const db = company();
    const carla = key(db, "carla", "u-1");
    const other = key(db, "carla (finance)", null);
    const id = payment(db);
    const [first, second] = signAll(db, id, [["carla", carla], ["carla (finance)", other]]);
    expect(first).toBe("PENDING_APPROVAL");
    expect(second).toMatch(/^carla already approved .*a second person must approve it/);
    // At the guard: the same two signatures stored as a two-person approval are one person.
    const id2 = payment(db);
    approvedByBoth(db, id2, ["carla", carla], ["carla (finance)", other]);
    expect(run(db, id2)).toMatch(/needs the passkey signatures of 2 different people, and 1 verifies/);
    // And two accounts that ran, once one key's account row is gone (an older key): not two people any more.
    const db2 = company();
    const a = key(db2, "carla", "u-1");
    const b = key(db2, "carla (finance)", "u-2");
    const id3 = payment(db2);
    approvedByBoth(db2, id3, ["carla", a], ["carla (finance)", b]);
    db2.prepare("DELETE FROM engine_passkey_people WHERE credential_id = ?").run(b.credentialId);
    expect(run(db2, id3)).toMatch(/needs the passkey signatures of 2 different people, and 1 verifies/);
  });
});

describe("the second approver of a large payment is another account", () => {
  it("another key of the approver's account is refused; so is another account with the same name; another person confirms", () => {
    const db = company();
    db.prepare("DELETE FROM settings WHERE key = 'approval.four_eyes_eur'").run();
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, '5000.00', ?)").run(SECOND_CHANNEL_KEY, T0.toISOString());
    const cfo = key(db, "cfo", "u-1");
    const mine = key(db, "ferreira", "u-1");
    const namesake = key(db, "cfo (treasury)", "u-2");
    const id = payment(db, "6000.00");
    expect(approveSignedWith(db, id, "cfo", cfo)).toBe("APPROVED");
    const c = openSecondChannel(db, id, "person", at(1));
    expect(() => confirmSecondChannel(db, { nonce: c.nonce, response: sign(mine, c.challenge) }, at(2))).toThrow(/ferreira approved this payment \(with another key of the same account\); a second approver is another person/);
    // Refused: another account under the approver's own display name is the same person (four eyes reads the name too).
    const c2 = openSecondChannel(db, id, "person", at(2));
    expect(() => confirmSecondChannel(db, { nonce: c2.nonce, response: sign(namesake, c2.challenge) }, at(3))).toThrow(/cfo approved this payment; a second approver is another person/);
    // Another account with another name is another person: it confirms.
    const anna = key(db, "anna", "u-3");
    const c4 = openSecondChannel(db, id, "person", at(3));
    expect(confirmSecondChannel(db, { nonce: c4.nonce, response: sign(anna, c4.challenge) }, at(4))).toMatchObject({ channel: "person", person: "anna" });
    // Mixed: a key of the same name without an account is not a second person.
    const db2 = company();
    db2.prepare("DELETE FROM settings WHERE key = 'approval.four_eyes_eur'").run();
    db2.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, '5000.00', ?)").run(SECOND_CHANNEL_KEY, T0.toISOString());
    const cfo2 = key(db2, "cfo", "u-1");
    const bare = key(db2, "cfo (spare)", null);
    const id2 = payment(db2, "6000.00");
    expect(approveSignedWith(db2, id2, "cfo", cfo2)).toBe("APPROVED");
    const c3 = openSecondChannel(db2, id2, "person", at(1));
    expect(() => confirmSecondChannel(db2, { nonce: c3.nonce, response: sign(bare, c3.challenge) }, at(2))).toThrow(/cfo approved this payment; a second approver is another person/);
  });
});
