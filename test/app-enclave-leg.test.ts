// The app-enclave leg (src/passkey/appEnclave.ts, src/passkey/appAttest.ts; docs/security/app-enclave.md): a
// post-quantum leg whose ML-DSA-65 key Purser's iOS app holds in the Secure Enclave behind biometry, bound through Apple
// App Attest. Breaks if Apple's root is not the committed one; if Apple's own sample attestation stops verifying; if an
// attestation binds for another App ID, from the development environment where production is required, through
// another root, over other client data, or with an ML-DSA key other than the attested one; if a counter going
// backwards, a leg signing other terms, the leg alone or the passkey alone approves; or if the execution guard needs a
// path of its own for this kind.
import { createHash, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { AppAttestError, verifyAppAttestation, type AppAttestPolicy } from "../src/passkey/appAttest.js";
import { APP_ATTEST_PRODUCTION_ROOTS, APPLE_APP_ATTEST_ROOT_PEM, APPLE_APP_ATTEST_ROOT_SHA256 } from "../src/passkey/appAttestRoot.js";
import { APP_BIND_TAG, appEnclaveOf, finishAppEnclaveLeg } from "../src/passkey/appEnclave.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../src/passkey/ledger.js";
import { processAssertion, processRegistration, type InboxItem } from "../src/passkey/process.js";
import { requireLegAttestation } from "../src/passkey/pqSecurityKeyLeg.js";
import { activeLegs, APP_ENCLAVE_AAGUID, APP_ENCLAVE_LABEL, checkPqLeg, finishPqLeg, legById, pqBindHash, pqRequired, recordPqAssertion, startPqLeg } from "../src/passkey/pqLeg.js";
import { legKindOf, pqLegRefusal, PQ_LEG_KINDS, uvRefusal } from "../src/passkey/pqLegGuard.js";
import { verifyStoredSignature } from "../src/passkey/storedSignature.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { beginExecution, createProposal } from "../src/policy/approvals.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { SoftAppEnclave, TestAppAttestCa, UV_EXTENSION_BYTES } from "./support/appEnclaveRig.js";
import { SoftLeg } from "./support/pqLeg.js";

const RP = "kit11.example.workers.dev";
const ORIGIN = `https://${RP}`;
const t0 = new Date("2026-12-04T10:00:00Z");
const C = { origin: ORIGIN, rpId: RP };
const APP_ID = "ABCDE12345.com.purser.approve";
const ca = new TestAppAttestCa();
const POLICY: AppAttestPolicy = { appIds: [APP_ID], environment: "production", roots: [ca.rootPem] };

let tickets = 0;
const item = (kind: InboxItem["kind"], body: unknown, proposalId: string | null = null): InboxItem =>
  ({ ticket: `ael-${++tickets}`, kind, proposal_id: proposalId, body: JSON.stringify(body), received_at: t0.toISOString() });
const refundTerms = (id: string, total: string): Terms => ({ schema: TERMS_SCHEMA, kind: "refund_batch", proposal_id: id, expires_at: "2026-12-04T10:10:00Z", total });
function propose(db: DB, id: string, total = "0.60"): string {
  const terms = refundTerms(id, total);
  createProposal(db, { terms, createdBy: "support" }, t0);
  return termsHash(terms);
}

type Company = { db: DB; hw: FakeAuthenticator; counter: number };
async function company(): Promise<Company> {
  const db = openDb(":memory:");
  const hw = new FakeAuthenticator();
  const { window, code } = openEnrolment(db, C, t0);
  await processRegistration(db, item("registration", { code, credential: hw.register({ challenge: window.challenge, ...C }) }), { label: "max" }, t0);
  confirmPasskey(db, fingerprintOf(hw.spkiSha256), t0);
  return { db, hw, counter: 0 };
}

/** Binds `app` to the company's passkey: the window, the app's attested request, both keys over the binding. */
async function bindApp(c: Company, app: SoftAppEnclave, o: { policy?: AppAttestPolicy; request?: (w: { challenge: string; rpId: string; partner: string }) => unknown; vouch?: AuthenticationResponseJSON | ((ch: string) => AuthenticationResponseJSON | Promise<AuthenticationResponseJSON>); now?: Date } = {}) {
  const w = startPqLeg(c.db, { partner: c.hw.credentialId, ...C }, t0);
  const win = { challenge: w.challenge, rpId: RP, partner: c.hw.credentialId };
  const request = o.request ? o.request(win) : app.bindRequest(win);
  const spki = legSpki(app.publicKey);
  const ch = challengeFor(pqBindHash(c.hw.credentialId, app.id, spki));
  const vouch = typeof o.vouch === "function" ? await o.vouch(ch) : o.vouch;
  return finishAppEnclaveLeg(c.db, {
    partner: c.hw.credentialId, app: request,
    partner_binding: c.hw.sign({ challenge: ch, ...C, counter: ++c.counter }),
    pq_binding: app.signBinding({ challenge: ch, rpId: RP }),
    ...(vouch ? { vouch } : {}),
  }, o.policy ?? POLICY, o.now ?? t0);
}

/** SHA-256 of the ML-DSA-65 SubjectPublicKeyInfo (RFC 9881), hex. */
function legSpki(pub: Uint8Array): string {
  const head = Buffer.from("308207b2300b0609608648016503040312038207a100", "hex");
  return createHash("sha256").update(Buffer.concat([head, pub])).digest("hex");
}

/** The engine's approval: the leg checked, the passkey's approval, the leg's signature stored. */
async function approve(c: Company, id: string, hash: string, signers: { hw?: AuthenticationResponseJSON; pq?: AuthenticationResponseJSON }) {
  const keyId = signers.hw?.id ?? signers.pq?.id ?? null;
  const leg = await checkPqLeg(c.db, { keyId, termsSha256: hash, pq: signers.pq });
  if (!leg.ok) return { status: "refused", message: leg.reason };
  const out = await processAssertion(c.db, item("assertion", { proposal_id: id, terms_sha256: hash, credential: signers.hw ?? signers.pq }, id), t0);
  if (out.status === "approved" && leg.leg) recordPqAssertion(c.db, { proposalId: id, termsSha256: hash, leg: leg.leg, pq: signers.pq, counter: leg.counter }, t0);
  return out;
}

const refusal = (f: () => unknown) => { try { f(); } catch (e) { return e instanceof AppAttestError ? e.code : `not an AppAttestError: ${String(e)}`; } return "accepted"; };

describe("Apple's App Attest root and Apple's own sample attestation (committed fixtures)", () => {
  const sample = JSON.parse(readFileSync(new URL("./fixtures/app-attest/apple-sample-attestation.json", import.meta.url), "utf8")) as { key_id: string; attestation_object_base64: string; client_data_hash_utf8: string; app_id_prefix: string; bundle_id: string };
  const appId = `${sample.app_id_prefix}.${sample.bundle_id}`;
  const att = Buffer.from(sample.attestation_object_base64, "base64");
  const input = { keyId: sample.key_id, clientDataHash: Buffer.from(sample.client_data_hash_utf8, "utf8") };
  const during = new Date("2026-04-21T12:00:00Z");

  it("the committed root is Apple's, by its SHA-256 fingerprint, and production trusts it alone", () => {
    const root = new X509Certificate(APPLE_APP_ATTEST_ROOT_PEM);
    expect(createHash("sha256").update(root.raw).digest("hex")).toBe(APPLE_APP_ATTEST_ROOT_SHA256);
    expect(root.subject).toBe("CN=Apple App Attestation Root CA\nO=Apple Inc.\nST=California");
    expect(root.checkIssued(root) && root.verify(root.publicKey)).toBe(true);
    expect(APP_ATTEST_PRODUCTION_ROOTS).toEqual([APPLE_APP_ATTEST_ROOT_PEM]);
  });

  it("verifies Apple's sample against Apple's real root, by Apple's steps", () => {
    const v = verifyAppAttestation(att, input, { appIds: [appId], environment: "production" }, during);
    expect(v).toMatchObject({ keyId: sample.key_id, appId, environment: "production", bundleVersion: "1", validationCategory: 1 });
  });

  it("refuses Apple's sample for another app, in development, with a category not allowed, over other client data, after expiry, or under a test root", () => {
    expect(refusal(() => verifyAppAttestation(att, input, { appIds: ["1234567890.com.example.other"], environment: "production" }, during))).toBe("wrong_app");
    expect(refusal(() => verifyAppAttestation(att, input, { appIds: [appId], environment: "development" }, during))).toBe("wrong_environment");
    expect(refusal(() => verifyAppAttestation(att, input, { appIds: [appId], environment: "production", validationCategories: [2, 4] }, during))).toBe("validation_category");
    expect(refusal(() => verifyAppAttestation(att, { ...input, clientDataHash: Buffer.from("another_server_challenge") }, { appIds: [appId], environment: "production" }, during))).toBe("nonce_mismatch");
    expect(refusal(() => verifyAppAttestation(att, input, { appIds: [appId], environment: "production" }, t0))).toBe("not_valid_now");
    expect(refusal(() => verifyAppAttestation(att, input, { appIds: [appId], environment: "production", roots: [ca.rootPem] }, during))).toBe("bad_chain");
    expect(refusal(() => verifyAppAttestation(att, { ...input, keyId: Buffer.alloc(32, 7).toString("base64") }, { appIds: [appId], environment: "production" }, during))).toBe("key_mismatch");
    expect(refusal(() => verifyAppAttestation(Buffer.concat([att, Buffer.of(0)]), input, { appIds: [appId], environment: "production" }, during))).toBe("malformed");
  });
});

describe("binding an app-enclave leg: App Attest vouches for the app, both keys sign the binding", () => {
  it("binds, labelled and kind app-enclave; pins the ML-DSA key and the attested key; from then on required", async () => {
    const c = await company();
    const app = new SoftAppEnclave(ca, APP_ID);
    expect(await bindApp(c, app)).toMatchObject({ ok: true, credential_id: app.id, label: APP_ENCLAVE_LABEL });
    expect(pqRequired(c.db)).toBe(true);
    expect(activeLegs(c.db)).toEqual([expect.objectContaining({ credential_id: app.id, alg: "ML-DSA-65", aaguid: APP_ENCLAVE_AAGUID, label: APP_ENCLAVE_LABEL })]);
    expect(legKindOf(APP_ENCLAVE_AAGUID)).toBe("app-enclave");
    // One list of every kind (integration, 4 Dec 2026): pq-hybrid-passkey's console worker beside the app enclave.
    expect(PQ_LEG_KINDS.map((k) => k.kind)).toEqual(["pq-authenticator", "pq-key-host", "console-worker", "app-enclave", "purser-key-emulator", "purser-key-cardputer", "purser-key-solo2"]);
    const leg = legById(c.db, app.id)!;
    expect(leg).toMatchObject({ origin: `ios:app-id:${APP_ID}`, rp_id: RP, spki_sha256: legSpki(app.publicKey), alg: -49, counter: 0 });
    expect(appEnclaveOf(c.db, app.id)).toMatchObject({ app_id: APP_ID, environment: "production", attest_key_id: app.keyId });
  });

  it("refuses an attestation for another App ID", async () => {
    const c = await company();
    const r = await bindApp(c, new SoftAppEnclave(ca, "ZZZZZ99999.com.evil.approve"));
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/^Apple App Attest: the App Attest key is for another app/) });
    expect(pqRequired(c.db)).toBe(false);
  });

  it("refuses a development-environment attestation where production is required (and accepts it only where development is)", async () => {
    const c = await company();
    const dev = new SoftAppEnclave(ca, APP_ID, "development");
    expect(await bindApp(c, dev)).toMatchObject({ ok: false, reason: expect.stringMatching(/attested in the development environment; production is required/) });
    expect(await bindApp(c, dev, { policy: { ...POLICY, environment: "development" } })).toMatchObject({ ok: true });
  });

  it("refuses an attestation that chains to another root than the one trusted (production: Apple's only)", async () => {
    const c = await company();
    expect(await bindApp(c, new SoftAppEnclave(ca, APP_ID), { policy: { appIds: [APP_ID], environment: "production" } })).toMatchObject({ ok: false, reason: expect.stringMatching(/does not chain to a trusted App Attest root/) });
    expect(await bindApp(c, new SoftAppEnclave(new TestAppAttestCa(), APP_ID))).toMatchObject({ ok: false, reason: expect.stringMatching(/does not chain/) });
  });

  it("refuses an ML-DSA key other than the attested one, client data for another window or passkey, and a nonce over other data", async () => {
    const app = new SoftAppEnclave(ca, APP_ID);
    const other = new SoftAppEnclave(ca, APP_ID);
    let c = await company();
    // The attestation names app's key, the request sends other's.
    expect(await bindApp(c, app, { request: (w) => ({ ...app.bindRequest(w), public_key: Buffer.from(other.publicKey).toString("base64url") }) })).toMatchObject({ ok: false, reason: "the ML-DSA key sent is not the one the attested client data names" });
    c = await company();
    expect(await bindApp(c, app, { request: (w) => app.bindRequest({ ...w, challenge: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" }) })).toMatchObject({ ok: false, reason: expect.stringMatching(/another binding window's challenge/) });
    c = await company();
    expect(await bindApp(c, app, { request: (w) => app.bindRequest({ ...w, partner: "another-passkey" }) })).toMatchObject({ ok: false, reason: expect.stringMatching(/another passkey/) });
    c = await company();
    expect(await bindApp(c, app, { request: (w) => app.bindRequest(w, { attest: { nonce: Buffer.alloc(32) } }) })).toMatchObject({ ok: false, reason: expect.stringMatching(/attestation is for other client data/) });
    c = await company();
    expect(await bindApp(c, app, { request: (w) => app.bindRequest(w, { attest: { counter: 1 } }) })).toMatchObject({ ok: false, reason: expect.stringMatching(/counter is 1, not 0/) });
  });

  it("refuses the binding without the leg's own signature, and an App Attest key already bound to another leg", async () => {
    const c = await company();
    const app = new SoftAppEnclave(ca, APP_ID);
    const w = startPqLeg(c.db, { partner: c.hw.credentialId, ...C }, t0);
    const ch = challengeFor(pqBindHash(c.hw.credentialId, app.id, legSpki(app.publicKey)));
    const r = await finishAppEnclaveLeg(c.db, { partner: c.hw.credentialId, app: app.bindRequest({ challenge: w.challenge, rpId: RP, partner: c.hw.credentialId }), partner_binding: c.hw.sign({ challenge: ch, ...C, counter: ++c.counter }), pq_binding: app.signBinding({ challenge: challengeFor("ab".repeat(32)), rpId: RP }) }, POLICY, t0);
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/post-quantum key's signature binding it to your passkey does not verify/) });
    expect(await bindApp(c, app)).toMatchObject({ ok: true });
    // A second ML-DSA key under the same App Attest key (a replayed attestation): refused even with the leg's vouch.
    const twin = Object.assign(new SoftAppEnclave(ca, APP_ID), {});
    Object.defineProperty(twin, "attestKey", { value: app.attestKey });
    Object.defineProperty(twin, "keyId", { value: app.keyId });
    expect(await bindApp(c, twin, { vouch: (ch2) => app.sign({ challenge: ch2, rpId: RP }, { appAttest: false, counter: 0 }) })).toMatchObject({ ok: false, reason: "this App Attest key is already bound to another post-quantum key" });
  });

  it("a WebAuthn credential claiming the app's AAGUID is refused: the app's kind binds through App Attest only", async () => {
    const c = await company();
    const w = startPqLeg(c.db, { partner: c.hw.credentialId, ...C }, t0);
    const fake = new SoftLeg(-49, { aaguid: APP_ENCLAVE_AAGUID });
    const r = await finishPqLeg(c.db, { partner: c.hw.credentialId, credential: await fake.register({ challenge: w.challenge, ...C }), partner_binding: {}, pq_binding: {} }, t0);
    expect(r).toEqual({ ok: false, reason: "a key of Purser's iOS app is bound only through Apple App Attest (src/passkey/appEnclave.ts), not as a WebAuthn credential" });
  });

  it("purser-uv secure-enclave counts for the app's kind only, and the app's kind needs it", () => {
    const db = openDb(":memory:");
    const ad = (uv: Buffer | null) => Buffer.concat([Buffer.alloc(32), Uint8Array.of(uv ? 0x85 : 0x05), Buffer.alloc(4), ...(uv ? [uv] : [])]).toString("base64url");
    expect(uvRefusal(db, ad(UV_EXTENSION_BYTES), APP_ENCLAVE_AAGUID)).toBeNull();
    expect(uvRefusal(db, ad(null), APP_ENCLAVE_AAGUID)).toMatch(/does not say the Secure Enclave verified you/);
    expect(uvRefusal(db, ad(UV_EXTENSION_BYTES), PQ_LEG_KINDS[0].aaguid)).toMatch(/only Purser's app/);
    expect(uvRefusal(db, ad(UV_EXTENSION_BYTES), "11111111-2222-4333-8444-555555555555")).toMatch(/only Purser's app/);
  });
});

describe("approving with the app: the passkey's and the app's ML-DSA signature over the same terms, App Attest's counter moving on", () => {
  async function bound() {
    const c = await company();
    const app = new SoftAppEnclave(ca, APP_ID);
    expect(await bindApp(c, app)).toMatchObject({ ok: true });
    return { c, app };
  }

  it("both approve, and the execution guard runs it with no path of its own for this kind", async () => {
    const { c, app } = await bound();
    const hash = propose(c.db, "P-0001");
    const ch = { challenge: challengeFor(hash), ...C };
    expect(await approve(c, "P-0001", hash, { hw: c.hw.sign({ ...ch, counter: ++c.counter }), pq: app.sign({ challenge: ch.challenge, rpId: RP }) })).toMatchObject({ status: "approved" });
    expect(pqLegRefusal(c.db, "P-0001", hash, true)).toBeNull();
    expect(beginExecution(c.db, "P-0001", undefined, t0)).toEqual(refundTerms("P-0001", "0.60"));
    expect(legById(c.db, app.id)!.counter).toBe(1);
  });

  it("the passkey alone and the app's leg alone are each refused", async () => {
    const { c, app } = await bound();
    const hash = propose(c.db, "P-0002");
    const ch = { challenge: challengeFor(hash), ...C };
    expect(await approve(c, "P-0002", hash, { hw: c.hw.sign({ ...ch, counter: ++c.counter }) })).toMatchObject({ status: "refused", message: expect.stringMatching(/the post-quantum one is missing/) });
    expect(await approve(c, "P-0002", hash, { pq: app.sign({ challenge: ch.challenge, rpId: RP }) })).toMatchObject({ status: "refused", message: expect.stringMatching(/alone approves nothing/) });
    expect(() => beginExecution(c.db, "P-0002", undefined, t0)).toThrow();
  });

  it("the app's leg signing other terms is refused at the approval and, stored by force, by the execution guard", async () => {
    const { c, app } = await bound();
    const hash = propose(c.db, "P-0003");
    const other = propose(c.db, "P-0004", "9999.00");
    const hw = c.hw.sign({ challenge: challengeFor(hash), ...C, counter: ++c.counter });
    const pqOther = app.sign({ challenge: challengeFor(other), rpId: RP });
    expect(await approve(c, "P-0003", hash, { hw, pq: pqOther })).toMatchObject({ status: "refused", message: expect.stringMatching(/does not verify over these terms \(the passkey signed other terms\)/) });
    // The leg's signature over other terms written beside a real approval: the guard refuses it.
    const pq = app.sign({ challenge: challengeFor(hash), rpId: RP });
    expect(await approve(c, "P-0003", hash, { hw, pq })).toMatchObject({ status: "approved" });
    c.db.prepare("UPDATE pq_leg_assertions SET assertion_json = ? WHERE proposal_id = 'P-0003'").run(JSON.stringify(pqOther));
    expect(pqLegRefusal(c.db, "P-0003", hash, true)).toMatch(/does not verify over the exact terms \(the passkey signed other terms\)/);
  });

  it("refuses an App Attest counter going backwards, a missing or foreign assertion, and a leg counter that is not App Attest's", async () => {
    const { c, app } = await bound();
    const hash = propose(c.db, "P-0005");
    const ch = challengeFor(hash);
    const hw = (x: string) => c.hw.sign({ challenge: x, ...C, counter: ++c.counter });
    expect(await approve(c, "P-0005", hash, { hw: hw(ch), pq: app.sign({ challenge: ch, rpId: RP }, { attestCounter: 5 }) })).toMatchObject({ status: "approved" });
    const next = propose(c.db, "P-0006");
    const nch = challengeFor(next);
    // Backwards: App Attest's counter 3 after 5 (a cloned or replayed app), the leg's counter with it.
    expect(await approve(c, "P-0006", next, { hw: hw(nch), pq: app.sign({ challenge: nch, rpId: RP }, { attestCounter: 3 }) })).toMatchObject({ status: "refused", message: expect.stringMatching(/counter/) });
    // Backwards on App Attest's side alone: the leg says 7, App Attest says 4.
    expect(await approve(c, "P-0006", next, { hw: hw(nch), pq: app.sign({ challenge: nch, rpId: RP }, { attestCounter: 4, counter: 7 }) })).toMatchObject({ status: "refused", message: expect.stringMatching(/App Attest counter went from 5 to 4/) });
    // No App Attest assertion at all.
    expect(await approve(c, "P-0006", next, { hw: hw(nch), pq: app.sign({ challenge: nch, rpId: RP }, { appAttest: false, counter: 8 }) })).toMatchObject({ status: "refused", message: expect.stringMatching(/carries no Apple App Attest assertion/) });
    // App Attest over other client data (another approval's), carried with this one.
    const forOther = app.sign({ challenge: challengeFor("cd".repeat(32)), rpId: RP }, { attestCounter: 9 });
    const mine = app.sign({ challenge: nch, rpId: RP }, { attestCounter: 9 });
    expect(await approve(c, "P-0006", next, { hw: hw(nch), pq: { ...mine, clientExtensionResults: forOther.clientExtensionResults } })).toMatchObject({ status: "refused", message: expect.stringMatching(/does not verify over this client data/) });
    // The leg signs counter 11, App Attest says 10: not the same.
    expect(await approve(c, "P-0006", next, { hw: hw(nch), pq: app.sign({ challenge: nch, rpId: RP }, { attestCounter: 10, counter: 11 }) })).toMatchObject({ status: "refused", message: expect.stringMatching(/is not the counter the post-quantum key signed/) });
    // And forward again, it approves.
    expect(await approve(c, "P-0006", next, { hw: hw(nch), pq: app.sign({ challenge: nch, rpId: RP }, { attestCounter: 12 }) })).toMatchObject({ status: "approved" });
  });

  it("App Attest is Apple's and classical (ECDSA P-256): a genuine App Attest assertion does not carry an ML-DSA signature that is not the pinned key's, nor stand in for the passkey", async () => {
    // Model a break of App Attest's ECDSA: the attacker has a valid App Attest assertion over this very client data
    // (here, the genuine app's own), with an ML-DSA signature of their own key. What decides is the ML-DSA key pinned at
    // binding: refused at the approval, and, stored by force beside a real approval, by the execution guard, which
    // checks no App Attest at all.
    const { c, app } = await bound();
    const rogue = new SoftAppEnclave(ca, APP_ID);
    const hash = propose(c.db, "P-0008");
    const ch = challengeFor(hash);
    const hw = () => c.hw.sign({ challenge: ch, ...C, counter: ++c.counter });
    const genuine = app.sign({ challenge: ch, rpId: RP }, { attestCounter: 20 });
    const theirs = rogue.sign({ challenge: ch, rpId: RP }, { attestCounter: 20 });
    const forged = { ...genuine, response: { ...genuine.response, signature: theirs.response.signature } };
    expect(await approve(c, "P-0008", hash, { hw: hw(), pq: forged })).toMatchObject({ status: "refused", message: expect.stringMatching(/does not verify/) });
    // The rogue key's own complete signature, App Attest and all, under the bound leg's id: not the pinned key either.
    expect(await approve(c, "P-0008", hash, { hw: hw(), pq: { ...theirs, id: app.id, rawId: app.id } })).toMatchObject({ status: "refused" });
    // Without the hardware passkey, a perfect App Attest assertion and leg signature approve nothing.
    expect(await approve(c, "P-0008", hash, { pq: app.sign({ challenge: ch, rpId: RP }, { attestCounter: 21 }) })).toMatchObject({ status: "refused", message: expect.stringMatching(/alone approves nothing/) });
    // Stored by force: the guard re-verifies the leg's ML-DSA signature with the pinned key, and refuses.
    expect(await approve(c, "P-0008", hash, { hw: hw(), pq: app.sign({ challenge: ch, rpId: RP }, { attestCounter: 22 }) })).toMatchObject({ status: "approved" });
    c.db.prepare("UPDATE pq_leg_assertions SET assertion_json = ? WHERE proposal_id = 'P-0008'").run(JSON.stringify(forged));
    expect(pqLegRefusal(c.db, "P-0008", hash, true)).toMatch(/does not verify/);
    expect(() => beginExecution(c.db, "P-0008", undefined, t0)).toThrow();
  });

  it("an app-enclave leg with no attested App Attest key approves nothing (a row put there by hand)", async () => {
    const { c, app } = await bound();
    c.db.prepare("DELETE FROM app_enclave_legs").run();
    const hash = propose(c.db, "P-0007");
    const ch = challengeFor(hash);
    expect(await approve(c, "P-0007", hash, { hw: c.hw.sign({ challenge: ch, ...C, counter: ++c.counter }), pq: app.sign({ challenge: ch, rpId: RP }) })).toMatchObject({ status: "refused", message: expect.stringMatching(/no Apple App Attest key was attested for it/) });
  });
});

describe("the wire format the app must produce (committed golden vector, test/fixtures/app-enclave/leg-signature.json)", () => {
  const g = JSON.parse(readFileSync(new URL("./fixtures/app-enclave/leg-signature.json", import.meta.url), "utf8")) as { credential_id: string; cose_public_key: string; rp_id: string; origin: string; terms_sha256: string; assertion: AuthenticationResponseJSON };
  const key = { credential_id: g.credential_id, public_key: g.cose_public_key, rp_id: g.rp_id, origin: g.origin };

  it("verifies over its terms by the guard's own check, and says purser-uv secure-enclave", () => {
    expect(verifyStoredSignature(g.assertion, g.terms_sha256, key)).toEqual({ ok: true });
    expect(uvRefusal(openDb(":memory:"), g.assertion.response.authenticatorData, APP_ENCLAVE_AAGUID)).toBeNull();
  });

  it("is refused over other terms, and with one byte of its signature changed", () => {
    expect(verifyStoredSignature(g.assertion, "00".repeat(32), key)).toEqual({ ok: false, reason: "the passkey signed other terms" });
    const sig = Buffer.from(g.assertion.response.signature, "base64url");
    sig[100] = sig[100]! ^ 1;
    expect(verifyStoredSignature({ ...g.assertion, response: { ...g.assertion.response, signature: sig.toString("base64url") } }, g.terms_sha256, key)).toEqual({ ok: false, reason: "the signature does not verify" });
  });
});

describe("the Swift reference (apps/ios/PurserApproveKit, not built here) names what the server checks", () => {
  const swift = readFileSync(new URL("../apps/ios/PurserApproveKit/Sources/PurserApproveKit/WireFormat.swift", import.meta.url), "utf8");
  it("the AAGUID, the binding tag, the origin, the flags and the purser-uv bytes", () => {
    const g = JSON.parse(readFileSync(new URL("./fixtures/app-enclave/leg-signature.json", import.meta.url), "utf8")) as { authenticator_data_hex: string; purser_uv_cbor_hex: string };
    expect(swift).toContain(`aaguid = "${APP_ENCLAVE_AAGUID}"`);
    expect(swift).toContain(`"purser": "${APP_BIND_TAG}"`);
    expect(swift).toContain('"origin": "ios:app-id:\\(appId)"');
    expect(swift).toContain("d.append(0x85)");
    expect(g.authenticator_data_hex.slice(64, 66)).toBe("85");
    expect(swift).toContain('Data([0xa1, 0x69] + Array("purser-uv".utf8) + [0x6e] + Array("secure-enclave".utf8))');
    expect(Buffer.concat([Buffer.from([0xa1, 0x69]), Buffer.from("purser-uv"), Buffer.from([0x6e]), Buffer.from("secure-enclave")]).toString("hex")).toBe(g.purser_uv_cbor_hex);
  });
});


describe("where the company binds only attested legs (legAttestationRequired), an app-enclave leg too, fully", () => {
  const category = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return new Map<string, unknown>([["apple_validation_category_01", new Uint8Array(b)]]); };
  const ENFORCED: AppAttestPolicy = { ...POLICY, validationCategories: [4] };
  it("refuses a development attestation, a policy that only reads the validation category, and an attestation without one; binds the full one", async () => {
    const c = await company();
    requireLegAttestation(c.db, "max", t0);
    const app = new SoftAppEnclave(ca);
    // The policy every earlier test binds with reads the category but does not enforce it: not enough now.
    expect(await bindApp(c, app)).toMatchObject({ ok: false, reason: expect.stringMatching(/validation category is enforced/) });
    expect(await bindApp(c, new SoftAppEnclave(ca, APP_ID, "development"), { policy: { ...ENFORCED, environment: "development" } })).toMatchObject({ ok: false, reason: expect.stringMatching(/production App Attest attestation/) });
    // Enforced, but the attestation carries no category.
    expect(await bindApp(c, app, { policy: ENFORCED })).toMatchObject({ ok: false, reason: expect.stringMatching(/carries no validation category/) });
    // Another category than the one accepted.
    expect(await bindApp(c, app, { policy: ENFORCED, request: (w) => app.bindRequest(w, { attest: { extensions: category(3) } }) })).toMatchObject({ ok: false, reason: expect.stringMatching(/validation category is 3/) });
    expect(legById(c.db, app.id)).toBeNull();
    // Production, enforced, carried: bound.
    expect(await bindApp(c, app, { policy: ENFORCED, request: (w) => app.bindRequest(w, { attest: { extensions: category(4) } }) })).toMatchObject({ ok: true });
    expect(legById(c.db, app.id)?.status).toBe("ACTIVE");
  });

  it("without the requirement nothing changes: the policy that reads the category still binds", async () => {
    const c = await company();
    expect(await bindApp(c, new SoftAppEnclave(ca))).toMatchObject({ ok: true });
  });
});
