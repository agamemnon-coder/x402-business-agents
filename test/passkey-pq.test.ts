// Post-quantum passkeys (4 Dec): ready the day Apple, Google, Microsoft or a security key ships ML-DSA passkeys, with
// nothing weaker today. The COSE key exactly as RFC 9964 defines it (kty 7 AKP, alg -48/-49/-50, pub at -1, no priv),
// its fingerprint exactly as RFC 9881 encodes its SPKI (checked against the RFC's own example), and a software ML-DSA
// passkey (test/support/pqAuthenticator.ts) that enrols and approves on the runner and in Purser Cloud, over the very
// challenge an ES256 passkey signs. Breaks if one changed cent, another key, a key that is not what its COSE says, an
// attestation other than "none", a counter going back or a missing library lets a post-quantum signature through; if
// the synchronous re-check and the async verifier disagree; if the proof bundle passes a signature it could not check;
// or if the browser is not asked for ML-DSA-65 first and ES256 still after it.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { openDb, type DB } from "../src/db/open.js";
import { canonicalTerms, sha256Hex, TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { activePasskey, confirmPasskey, fingerprintOf, hasMlDsaKey, openEnrolment, spkiSha256OfCose, type PasskeyRow } from "../src/passkey/ledger.js";
import { coseAlgName, ML_DSA_COSE, mlDsaKeyOf, mlDsaSpki, PASSKEY_ALGORITHMS, simulatePasskeyMlDsaMissing } from "../src/passkey/mlDsa.js";
import { processAssertion, processRegistration, type InboxItem } from "../src/passkey/process.js";
import { verifyStoredSignature } from "../src/passkey/storedSignature.js";
import { challengeFor, reverifyPasskeyApprovals, verifyApprovalSignature, verifyEnrolmentResponse } from "../src/passkey/webauthn.js";
import { beginExecution, createProposal } from "../src/policy/approvals.js";
import { PROOF_VERIFY_JS, type ProofBundle, type ProofResult } from "../src/proof/bundle.js";
import { verifyProofBundleNode as verifyProofBundle } from "../src/proof/bundleNode.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { CREDENTIAL_MAX_BYTES, PAY_BODY_MAX_BYTES } from "../cloud/src/try/engineRoutes.js";
import { ADMIN_TOKEN, ORIGIN as CLOUD_ORIGIN, RP as CLOUD_RP, testCloud, type TestCloud } from "./support/cloud.js";
import { PqAuthenticator, type PqAlg } from "./support/pqAuthenticator.js";
import { consoleText } from "./support/consoleText.js";

const RP = "kit11.example.workers.dev";
const ORIGIN = `https://${RP}`;
const t0 = new Date("2026-12-04T10:00:00Z");
let tickets = 0;
const item = (kind: InboxItem["kind"], body: unknown, proposalId: string | null = null): InboxItem =>
  ({ ticket: `pq-${++tickets}`, kind, proposal_id: proposalId, body: JSON.stringify(body), received_at: t0.toISOString() });
const approval = (id: string, hash: string, credential: AuthenticationResponseJSON) => item("assertion", { proposal_id: id, terms_sha256: hash, credential }, id);
const refundTerms = (id: string, total: string): Terms => ({ schema: TERMS_SCHEMA, kind: "refund_batch", proposal_id: id, expires_at: "2026-12-04T10:10:00Z", total });
function propose(db: DB, id: string, total = "0.60"): string {
  const terms = refundTerms(id, total);
  createProposal(db, { terms, createdBy: "support" }, t0);
  return termsHash(terms);
}
const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64url");

/** Enrols `auth` on a fresh runner ledger, confirmed by the fingerprint its phone shows. */
async function enrolled<A extends PqAuthenticator | FakeAuthenticator = PqAuthenticator>(auth: A = new PqAuthenticator() as A) {
  const db = openDb(":memory:");
  const { window, code } = openEnrolment(db, { rpId: RP, origin: ORIGIN }, t0);
  const out = await processRegistration(db, item("registration", { code, credential: auth.register({ challenge: window.challenge, origin: ORIGIN, rpId: RP }) }), { label: "max" }, t0);
  expect(out).toMatchObject({ status: "pending", credentialId: auth.credentialId });
  confirmPasskey(db, fingerprintOf(auth.spkiSha256), t0);
  return { db, auth, pk: activePasskey(db)! };
}

/** A new passkey's verdict against a fresh enrolment window (nothing stored). */
async function enrolVerdict(auth: PqAuthenticator) {
  const db = openDb(":memory:");
  const { window } = openEnrolment(db, { rpId: RP, origin: ORIGIN }, t0);
  return verifyEnrolmentResponse(auth.register({ challenge: window.challenge, origin: ORIGIN, rpId: RP }), window);
}

describe("the COSE key, exactly as RFC 9964 defines it", () => {
  const pub65 = new Uint8Array(1952).fill(7);
  const cose = (...e: [number, unknown][]) => new Map<number, unknown>(e);

  it("reads kty 7 (AKP), alg -49 (ML-DSA-65) and pub (label -1) of FIPS 204's size; names each algorithm", () => {
    const k = mlDsaKeyOf(cose([1, 7], [3, -49], [-1, pub65]));
    expect(k).toMatchObject({ alg: -49, params: { name: "ML-DSA-65", publicKey: 1952, signature: 3309, oid: "2.16.840.1.101.3.4.3.18" } });
    expect(Object.entries(ML_DSA_COSE).map(([alg, p]) => [Number(alg), p.name, p.publicKey, p.signature, p.oid])).toEqual([
      [-48, "ML-DSA-44", 1312, 2420, "2.16.840.1.101.3.4.3.17"], [-49, "ML-DSA-65", 1952, 3309, "2.16.840.1.101.3.4.3.18"], [-50, "ML-DSA-87", 2592, 4627, "2.16.840.1.101.3.4.3.19"],
    ]);
    expect([-7, -257, -48, -49, -50, -8].map(coseAlgName)).toEqual(["ES256", "RS256", "ML-DSA-44", "ML-DSA-65", "ML-DSA-87", "COSE algorithm -8"]);
  });

  it("refuses a key that is not exactly one: another alg, another size, a private key, no pub, another kty", () => {
    const why = (m: Map<number, unknown>) => (mlDsaKeyOf(m) as Error).message;
    expect(why(cose([1, 7], [3, -7], [-1, pub65]))).toMatch(/algorithm -7 is not ML-DSA-44 \(-48\), ML-DSA-65 \(-49\) or ML-DSA-87 \(-50\)/);
    expect(why(cose([1, 7], [-1, pub65]))).toMatch(/algorithm undefined is not ML-DSA/);
    expect(why(cose([1, 7], [3, -49], [-1, new Uint8Array(1312)]))).toBe("an ML-DSA-65 public key is 1952 bytes, not 1312");
    expect(why(cose([1, 7], [3, -49], [-1, pub65], [-2, new Uint8Array(32)]))).toBe("the passkey's public key carries a private key (AKP priv)");
    expect(why(cose([1, 7], [3, -49]))).toBe("the ML-DSA-65 key has no public key bytes (AKP pub)");
    expect(why(cose([1, 2], [3, -49], [-1, pub65]))).toBe("not a COSE AKP key (kty 2)");
  });

  it("its fingerprint is SHA-256 of the SPKI as RFC 9881 encodes it: the RFC's own ML-DSA-65 example (seed 00..1f)", () => {
    const { publicKey } = ml_dsa65.keygen(Uint8Array.from({ length: 32 }, (_, i) => i));
    const k = mlDsaKeyOf(cose([1, 7], [3, -49], [-1, publicKey])) as Exclude<ReturnType<typeof mlDsaKeyOf>, Error>;
    // RFC 9881 appendix C.2: the ML-DSA-65 public key's DER (1974 bytes, MIIHsjALBglghkgBZQMEAxID…) hashes to this.
    expect(createHash("sha256").update(mlDsaSpki(k)).digest("hex")).toBe("b8b62131bfbe84433efb2273d7f5b87f7a22854a2cfd366fc2aead86d837c52d");
    expect(Buffer.from(mlDsaSpki(k)).subarray(0, 22).toString("base64")).toBe("MIIHsjALBglghkgBZQMEAxIDggehAA==");
    for (const alg of [-48, -49, -50] as PqAlg[]) {
      const a = new PqAuthenticator(alg);
      expect(spkiSha256OfCose(b64(a.coseKey()))).toBe(a.spkiSha256);
    }
  });

  it("asks the browser for ML-DSA-87, -65, -44 first and ES256, RS256 after: every engine enrolment page and the relay", () => {
    expect(PASSKEY_ALGORITHMS).toEqual([-50, -49, -48, -7, -257]);
    const literal = `pubKeyCredParams:[${PASSKEY_ALGORITHMS.map((a) => `{type:'public-key',alg:${a}}`).join(",")}]`;
    const times = (text: string) => text.split(literal).length - 1;
    const count = (f: string) => times(readFileSync(new URL(`../${f}`, import.meta.url), "utf8"));
    // /try has two: the first passkey, and the one it offers to make when the phone has none yet (22 Dec 2026).
    expect({ console: times(consoleText()), try: count("cloud/src/tryPage.ts"), negotiate: count("cloud/src/try/negotiatePage.ts") }).toEqual({ console: 2, try: 2, negotiate: 1 });
    // ES256 alone where the verifier is ES256 alone (a Cloud sign-in key, the relay's MFA sign-in, the /try desk Worker).
    expect(consoleText()).toContain("pubKeyCredParams:[{type:'public-key',alg:-7}],authenticatorSelection");
    expect(readFileSync(new URL("../worker/src/core.ts", import.meta.url), "utf8")).toContain("[-50, -49, -48, -7, -257].map((alg) => ({ type: \"public-key\", alg }))");
  });
});

describe("a post-quantum passkey on the runner: enrol, approve, and every refusal of an ES256 one", () => {
  it("enrols ML-DSA-65 (attestation none), pins its COSE key, shows the fingerprint the phone shows, and approves", async () => {
    const { db, auth, pk } = await enrolled();
    expect(pk).toMatchObject({ credential_id: auth.credentialId, rp_id: RP, origin: ORIGIN, status: "ACTIVE" });
    expect(Buffer.from(pk.public_key, "base64url").equals(Buffer.from(auth.coseKey()))).toBe(true);
    const hash = propose(db, "P-0001");
    expect(await processAssertion(db, approval("P-0001", hash, auth.sign({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: 1 })), t0)).toMatchObject({ status: "approved" });
    // The execution guard re-verifies the stored ML-DSA signature synchronously, and `npm run verify` checks it again.
    expect(beginExecution(db, "P-0001", undefined, t0)).toEqual(refundTerms("P-0001", "0.60"));
    expect(await reverifyPasskeyApprovals(db)).toEqual([expect.objectContaining({ ok: true, what: "passkey approval P-0001" })]);
  });

  it("one cent changed: a signature over 0.60 approves nothing of 0.61, and terms rewritten after approval do not run", async () => {
    const { db, auth } = await enrolled();
    const hash = propose(db, "P-0001", "0.61");
    const over60 = auth.sign({ challenge: challengeFor(termsHash(refundTerms("P-0001", "0.60"))), origin: ORIGIN, rpId: RP, counter: 1 });
    expect(await processAssertion(db, approval("P-0001", hash, over60), t0)).toMatchObject({ status: "refused" });
    const ok = auth.sign({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: 2 });
    expect(await processAssertion(db, approval("P-0001", hash, ok), t0)).toMatchObject({ status: "approved" });
    // Someone with the database rewrites the terms, their hash, the approved hash and the stored signature's hash, one
    // cent more: only the stored ML-DSA signature, which covers the old hash, stands in the way, and it does.
    const changed = refundTerms("P-0001", "0.62");
    db.prepare("UPDATE proposals SET terms_json = ?, terms_sha256 = ? WHERE proposal_id = 'P-0001'").run(canonicalTerms(changed), termsHash(changed));
    db.prepare("UPDATE approvals SET approved_sha256 = ? WHERE proposal_id = 'P-0001'").run(termsHash(changed));
    expect(() => beginExecution(db, "P-0001", undefined, t0)).toThrow(/no passkey signature is stored for its terms/);
    db.prepare("UPDATE passkey_assertions SET terms_sha256 = ? WHERE proposal_id = 'P-0001'").run(termsHash(changed));
    expect(() => beginExecution(db, "P-0001", undefined, t0)).toThrow(/no stored passkey signature verifies over its exact terms \(the passkey signed other terms\)/);
    expect(db.prepare("SELECT status FROM proposals WHERE proposal_id = 'P-0001'").get()).toEqual({ status: "APPROVED" });
  });

  it("another key refused: a second ML-DSA passkey, an ES256 passkey or another level using the enrolled credential id", async () => {
    const { db, auth } = await enrolled();
    const hash = propose(db, "P-0001");
    const c = { challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: 1 };
    for (const other of [new PqAuthenticator(-49), new PqAuthenticator(-48), new FakeAuthenticator()]) {
      const forged = { ...other.sign(c), id: auth.credentialId, rawId: auth.credentialId };
      expect(await processAssertion(db, approval("P-0001", hash, forged), t0)).toMatchObject({ status: "refused", message: "the signature does not verify" });
    }
    // Wrong origin, wrong RP id, no user verification: as for ES256.
    for (const [bad, why] of [[{ origin: "https://evil.example" }, /not https:\/\/kit11/], [{ rpId: "evil.example" }, /another RP id/], [{ userVerified: false }, /User verification required/]] as const) {
      expect(await processAssertion(db, approval("P-0001", hash, auth.sign({ ...c, ...bad })), t0)).toMatchObject({ status: "refused", message: expect.stringMatching(why) });
    }
    expect(await processAssertion(db, approval("P-0001", hash, auth.sign(c)), t0)).toMatchObject({ status: "approved" });
  });

  it("a COSE key that is not what it says is refused at enrolment: alg mismatched, size mismatched, a private key, EC2 claiming ML-DSA", async () => {
    const pq65as44 = (m: Map<number, unknown>) => new Map(m).set(3, -48);
    const cases: [PqAuthenticator, RegExp][] = [
      [new PqAuthenticator(-49, { cose: (m) => new Map(m).set(3, -7) }), /algorithm -7 is not ML-DSA/],
      [new PqAuthenticator(-49, { cose: pq65as44 }), /an ML-DSA-44 public key is 1312 bytes, not 1952/],
      [new PqAuthenticator(-48, { cose: (m) => new Map(m).set(3, -49) }), /an ML-DSA-65 public key is 1952 bytes, not 1312/],
      [new PqAuthenticator(-49, { cose: (m) => new Map(m).set(-2, new Uint8Array(32)) }), /carries a private key/],
      [new PqAuthenticator(-49, { cose: (m) => new Map(m).set(1, 2) }), /Unexpected public key alg "-49", expected one of "-7, -257"/],
      [new PqAuthenticator(-49, { fmt: "packed" }), /attestation "none" only, not "packed"/],
    ];
    for (const [auth, why] of cases) expect(await enrolVerdict(auth)).toEqual({ ok: false, reason: expect.stringMatching(why) });
    // And a pinned key whose alg was rewritten after enrolment (another level's label) verifies nothing.
    const { db, auth, pk } = await enrolled();
    const relabelled = b64(isoCBOR.encode(new Map<number, unknown>([[1, 7], [3, -50], [-1, auth.publicKey]]) as never));
    const hash = propose(db, "P-0001");
    const signed = auth.sign({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: 1 });
    expect(await verifyApprovalSignature(signed, hash, { ...pk, public_key: relabelled })).toEqual({ ok: false, reason: "an ML-DSA-87 public key is 2592 bytes, not 1952" });
    expect(verifyStoredSignature(signed, hash, { ...pk, public_key: relabelled })).toEqual({ ok: false, reason: "an ML-DSA-87 public key is 2592 bytes, not 1952" });
  });

  it("the enrolment window's challenge, origin, RP id and user verification hold as for ES256", async () => {
    const db = openDb(":memory:");
    const { window } = openEnrolment(db, { rpId: RP, origin: ORIGIN }, t0);
    const a = new PqAuthenticator();
    const verdict = (c: Parameters<PqAuthenticator["register"]>[0]) => verifyEnrolmentResponse(a.register(c), window);
    expect(await verdict({ challenge: "b3RoZXI", origin: ORIGIN, rpId: RP })).toEqual({ ok: false, reason: expect.stringMatching(/Unexpected registration response challenge/) });
    expect(await verdict({ challenge: window.challenge, origin: "https://evil.example", rpId: RP })).toEqual({ ok: false, reason: expect.stringMatching(/Unexpected registration response origin/) });
    expect(await verdict({ challenge: window.challenge, origin: ORIGIN, rpId: "evil.example" })).toEqual({ ok: false, reason: expect.stringMatching(/Unexpected RP ID hash/) });
    expect(await verdict({ challenge: window.challenge, origin: ORIGIN, rpId: RP, userVerified: false })).toEqual({ ok: false, reason: "User verification was required, but user could not be verified" });
    expect(await verdict({ challenge: window.challenge, origin: ORIGIN, rpId: RP })).toMatchObject({ ok: true, credentialId: a.credentialId, backupEligible: true });
    expect(await verifyEnrolmentResponse(new PqAuthenticator(-49, { deviceBound: true }).register({ challenge: window.challenge, origin: ORIGIN, rpId: RP }), window)).toMatchObject({ ok: true, backupEligible: false });
  });

  it("the counter only moves forward, and a passkey that keeps none (0 and 0) still signs", async () => {
    const { db, auth, pk } = await enrolled();
    const hash = propose(db, "P-0001");
    const at = (counter: number) => auth.sign({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter });
    expect(await verifyApprovalSignature(at(5), hash, pk, 5)).toEqual({ ok: false, reason: "Response counter value 5 was lower than expected 5" });
    expect(await verifyApprovalSignature(at(6), hash, pk, 5)).toEqual({ ok: true, newCounter: 6, backupEligible: true });
    expect(await verifyApprovalSignature(at(0), hash, pk, 0)).toEqual({ ok: true, newCounter: 0, backupEligible: true });
  });

  it("ML-DSA-44 and ML-DSA-87 enrol and approve too (an ML-DSA-87 signature is 4627 bytes, within the submission's limit)", async () => {
    for (const alg of [-48, -50] as PqAlg[]) {
      const { db, auth } = await enrolled(new PqAuthenticator(alg));
      const hash = propose(db, "P-0001");
      const signed = auth.sign({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: 1 });
      expect(Buffer.from(signed.response.signature, "base64url").length).toBe(ML_DSA_COSE[alg]!.signature);
      expect(await processAssertion(db, approval("P-0001", hash, signed), t0)).toMatchObject({ status: "approved" });
      expect(beginExecution(db, "P-0001", undefined, t0)).toMatchObject({ total: "0.60" });
    }
  });

  it("ES256 is unchanged beside it: an ES256 passkey enrols and approves, and an ML-DSA signature for it is refused", async () => {
    const { db, auth } = await enrolled(new FakeAuthenticator());
    const hash = propose(db, "P-0001");
    const c = { challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: 1 };
    const pq = { ...new PqAuthenticator().sign(c), id: auth.credentialId, rawId: auth.credentialId };
    expect(await processAssertion(db, approval("P-0001", hash, pq), t0)).toMatchObject({ status: "refused" });
    expect(await processAssertion(db, approval("P-0001", hash, auth.sign(c)), t0)).toMatchObject({ status: "approved" });
    expect(beginExecution(db, "P-0001", undefined, t0)).toMatchObject({ total: "0.60" });
  });
});

describe("the synchronous re-check and the async verifier give the same answer for an ML-DSA passkey", () => {
  const max = new PqAuthenticator();
  const HASH = sha256Hex("the exact terms");
  const pk: PasskeyRow = { credential_id: max.credentialId, public_key: b64(max.coseKey()), counter: 0, transports: null, rp_id: RP, origin: ORIGIN, label: "max", aaguid: null, registration_json: "{}", enrolled_at: "2026-12-04T09:00:00Z", status: "ACTIVE" };
  const good = max.sign({ challenge: challengeFor(HASH), origin: ORIGIN, rpId: RP, counter: 3 });
  const flipSig = { ...good, response: { ...good.response, signature: b64(Buffer.from(good.response.signature, "base64url").map((v, i) => (i === 100 ? v ^ 1 : v))) } };

  it.each([
    ["a genuine signature over the exact terms", good, HASH, true],
    ["the same signature for other terms", good, sha256Hex("other terms"), false],
    ["one bit of the signature changed", flipSig, HASH, false],
    ["a signature cut short", { ...good, response: { ...good.response, signature: good.response.signature.slice(0, 400) } }, HASH, false],
  ] as const)("%s", async (_, r, hash, ok) => {
    const sync = verifyStoredSignature(r as AuthenticationResponseJSON, hash, pk);
    const async_ = await verifyApprovalSignature(r as AuthenticationResponseJSON, hash, pk, 0);
    expect({ sync: sync.ok, async: async_.ok }).toEqual({ sync: ok, async: ok });
  });

  it("the library is never a static import of the passkey code, and a Worker loads it only for a company with an ML-DSA key", async () => {
    const { build } = await import("esbuild");
    for (const entry of ["src/passkey/webauthn.ts", "src/passkey/storedSignature.ts", "src/proof/bundleNode.ts", "cloud/src/engine/hostWorker.ts"]) {
      const r = await build({ entryPoints: [entry], bundle: true, platform: "node", packages: "external", format: "esm", metafile: true, write: false, logLevel: "silent", loader: { ".sql": "text" } });
      const pq = Object.values(r.metafile.inputs).flatMap((m) => m.imports.filter((i) => i.external && i.path.startsWith("@noble/post-quantum")).map((i) => i.kind));
      expect({ entry, kinds: [...new Set(pq)] }).toEqual({ entry, kinds: ["dynamic-import"] });
    }
    const { db } = await enrolled(new FakeAuthenticator());
    expect(hasMlDsaKey(db)).toBe(false);
    expect(hasMlDsaKey((await enrolled()).db)).toBe(true);
  });

  it("without the library, both refuse (never pass) and say why; ES256 is untouched", async () => {
    const es = new FakeAuthenticator();
    const esRow: PasskeyRow = { ...pk, credential_id: es.credentialId, public_key: b64(Buffer.from(isoCBOR.encode(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(es.publicJwk.x, "base64url")], [-3, Buffer.from(es.publicJwk.y, "base64url")]]) as never))) };
    simulatePasskeyMlDsaMissing(true);
    try {
      expect(verifyStoredSignature(good, HASH, pk)).toEqual({ ok: false, reason: "ML-DSA-65 cannot be checked here: @noble/post-quantum is not installed or not loaded" });
      expect(await verifyApprovalSignature(good, HASH, pk, 0)).toEqual({ ok: false, reason: expect.stringMatching(/cannot be checked here/) });
      expect(await enrolVerdict(new PqAuthenticator())).toEqual({ ok: false, reason: expect.stringMatching(/cannot be checked here/) });
      expect(await verifyApprovalSignature(es.sign({ challenge: challengeFor(HASH), origin: ORIGIN, rpId: RP, counter: 1 }), HASH, esRow, 0)).toMatchObject({ ok: true });
    } finally {
      simulatePasskeyMlDsaMissing(false);
    }
    expect(verifyStoredSignature(good, HASH, pk)).toEqual({ ok: true });
  });
});

describe("Purser Cloud: an ML-DSA passkey pays, one cent changed is refused, and the proof bundle checks it", () => {
  let c: TestCloud;
  let paid: ProofBundle;
  let refused: ProofBundle;
  const failed = (r: ProofResult) => r.checks.filter((x) => !x.ok).map((x) => x.check);

  beforeAll(async () => {
    c = testCloud({ engine: true, tryIt: {} });
    expect((await c.req("POST", "/v1/try/admin", { key: ADMIN_TOKEN, body: { op: "set", key: "starts", value: "on" } })).status).toBe(200);
    const s = (await c.req("POST", "/v1/try/start", { body: {}, headers: { "cf-connecting-ip": "203.0.113.78" } })).json.session as string;
    const invoice = ((await c.req("POST", "/v1/engine/samples/clean", { key: s })).json.invoice as { id: string }).id;
    const phone = new PqAuthenticator(-49);
    const st = await c.req("POST", "/v1/engine/passkey/start", { key: s });
    const fin = await c.req("POST", "/v1/engine/passkey/finish", { key: s, body: { code: st.json.code, credential: phone.register({ challenge: st.json.challenge as string, origin: CLOUD_ORIGIN, rpId: CLOUD_RP }) } });
    expect(fin.status, JSON.stringify(fin.json)).toBe(200);
    const p = (await c.req("POST", `/v1/engine/invoices/${invoice}/pay`, { key: s })).json.proposal as { id: string; challenge: string; terms_sha256: string };
    expect(p.challenge).toBe(challengeFor(p.terms_sha256));
    const signed = phone.sign({ challenge: p.challenge, origin: CLOUD_ORIGIN, rpId: CLOUD_RP, counter: 1 });
    const ok = await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: s, body: { terms_sha256: p.terms_sha256, credential: signed } });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    const terms = (await c.req("GET", `/v1/engine/proposals/${p.id}/terms`, { key: s })).json.terms as Record<string, unknown>;
    const no = await c.req("POST", `/v1/engine/proposals/${p.id}/pay`, { key: s, body: { terms: { ...terms, amount: "1850.01" }, credential: signed } });
    expect(no.json.outcome, JSON.stringify(no.json).slice(0, 600)).toBe("refused");
    refused = no.json.proof as unknown as ProofBundle;
    const yes = await c.req("POST", `/v1/engine/proposals/${p.id}/pay`, { key: s, body: { terms, credential: signed } });
    expect(yes.json.outcome, JSON.stringify(yes.json)).toBe("paid");
    paid = yes.json.proof as unknown as ProofBundle;
  });
  afterAll(() => c.close());

  it("the paid bundle and the refusal both verify, the signature as ML-DSA-65 (COSE alg -49)", async () => {
    expect(paid.public_key.alg).toBe(-49);
    const r = await verifyProofBundle(paid);
    expect(failed(r)).toEqual([]);
    expect(r.checks.find((x) => x.check === "signature")!.detail).toMatch(/^ML-DSA-65 verifies over authenticatorData/);
    expect(failed(await verifyProofBundle(refused))).toEqual([]);
  });

  it("a changed cent, a changed signature byte or a relabelled key fails the bundle", async () => {
    const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
    const cent = copy(paid);
    cent.terms = { ...cent.terms, amount: "1850.01" };
    expect(failed(await verifyProofBundle(cent))).toEqual(expect.arrayContaining(["terms hash"]));
    const sig = copy(paid);
    const raw = Buffer.from(sig.assertion.signature, "base64url");
    raw[10] = raw[10]! ^ 1;
    sig.assertion.signature = raw.toString("base64url");
    expect(failed(await verifyProofBundle(sig))).toEqual(["signature"]);
    const relabelled = copy(paid);
    const m = isoCBOR.decodeFirst<Map<number, unknown>>(Buffer.from(relabelled.public_key.cose, "base64url"));
    relabelled.public_key.cose = b64(isoCBOR.encode(m.set(3, -48) as never));
    const r = await verifyProofBundle(relabelled);
    expect(failed(r)).toEqual(["signature"]);
    expect(r.checks.find((x) => x.check === "signature")!.detail).toBe("an ML-DSA-44 public key is 1312 bytes, not 1952");
  });

  it("an ML-DSA-87 passkey's signature fits the /try pay route's credential and body limits", () => {
    const a = new PqAuthenticator(-50);
    const credential = a.sign({ challenge: challengeFor(paid.terms_sha256), origin: CLOUD_ORIGIN, rpId: CLOUD_RP, counter: 9 });
    expect(JSON.stringify(credential).length).toBeLessThanOrEqual(CREDENTIAL_MAX_BYTES);
    expect(JSON.stringify({ terms: paid.terms, credential }).length).toBeLessThanOrEqual(PAY_BODY_MAX_BYTES);
  });

  it("where nothing can check ML-DSA (a browser without WebCrypto ML-DSA), the signature check fails and says so", async (ctx) => {
    const pageOnly = new Function(`${PROOF_VERIFY_JS}\nreturn verifyProofBundle;`)() as (b: unknown) => Promise<ProofResult>;
    const r = await pageOnly(paid);
    if (r.checks.find((x) => x.check === "signature")!.ok) return ctx.skip("this runtime checks ML-DSA itself"); // this runtime has WebCrypto ML-DSA: it checked it
    expect(failed(r)).toEqual(["signature"]);
    expect(r.checks.find((x) => x.check === "signature")!.detail).toBe("ML-DSA-65 cannot be checked here: this browser has no ML-DSA (WebCrypto); npm run verify-bundle checks it");
  });
});
