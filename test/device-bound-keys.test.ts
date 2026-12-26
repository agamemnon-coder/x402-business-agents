// Device-bound approval keys (security review, 30 November, finding 5). A synced passkey (iCloud Keychain, Google
// Password Manager) can be restored on another device: whoever takes over the account that syncs it holds the CFO's
// approval key. A company may now require device-bound approval keys (approval.device_bound, off by default and
// recommended in docs/security.md): a credential whose authenticator data says it is backup eligible (the BE flag) is
// refused at enrolment and at every approval, and an optional allowlist of authenticator models (approval.aaguids) is
// checked at enrolment. The relay's sign-in follows the runner's setting. CFO policy: on tightens; off, or a wider
// allowlist, loosens (Face ID).
// Breaks if, with the setting on, a synced passkey enrols or approves, a device-bound key is refused, or a model off the
// allowlist enrols; or if, off (the default), anything changes.
import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { confirmPasskey, openEnrolment } from "../src/passkey/ledger.js";
import { applyModelList } from "../src/passkey/pqSecurityKeyLeg.js";
import { processAssertion, processRegistration, type InboxItem } from "../src/passkey/process.js";
import { challengeFor, signInChallengeFor } from "../src/passkey/storedSignature.js";
import { createProposal } from "../src/policy/approvals.js";
import { enrolmentRefusal } from "../src/policy/deviceBound.js";
import { currentPolicy, loosens, validateChange } from "../src/policy/rules.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { verifyAssertion } from "../worker/src/webauthn.js";
import { softPasskey } from "../src/metal/softPasskey.js";

const RP = "purser.example";
const ORIGIN = `https://${RP}`;
const T0 = new Date("2026-11-30T10:00:00Z");
const YUBIKEY = "cb69481e-8ff7-4039-93ec-0a2729a154a8";
const set = (db: DB, key: string, value: string) =>
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, T0.toISOString());
let tickets = 0;
const item = (kind: InboxItem["kind"], body: unknown, proposalId: string | null = null): InboxItem => ({ ticket: `t-${++tickets}`, kind, proposal_id: proposalId, body: JSON.stringify(body), received_at: T0.toISOString() });

/** Enrols `auth` through the window and the fingerprint the runner confirms; the outcome of the registration. */
async function enrol(db: DB, auth: FakeAuthenticator) {
  const { window, code } = openEnrolment(db, { rpId: RP, origin: ORIGIN }, T0);
  const out = await processRegistration(db, item("registration", { code, credential: auth.register({ challenge: window.challenge, origin: ORIGIN, rpId: RP }) }), { label: "max" }, T0);
  if (out.status === "pending") {
    const fp = (db.prepare("SELECT fingerprint FROM passkey_pending WHERE credential_id = ?").get(out.credentialId) as { fingerprint: string }).fingerprint;
    confirmPasskey(db, fp, T0);
  }
  return out;
}
function proposal(db: DB): { id: string; hash: string } {
  const terms: Terms = { schema: TERMS_SCHEMA, kind: "refund_batch", proposal_id: "P-0001", expires_at: "2026-11-30T10:10:00Z", total: "0.60" };
  createProposal(db, { terms, createdBy: "support" }, T0);
  return { id: "P-0001", hash: termsHash(terms) };
}
const approve = (db: DB, auth: FakeAuthenticator, p: { id: string; hash: string }) =>
  processAssertion(db, item("assertion", { proposal_id: p.id, terms_sha256: p.hash, credential: auth.sign({ challenge: challengeFor(p.hash), origin: ORIGIN, rpId: RP, counter: 1 }) }, p.id), T0);

describe("device-bound approval keys", () => {
  it("are CFO policy: off by default; on tightens, off loosens (Face ID); the allowlist is a list of AAGUIDs", () => {
    const db = openDb(":memory:");
    const shown = currentPolicy(db).filter((e) => e.key === "approval.device_bound" || e.key === "approval.aaguids");
    expect(shown.map((e) => [e.key, e.value])).toEqual([["approval.device_bound", "off"], ["approval.aaguids", ""]]);
    expect(loosens({ key: "approval.device_bound", from: "off", to: "on" })).toBe(false);
    expect(loosens({ key: "approval.device_bound", from: "on", to: "off" })).toBe(true);
    expect(loosens({ key: "approval.aaguids", from: "", to: YUBIKEY })).toBe(false);
    expect(loosens({ key: "approval.aaguids", from: YUBIKEY, to: "" })).toBe(true);
    expect(loosens({ key: "approval.aaguids", from: YUBIKEY, to: `${YUBIKEY},00000000-0000-0000-0000-000000000000` })).toBe(true);
    expect(validateChange(db, { key: "approval.aaguids", from: "", to: "not-a-uuid" })).toMatch(/AAGUID/);
    expect(validateChange(db, { key: "approval.aaguids", from: "", to: YUBIKEY })).toBeNull();
  });

  it("off (the default): a synced passkey enrols and approves as before", async () => {
    const db = openDb(":memory:");
    const synced = new FakeAuthenticator();
    expect((await enrol(db, synced)).status).toBe("pending");
    expect(await approve(db, synced, proposal(db))).toMatchObject({ status: "approved" });
  });

  it("on: a synced passkey (backup eligible) is refused at enrolment; a device-bound key enrols and approves", async () => {
    const db = openDb(":memory:");
    set(db, "approval.device_bound", "on");
    const synced = new FakeAuthenticator();
    expect(await enrol(db, synced)).toMatchObject({ status: "refused", message: expect.stringMatching(/backup eligible|synced/) });
    const bound = new FakeAuthenticator("cross-platform", { deviceBound: true });
    expect((await enrol(db, bound)).status).toBe("pending");
    expect(await approve(db, bound, proposal(db))).toMatchObject({ status: "approved" });
  });

  it("on after enrolment: a synced key enrolled before is refused at the approval itself", async () => {
    const db = openDb(":memory:");
    const synced = new FakeAuthenticator();
    await enrol(db, synced);
    set(db, "approval.device_bound", "on");
    const p = proposal(db);
    expect(await approve(db, synced, p)).toMatchObject({ status: "refused", message: expect.stringMatching(/backup eligible|synced/) });
    expect((db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(p.id) as { status: string }).status).toBe("PENDING_APPROVAL");
  });

  it("an AAGUID allowlist: only those authenticator models enrol", async () => {
    const db = openDb(":memory:");
    set(db, "approval.aaguids", YUBIKEY);
    expect(await enrol(db, new FakeAuthenticator("cross-platform", { deviceBound: true }))).toMatchObject({ status: "refused", message: expect.stringMatching(/AAGUID|model/) });
    expect((await enrol(db, new FakeAuthenticator("cross-platform", { deviceBound: true, aaguid: YUBIKEY }))).status).toBe("pending");
  });

  it("an allowlist whose every model is reported unsafe locks nobody out: another named model enrols then, and only then", async () => {
    const db = openDb(":memory:"), OTHER = "7b5f1c3e-1111-4222-8333-444455556666", THIRD = "8c5f1c3e-1111-4222-8333-444455556666";
    const key = (aaguid?: string) => new FakeAuthenticator("cross-platform", { deviceBound: true, ...(aaguid ? { aaguid } : {}) });
    const list = (no: number, ...bad: string[]) => applyModelList(db, { no, nextUpdate: "2027-02-01", models: bad.map((aaguid) => ({ aaguid, status: "REVOKED", description: null })) }, T0);
    set(db, "approval.aaguids", `${YUBIKEY},${THIRD}`);
    list(1, YUBIKEY);
    // One of the company's own models is still good: its list stands.
    expect(await enrol(db, key(OTHER))).toMatchObject({ status: "refused", message: expect.stringMatching(/allowlist/) });
    list(2, YUBIKEY, THIRD);
    expect(await enrol(db, key(YUBIKEY))).toMatchObject({ status: "refused", message: expect.stringMatching(/unsafe/) });
    // One that names no model is no way round the list.
    expect(await enrol(db, key())).toMatchObject({ status: "refused", message: expect.stringMatching(/allowlist/) });
    expect((await enrol(db, key(OTHER))).status).toBe("pending");
    // With that key somebody can change the list again, so it stands as before.
    expect(enrolmentRefusal(db, { backupEligible: false, aaguid: OTHER.replace("7b", "9b") })).toMatch(/allowlist/);
  });

  it("the Worker's verifier (relay sign-in) refuses a backup-eligible assertion when asked for a device-bound key", async () => {
    const pk = softPasskey();
    const x = Buffer.from(pk.key.qx.slice(2), "hex").toString("base64url"), y = Buffer.from(pk.key.qy.slice(2), "hex").toString("base64url");
    const nonce = "bm9uY2Utbm9uY2Utbm9uY2U";
    const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64url");
    const sign = (be: boolean) => { const a = pk.assert("0x00", { challenge: signInChallengeFor(nonce), origin: ORIGIN, rpId: RP, backupEligible: be }); return { authenticatorData: b64(a.authenticatorData), clientDataJSON: b64(a.clientDataJSON), signature: b64(a.signature) }; };
    const exp = { challenge: signInChallengeFor(nonce), origin: ORIGIN, rpId: RP, lastCounter: 0 };
    expect(await verifyAssertion(sign(true), { x, y }, exp)).toMatchObject({ ok: true });
    expect(await verifyAssertion(sign(true), { x, y }, { ...exp, deviceBound: true })).toEqual({ ok: false, why: "backup eligible" });
    expect(await verifyAssertion(sign(false), { x, y }, { ...exp, deviceBound: true })).toMatchObject({ ok: true });
  });
});
