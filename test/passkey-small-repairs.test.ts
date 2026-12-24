// Five small repairs of the passkey path (24 Dec 2026), each held by a refusal:
//   1. a key enrolled as synced (backup eligible, BE) that signs with its BE flag off approves and runs nothing while
//      approval.device_bound is on: the flag may not change for one credential (WebAuthn Level 3, section 7.2);
//   2. crossOrigin other than false or absent is refused by both verifiers, whatever its type;
//   3. a clientDataJSON our own parser cannot read (a byte-order mark, invalid UTF-8, not an object) is refused at the
//      door, and the door and the execution guard answer the same on every input;
//   4. the counter is a compare-and-set inside the deciding transaction: of two signatures with one counter, one
//      counts; a key revoked while its signature was being checked approves nothing; an authenticator that always
//      reports 0 keeps working.
// Breaks if any of these is accepted again, or if an honest owner is locked out by the repair.
import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { confirmPasskey, openEnrolment, passkeyById } from "../src/passkey/ledger.js";
import { processAssertion, processRegistration, type InboxItem } from "../src/passkey/process.js";
import { challengeFor, verifyStoredSignature } from "../src/passkey/storedSignature.js";
import { verifyApprovalSignature, verifyEnrolmentResponse } from "../src/passkey/webauthn.js";
import { createProposal } from "../src/policy/approvals.js";
import { NOT_DEVICE_BOUND } from "../src/policy/deviceBound.js";
import { approvalSignatureRefusal } from "../src/policy/signedApproval.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";

const RP = "purser.example", ORIGIN = `https://${RP}`, SITE = { origin: ORIGIN, rpId: RP };
const T0 = new Date("2026-12-24T10:00:00Z");
const set = (db: DB, key: string, value: string) =>
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, T0.toISOString());
let tickets = 0;
const item = (kind: InboxItem["kind"], body: unknown, proposalId: string | null = null): InboxItem => ({ ticket: `r-${++tickets}`, kind, proposal_id: proposalId, body: JSON.stringify(body), received_at: T0.toISOString() });

async function enrolled(auth: FakeAuthenticator): Promise<DB> {
  const db = openDb(":memory:");
  const { window, code } = openEnrolment(db, { rpId: RP, origin: ORIGIN }, T0);
  const out = await processRegistration(db, item("registration", { code, credential: auth.register({ challenge: window.challenge, ...SITE }) }), { label: "max" }, T0);
  if (out.status !== "pending") throw new Error(out.message);
  confirmPasskey(db, (db.prepare("SELECT fingerprint FROM passkey_pending").get() as { fingerprint: string }).fingerprint, T0);
  return db;
}
function proposal(db: DB, n = 1): { id: string; hash: string } {
  const id = `P-000${n}`;
  const terms: Terms = { schema: TERMS_SCHEMA, kind: "refund_batch", proposal_id: id, expires_at: "2026-12-24T10:10:00Z", total: `0.6${n}` };
  createProposal(db, { terms, createdBy: "support" }, T0);
  return { id, hash: termsHash(terms) };
}
type Extra = Partial<Parameters<FakeAuthenticator["sign"]>[0]>;
const approve = (db: DB, auth: FakeAuthenticator, p: { id: string; hash: string }, o: Extra = {}) =>
  processAssertion(db, item("assertion", { proposal_id: p.id, terms_sha256: p.hash, credential: auth.sign({ challenge: challengeFor(p.hash), ...SITE, counter: 1, ...o }) }, p.id), T0);
const statusOf = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
const counterOf = (db: DB) => (db.prepare("SELECT counter FROM passkeys").get() as { counter: number }).counter;
const noEnrolmentRecord = (db: DB) => db.prepare("UPDATE passkeys SET registration_json = '{}'").run();

describe("1. a synced key that hides its backup-eligible flag", () => {
  it("approves nothing while approval.device_bound is on", async () => {
    const synced = new FakeAuthenticator(), db = await enrolled(synced), p = proposal(db);
    set(db, "approval.device_bound", "on");
    expect(await approve(db, synced, p, { backupEligible: false })).toMatchObject({ status: "refused", message: NOT_DEVICE_BOUND });
    expect(statusOf(db, p.id)).toBe("PENDING_APPROVAL");
  });

  it("runs nothing either: the execution guard compares with the enrolment too", async () => {
    const synced = new FakeAuthenticator(), db = await enrolled(synced), p = proposal(db);
    expect((await approve(db, synced, p, { backupEligible: false })).status).toBe("approved");
    expect(approvalSignatureRefusal(db, p.id)).toBeNull();
    set(db, "approval.device_bound", "on");
    expect(approvalSignatureRefusal(db, p.id)).toMatch(/backup eligible/);
  });

  it("the guard refuses a signature whose own flag says synced, and leaves one that already ran as it was", async () => {
    const synced = new FakeAuthenticator(), db = await enrolled(synced), p = proposal(db);
    await approve(db, synced, p);
    set(db, "approval.device_bound", "on");
    expect(approvalSignatureRefusal(db, p.id)).toMatch(/backup eligible/);
    db.prepare("UPDATE proposals SET status = 'EXECUTED' WHERE proposal_id = ?").run(p.id);
    expect(approvalSignatureRefusal(db, p.id)).toBeNull();
  });

  it("a key enrolled before the flag was kept: a device-bound signature still approves, unless it once signed as synced", async () => {
    const bound = new FakeAuthenticator("platform", { deviceBound: true }), db = await enrolled(bound), p = proposal(db);
    noEnrolmentRecord(db);
    set(db, "approval.device_bound", "on");
    expect((await approve(db, bound, p)).status).toBe("approved");
    expect(approvalSignatureRefusal(db, p.id)).toBeNull();

    const synced = new FakeAuthenticator(), db2 = await enrolled(synced), first = proposal(db2), second = proposal(db2, 2);
    noEnrolmentRecord(db2);
    expect((await approve(db2, synced, first)).status).toBe("approved");
    set(db2, "approval.device_bound", "on");
    expect(await approve(db2, synced, second, { counter: 2, backupEligible: false })).toMatchObject({ status: "refused", message: NOT_DEVICE_BOUND });
  });

  it("with the setting off, nothing changes for a synced key", async () => {
    const synced = new FakeAuthenticator(), db = await enrolled(synced), p = proposal(db);
    expect((await approve(db, synced, p, { backupEligible: false })).status).toBe("approved");
  });
});

const crossOrigin = (json: string) => (s: string) => Buffer.from(s.replace('"crossOrigin":false', json === "" ? '"x":1' : `"crossOrigin":${json}`));
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);

describe("2 and 3. the client data, at the door and in the guard", () => {
  const cases: [string, (honest: string) => Uint8Array, boolean][] = [
    ["honest", (s) => Buffer.from(s), true],
    ["no crossOrigin at all", crossOrigin(""), true],
    ...["true", '"true"', '"false"', "1", "0", "null", "[]", "{}"].map((v): [string, (h: string) => Uint8Array, boolean] => [`crossOrigin ${v}`, crossOrigin(v), false]),
    ["crossOrigin \"true\" behind a byte-order mark", (s) => Buffer.concat([BOM, crossOrigin("true")(s)]), false],
    ["a byte-order mark before honest client data", (s) => Buffer.concat([BOM, Buffer.from(s)]), false],
    ["bytes that are not UTF-8", (s) => Buffer.concat([Buffer.from(`${s.slice(0, -1)},"y":"`), Buffer.from([0xff, 0xfe]), Buffer.from('"}')]), false],
    ["an array", (s) => Buffer.from(`[${s}]`), false],
    ["null", () => Buffer.from("null"), false],
    ["not JSON", () => Buffer.from("{"), false],
    ["the challenge in an array", (s) => Buffer.from(s.replace(/"challenge":("[^"]+")/, '"challenge":[$1]')), false],
    ["a token binding whose status is an array", (s) => Buffer.from(`${s.slice(0, -1)},"tokenBinding":{"status":["present"]}}`), false],
    ["a token binding of null", (s) => Buffer.from(`${s.slice(0, -1)},"tokenBinding":null}`), false],
    ["a top origin", (s) => Buffer.from(`${s.slice(0, -1)},"topOrigin":"https://evil.example"}`), false],
  ];
  it.each(cases)("%s", async (_name, clientData, ok) => {
    const auth = new FakeAuthenticator(), db = await enrolled(auth), p = proposal(db);
    const pk = passkeyById(db, auth.credentialId)!;
    const signed = auth.sign({ challenge: challengeFor(p.hash), ...SITE, counter: 1, clientData });
    const door = await verifyApprovalSignature(signed, p.hash, pk), guard = verifyStoredSignature(signed, p.hash, pk);
    expect([door.ok, guard.ok], JSON.stringify([door, guard])).toEqual([ok, ok]);
  });

  it("the same bytes written as another base64url (a stray last character) get one answer from both", async () => {
    const auth = new FakeAuthenticator(), db = await enrolled(auth), p = proposal(db), pk = passkeyById(db, auth.credentialId)!;
    const honest = auth.sign({ challenge: challengeFor(p.hash), ...SITE, counter: 1 });
    for (const part of ["clientDataJSON", "authenticatorData", "signature"] as const) for (const tail of ["A", "AA", "AAA", "=", "+"]) {
      const r = { ...honest, response: { ...honest.response, [part]: honest.response[part] + tail } };
      const door = (await verifyApprovalSignature(r, p.hash, pk)).ok, guard = verifyStoredSignature(r, p.hash, pk).ok;
      expect([part, tail, door]).toEqual([part, tail, guard]);
    }
  });

  it("authenticator data the library cannot read is refused by the guard as at the door", async () => {
    const auth = new FakeAuthenticator(), db = await enrolled(auth), p = proposal(db), pk = passkeyById(db, auth.credentialId)!;
    // The extension flag set, with bytes after the counter that are no CBOR map: signed as is by the key itself.
    for (const [flags, tail] of [[0x85, [0xff]], [0x85, [0xa0, 0x00]], [0x45, [1, 2, 3]]] as const) {
      const { createHash, createPrivateKey, sign } = await import("node:crypto");
      const honest = auth.sign({ challenge: challengeFor(p.hash), ...SITE, counter: 1 });
      const ad = Buffer.concat([Buffer.from(honest.response.authenticatorData, "base64url"), Buffer.from(tail)]);
      ad[32] = flags;
      const key = createPrivateKey({ key: Buffer.from(auth.exportKey().pkcs8, "base64url"), format: "der", type: "pkcs8" });
      const signature = sign("sha256", Buffer.concat([ad, createHash("sha256").update(Buffer.from(honest.response.clientDataJSON, "base64url")).digest()]), key).toString("base64url");
      const r = { ...honest, response: { ...honest.response, authenticatorData: ad.toString("base64url"), signature } };
      expect([(await verifyApprovalSignature(r, p.hash, pk)).ok, verifyStoredSignature(r, p.hash, pk).ok]).toEqual([false, false]);
    }
  });

  it("enrolment refuses the same client data", async () => {
    const auth = new FakeAuthenticator(), db = openDb(":memory:");
    const { window } = openEnrolment(db, { rpId: RP, origin: ORIGIN }, T0);
    const reg = auth.register({ challenge: window.challenge, ...SITE });
    const honest = Buffer.from(reg.response.clientDataJSON, "base64url").toString("utf8");
    const withClient = (b: Uint8Array) => ({ ...reg, response: { ...reg.response, clientDataJSON: Buffer.from(b).toString("base64url") } });
    expect((await verifyEnrolmentResponse(reg, window)).ok).toBe(true);
    for (const b of [crossOrigin('"true"')(honest), crossOrigin("null")(honest), Buffer.concat([BOM, Buffer.from(honest)])]) expect((await verifyEnrolmentResponse(withClient(b), window)).ok).toBe(false);
  });
});

describe("4. the counter decides inside the transaction", () => {
  it("two signatures with one counter, sent at once (a copied key): one approves", async () => {
    const auth = new FakeAuthenticator(), db = await enrolled(auth), a = proposal(db), b = proposal(db, 2);
    const out = await Promise.all([approve(db, auth, a, { counter: 5 }), approve(db, auth, b, { counter: 5 })]);
    expect(out.map((o) => o.status).sort()).toEqual(["approved", "refused"]);
    expect([statusOf(db, a.id), statusOf(db, b.id)].sort()).toEqual(["APPROVED", "PENDING_APPROVAL"]);
    expect(counterOf(db)).toBe(5);
  });

  it("a key revoked while its signature is checked approves nothing, and its counter stays", async () => {
    const auth = new FakeAuthenticator(), db = await enrolled(auth), p = proposal(db);
    const under = approve(db, auth, p, { counter: 5 });
    db.prepare("UPDATE passkeys SET status = 'REVOKED'").run();
    expect(await under).toMatchObject({ status: "refused", message: expect.stringMatching(/revoked/) });
    expect(statusOf(db, p.id)).toBe("PENDING_APPROVAL");
    expect(counterOf(db)).toBe(0);
  });

  it("a rejection by a key revoked meanwhile decides nothing", async () => {
    const { rejectionSha256 } = await import("../src/lib/terms.js");
    const auth = new FakeAuthenticator(), db = await enrolled(auth), p = proposal(db);
    const under = processAssertion(db, item("assertion", { proposal_id: p.id, terms_sha256: p.hash, decision: "REJECTED", credential: auth.sign({ challenge: challengeFor(rejectionSha256(p.hash)), ...SITE, counter: 5 }) }, p.id), T0);
    db.prepare("UPDATE passkeys SET status = 'REVOKED'").run();
    expect(await under).toMatchObject({ status: "refused", message: expect.stringMatching(/revoked/) });
    expect(statusOf(db, p.id)).toBe("PENDING_APPROVAL");
  });

  it("an authenticator that always reports 0 keeps working, also twice at once", async () => {
    const auth = new FakeAuthenticator(), db = await enrolled(auth), a = proposal(db), b = proposal(db, 2);
    const out = await Promise.all([approve(db, auth, a, { counter: 0 }), approve(db, auth, b, { counter: 0 })]);
    expect(out.map((o) => o.status)).toEqual(["approved", "approved"]);
    expect(counterOf(db)).toBe(0);
  });
});
