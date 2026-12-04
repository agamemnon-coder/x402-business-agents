// PAP-1 test vectors (docs/spec/pap-1.md, appendix A): for a fixed set of inputs, every intermediate value of the
// approval, computed by Purser's OWN code (never re-implemented here): the canonical terms and their hash, the approval
// challenge, the bytes each passkey leg signs, the leg binding, the notary policy and its genesis pin, the notary
// co-signature and receipt bytes, the notary request and its link digest, the key-log entry and signed tree head, the
// payout request ids, the AP2 signing bytes, and the registries (suite ids, contexts). test/pap-vectors.test.ts calls
// buildVectors() again and requires the committed docs/spec/pap-1-vectors.json, so the spec and the code cannot drift.
//
//   npx tsx scripts/pap-vectors.ts           writes docs/spec/pap-1-vectors.json
//   npx tsx scripts/pap-vectors.ts --check   exits 1 when the committed file differs from what the code computes
//
// Every key here is derived from a public label (SHA-256 of "PAP-1 test vector: ..."): test keys, published on purpose,
// that sign nothing anywhere else. No real account, payee or amount: test money only. Everything is deterministic
// (ES256 under RFC 6979, Ed25519, ML-DSA with extraEntropy false) except the ML-DSA-87 leg, which Purser's browser
// worker signs hedged (FIPS 204's default); its signature is generated once, kept in the committed file, and re-verified
// over the recomputed bytes on every run.

import { createHash, createPrivateKey, createPublicKey } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { p256 } from "@noble/curves/nist.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { canonicalTerms, rejectionSha256, termsHash, TERMS_SCHEMA, TERMS_SCHEMA_V2, type Terms } from "../src/lib/terms.js";
import { APPROVE_TAG, approvalChallengeOf, SIGNIN_TAG, signInChallengeOf, taggedBytes, hexBytes } from "../src/lib/challengeDomain.js";
import { bindChallenge, signWithLeg, taggedChallenge, type LegRecord } from "../src/passkey/pqClient.js";
import { aadBytes, bindText, PQ_AAD_TAG, PQ_ALG, PQ_PRF_LABEL, PQ_PRF_SALT_HEX, PQ_PRF_WORKER_AAGUID, PQ_WRAP_INFO, revokeText } from "../src/passkey/pqShared.js";
import { pqBindHash, pqRevokeHash } from "../src/passkey/pqLeg.js";
import { verifyStoredSignature } from "../src/passkey/storedSignature.js";
import { loadPasskeyMlDsa, mlDsaKeyOf, mlDsaVerifies } from "../src/passkey/mlDsa.js";
import { NOTARY_CONTEXT, notaryMessage, POLICY_CONTEXT, receiptMessage, verifyCosignature, verifyReceipt, type Cosignature } from "../src/notary/cosignature.js";
import { PARTNER_CONTEXT, PARTNER_COSIGN_V, PARTNER_RECEIPT_CONTEXT, partnerMessage } from "../src/notary/partners.js";
import { readPolicyDoc } from "../src/notary/policyChain.js";
import { tierOf, type NotarySetting } from "../src/notary/guard.js";
import { kemKid, LINK_SCHEME, LINK_V, linkIdentityFromSeed, messageSha256, signedBytes } from "../src/notary/link.js";
import { cosign, policyReceipt } from "../notary/src/cosign.js";
import type { NotaryKeys } from "../notary/src/keys.js";
import { passkeysApprove } from "../notary/src/enrolment.js";
import type { Assertion, PinnedPasskey } from "../notary/src/webauthn.js";
import { NOTARIZE_V } from "../src/notary/client.js";
import { canonicalJson, endorsementHash, entryBytes, KEYLOG_ENTRY_SCHEMA, revocationHash, spkiFingerprint, type KeyLogEntry } from "../src/keylog/entry.js";
import { KEYLOG_HEAD_SCHEMA, keyLogSignerFromSeed, signTreeHead } from "../src/keylog/head.js";
import { leafHashOf, rootOf } from "../src/keylog/merkle.js";
import { spkiOfCose } from "../src/keylog/log.js";
import { PQ_CONTEXT } from "../src/audit/pq.js";
import { openDb } from "../src/db/open.js";
import { payoutRequestId, replacementRequestId } from "../src/payouts/requestId.js";
import { AGENT_CONTEXT, hybridMessage } from "../src/crypto/agentIdentitySuite.js";
import { CRYPTO_ALLOW_LIST, KNOWN_SCHEMES } from "../src/config/cryptoAgility.js";
import { ROTATION_TAG } from "../src/crypto/rotation/event.js";
import { CONFIRM_TAG } from "../src/policy/secondChannel.js";
import { invoiceKeyLoose, ledgerParts } from "../src/lib/invoiceKey.js";
import { skeleton } from "../src/policy/fraudCore.js";

/** What attempt 0's request id hashes (src/payouts/requestId.ts billKey, with the code's own skeleton and invoice key). */
function payoutSeedText(companyKey: string, b: { invoice_no: string; vendor: string }): string {
  const p = ledgerParts(b.invoice_no);
  return `purser:payout:1:${companyKey}\n${skeleton(p.vendor ?? b.vendor)}\n${invoiceKeyLoose(p.no)}`;
}

export const VECTORS_FILE = join(dirname(fileURLToPath(import.meta.url)), "..", "docs", "spec", "pap-1-vectors.json");

const sha256 = (b: Uint8Array | string): Buffer => createHash("sha256").update(b).digest();
const hex = (b: Uint8Array): string => Buffer.from(b).toString("hex");
const b64u = (b: Uint8Array): string => Buffer.from(b).toString("base64url");
/** A test key's 32 bytes, from its public label. */
const seedOf = (label: string): Uint8Array => new Uint8Array(sha256(`PAP-1 test vector: ${label}`));

/** Where the CFO's legs sign (a reserved example domain). */
const RP = { rpId: "approve.example", origin: "https://approve.example" };
const COMPANY = "co_pap1_test";
const NOTARIZED_AT = "2026-12-04T09:00:00.000Z";
const ACTIVE_FROM = "2026-12-01T00:00:00.000Z";

// --- The CFO's keys ---------------------------------------------------------------------------------------------------

const PKCS8_ED25519 = Buffer.from("302e020100300506032b657004220420", "hex");
const edKey = (seed: Uint8Array) => createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, Buffer.from(seed)]), format: "der", type: "pkcs8" });
const edPublic = (seed: Uint8Array) => Buffer.from(createPublicKey(edKey(seed)).export({ format: "jwk" }).x!, "base64url");

function es256Key() {
  const priv = seedOf("CFO ES256 passkey private key");
  const pub = p256.getPublicKey(priv, false); // 0x04 || x || y
  const cose = isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 2], [3, -7], [-1, 1], [-2, pub.slice(1, 33)], [-3, pub.slice(33, 65)]]));
  return { priv, cose: b64u(cose), credentialId: b64u(seedOf("CFO ES256 passkey credential id").slice(0, 16)) };
}

/** The ES256 leg's authenticator data: rpIdHash || flags (UP, UV, BE, BS) || signCount 0, as a synced platform passkey gives. */
const es256AuthData = (): Uint8Array => new Uint8Array(Buffer.concat([sha256(RP.rpId), Buffer.from([0x1d]), Buffer.alloc(4)]));
const clientDataJson = (challenge: string): string => JSON.stringify({ type: "webauthn.get", challenge, origin: RP.origin, crossOrigin: false });

/** The ML-DSA-87 leg (the console worker's kind), wrapped under the PRF output exactly as pqClient.bindLeg wraps it. */
async function pqLeg(partner: string): Promise<{ rec: LegRecord; prf: Uint8Array; publicKey: Uint8Array; legId: string }> {
  const seed = seedOf("CFO ML-DSA-87 leg seed (FIPS 204 xi)");
  const prf = seedOf("CFO passkey PRF output");
  const legId = b64u(seedOf("CFO ML-DSA-87 leg credential id").slice(0, 16));
  const { ml_dsa87 } = await import("@noble/post-quantum/ml-dsa.js");
  const { publicKey } = ml_dsa87.keygen(seed);
  const subtle = globalThis.crypto.subtle;
  const ikm = await subtle.importKey("raw", prf as BufferSource, "HKDF", false, ["deriveKey"]);
  const key = await subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: new TextEncoder().encode(PQ_WRAP_INFO) }, ikm, { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
  const iv = seedOf("CFO ML-DSA-87 leg wrap IV").slice(0, 12);
  const wrapped = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv, additionalData: aadBytes(partner, COMPANY, legId) as BufferSource, tagLength: 128 }, key, seed as BufferSource));
  return { rec: { credential_id: legId, partner_credential_id: partner, company_id: COMPANY, alg: PQ_ALG, version: 1, wrapped_seed: b64u(wrapped), iv: b64u(iv) }, prf, publicKey, legId };
}

// --- The notaries -----------------------------------------------------------------------------------------------------

function notaryKeys(name: string): NotaryKeys {
  const edSeed = seedOf(`notary ${name} Ed25519 seed`);
  const { secretKey, publicKey } = ml_dsa65.keygen(seedOf(`notary ${name} ML-DSA-65 seed`));
  const edPub = edPublic(edSeed);
  return {
    ed25519: edKey(edSeed), ed25519Public: edPub.toString("base64url"), mlDsaSecret: secretKey, mlDsaPublic: b64u(publicKey),
    keyId: createHash("sha256").update(edPub).update(publicKey).digest("hex").slice(0, 16),
  };
}

// --- The inputs -------------------------------------------------------------------------------------------------------

/** The fixed terms: a tier A payment (v1), a tier B payment with the payee check (v2), a tier C payment with text to escape. */
function inputs(): { name: string; terms: Terms }[] {
  return [
    { name: "tier-a-invoice-v1", terms: { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: "P-0001", expires_at: "2026-12-05T09:00:00Z", amount: "250.00", currency: "EUR", invoice_no: "TEST-INV-001", vendor: "Test Supplier One", beneficiary_id: "ben_test_0001", transfer_request_id: "" } as Terms },
    { name: "tier-b-supplier-v2-payee-check", terms: { schema: TERMS_SCHEMA_V2, kind: "supplier_payment", proposal_id: "P-0002", expires_at: "2026-12-05T09:00:00.000Z", amount: "4800.00", currency: "EUR", invoice_no: "TEST-INV-002", vendor: "Test Supplier Two", beneficiary_id: "ben_test_0002", transfer_request_id: "", payee_check: { result: "match", checked_at: "2026-12-04T08:00:00Z", provider_ref: "vop-test-0002" } } as Terms },
    { name: "tier-c-invoice-v1-escapes", terms: { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: "P-0003", expires_at: "2026-12-05T09:00:00Z", amount: "25000.00", currency: "EUR", invoice_no: "TEST-INV-003", vendor: "Fournisseur d'essai Éèç \"trois\"", memo: "line1\nline2\ttab é € 🚀", lines: [{ sku: "B", qty: "2" }, { qty: "1", sku: "A" }], beneficiary_id: "ben_test_0003", transfer_request_id: "" } as Terms },
  ];
}

/** The notary policy version 1 (the genesis), as its canonical JSON text. */
function policyText(es: ReturnType<typeof es256Key>, leg: { credentialId: string; spki: string }): { text: string; notaries: Record<string, NotaryKeys> } {
  const notaries = Object.fromEntries(["N1", "N2", "N3"].map((n) => [n, notaryKeys(n)])) as Record<string, NotaryKeys>;
  const doc = {
    kind: "notary_enrolment", company: COMPANY, version: "1",
    // The CFO's passkey and its bound ML-DSA-87 leg (PAP-1 section 7.4): a notary verifies both legs itself (D1, closed).
    passkeys: [
      { credential_id: es.credentialId, alg: "ES256", spki: b64u(spkiOfCose(es.cose).spki), rp_id: RP.rpId, origin: RP.origin, person: "Test CFO" },
      { credential_id: leg.credentialId, alg: "ML-DSA-87", spki: leg.spki, rp_id: RP.rpId, origin: RP.origin, person: "Test CFO", bound_to: es.credentialId },
    ],
    policy: { currency: "EUR", min_people: "1", max_amount: "50000.00", payees: ["ben_test_0001", "ben_test_0002", "ben_test_0003"], hybrid: "required" },
    quorum: {
      notaries: (["N1", "N2", "N3"] as const).map((n) => ({ name: n, key_id: notaries[n]!.keyId, ed25519: notaries[n]!.ed25519Public, ml_dsa_65: notaries[n]!.mlDsaPublic, online: n === "N3" ? "no" : "yes" })),
      tiers: [{ above: "1000.00", k: "1", from: ["N1", "N2"] }, { above: "10000.00", k: "2", from: ["N1", "N2", "N3"] }],
    },
  };
  return { text: jcs(doc as unknown as Json), notaries };
}

// --- The vectors ------------------------------------------------------------------------------------------------------

export interface PapVectors { [k: string]: unknown }

/**
 * Every vector, from the code. `previous`: the committed vectors, whose ML-DSA-87 leg signatures are kept when they still
 * verify over the recomputed bytes (that signature is hedged, so it is not recomputed); without them, new ones are made.
 */
export async function buildVectors(previous?: PapVectors | null): Promise<PapVectors> {
  await loadPasskeyMlDsa();
  const es = es256Key();
  const leg = await pqLeg(es.credentialId);
  const legCose = b64u(isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 7], [3, PQ_ALG], [-1, leg.publicKey]])));
  const legKey = mlDsaKeyOf(isoCBOR.decodeFirst(new Uint8Array(Buffer.from(legCose, "base64url"))));
  if (legKey instanceof Error) throw legKey;
  const legSpkiDer = Buffer.concat([Buffer.from("30820a32300b060960864801650304031303820a2100", "hex"), leg.publicKey]);
  const { text: policy, notaries } = policyText(es, { credentialId: leg.legId, spki: b64u(legSpkiDer) });
  const doc = readPolicyDoc(policy); // the guard's own strict reader
  const policySha256 = hex(sha256(policy));
  const setting = { doc } as unknown as NotarySetting;
  const prevTerms = (previous?.terms as { name: string; pq_leg: { assertion: AuthenticationResponseJSON } }[] | undefined) ?? [];

  // The ledger's company key and the request ids (src/payouts/requestId.ts).
  const db = openDb(":memory:");
  const companyKey = hex(seedOf("company key of the test ledger"));
  // A throwaway in-memory ledger: its random key is replaced by the published test key (a real ledger's key never changes).
  db.exec("DROP TRIGGER company_key_fixed");
  db.prepare("UPDATE company_key SET key = ? WHERE id = 1").run(companyKey);

  const purserLink = linkIdentityFromSeed(seedOf("Purser notary-link identity"));
  const notaryLink = linkIdentityFromSeed(seedOf("notary N1 link identity"));

  const termsVectors = [];
  const pqLegsRefreshed: string[] = [];
  for (const { name, terms: t0 } of inputs()) {
    const bill = { invoice_no: String(t0.invoice_no), vendor: String(t0.vendor) };
    const rid = payoutRequestId(db, bill);
    const terms = { ...t0, transfer_request_id: rid } as Terms;
    const canonical = canonicalTerms(terms);
    const sha = termsHash(terms);
    const challengeInput = taggedBytes(APPROVE_TAG, hexBytes(sha));
    const challenge = await approvalChallengeOf(sha);
    if ((await taggedChallenge(sha)) !== challenge) throw new Error("the browser worker's challenge differs from the engine's");
    const cdj = clientDataJson(challenge);

    // The ES256 leg: what the hardware passkey signs, and its signature (RFC 6979), checked by the guard's own verifier.
    const esAuth = es256AuthData();
    const esSigned = Buffer.concat([esAuth, sha256(cdj)]);
    const esSig = p256.sign(sha256(esSigned), es.priv, { lowS: false }).toDERRawBytes();
    const esAssertion = { id: es.credentialId, rawId: es.credentialId, type: "public-key", clientExtensionResults: {}, response: { clientDataJSON: b64u(Buffer.from(cdj)), authenticatorData: b64u(esAuth), signature: b64u(esSig) } } as unknown as AuthenticationResponseJSON;
    const esOk = verifyStoredSignature(esAssertion, sha, { credential_id: es.credentialId, public_key: es.cose, rp_id: RP.rpId, origin: RP.origin });
    if (!esOk.ok) throw new Error(`${name}: the ES256 leg does not verify: ${esOk.reason}`);

    // The ML-DSA-87 leg, signed by Purser's browser worker code over the same challenge.
    const fresh = await signWithLeg(leg.rec, new Uint8Array(leg.prf), challenge, RP) as unknown as AuthenticationResponseJSON;
    const pqSigned = Buffer.concat([Buffer.from(fresh.response.authenticatorData, "base64url"), sha256(Buffer.from(fresh.response.clientDataJSON, "base64url"))]);
    const kept = prevTerms.find((p) => p.name === name)?.pq_leg.assertion;
    const keep = kept && kept.response.authenticatorData === fresh.response.authenticatorData && kept.response.clientDataJSON === fresh.response.clientDataJSON
      && mlDsaVerifies(legKey, pqSigned, Buffer.from(kept.response.signature, "base64url"));
    const pqAssertion = keep ? kept : fresh;
    if (!keep) pqLegsRefreshed.push(name);
    if (!mlDsaVerifies(legKey, pqSigned, Buffer.from(pqAssertion.response.signature, "base64url"))) throw new Error(`${name}: the ML-DSA-87 leg does not verify`);

    // The notaries: the tier, the co-signature bytes, each counted notary's co-signature (verified by the guard's code).
    const tier = tierOf(setting, terms as unknown as { amount?: unknown; currency?: unknown });
    const msg = notaryMessage(sha, policySha256, rid, NOTARIZED_AT);
    const cosignatures = (tier?.from ?? []).map((n) => {
      const c = cosign(notaries[n]!, sha, policySha256, rid, NOTARIZED_AT) as Cosignature;
      const v = verifyCosignature(c, { ed25519: notaries[n]!.ed25519Public, ml_dsa_65: notaries[n]!.mlDsaPublic, key_id: notaries[n]!.keyId }, { terms_sha256: sha, request_id: rid, policy_sha256: policySha256 });
      if (!v.ok) throw new Error(`${name}: ${n}'s co-signature does not verify: ${v.reason}`);
      return { notary: n, key_id: c.key_id, ed25519: c.ed25519, ml_dsa_65_sha256: hex(sha256(Buffer.from(c.ml_dsa_65, "base64url"))) };
    });

    // The request to a notary, as src/notary/client.ts builds it (v2: each passkey signature and its bound leg's, and the
    // hybrid signal), and the link message that carries it (src/notary/link.ts). The notary's own rule must take both legs
    // and refuse the ES256 one alone (notary/src/enrolment.ts passkeysApprove, the pins of the policy above).
    const body = JSON.stringify({ v: NOTARIZE_V, company: COMPANY, terms: canonical, terms_sha256: sha, request_id: rid, assertions: [esAssertion, pqAssertion], hybrid_required: true });
    const pins = doc.passkeys as unknown as PinnedPasskey[];
    const both = passkeysApprove(pins, "1", sha, [esAssertion, pqAssertion] as unknown as Assertion[], { hybrid: true });
    if (!both.ok) throw new Error(`${name}: the notary's rule refuses both legs: ${both.reason}`);
    if (passkeysApprove(pins, "1", sha, [esAssertion] as unknown as Assertion[], { hybrid: true }).ok) throw new Error(`${name}: the notary's rule takes the ES256 leg alone`);
    const linkMsg = { v: LINK_V as "purser.notary-link/v1", kind: "request" as const, from: purserLink.keyId, to: kemKid(notaryLink.kem.publicKey), id: hex(seedOf(`${name} link message id`).slice(0, 16)), at: NOTARIZED_AT, path: "/v1/notarize", body, reply_kem: b64u(purserLink.kem.publicKey) };

    termsVectors.push({
      name,
      terms,
      canonical_terms: canonical,
      canonical_terms_utf8_bytes: Buffer.byteLength(canonical, "utf8"),
      terms_sha256: sha,
      challenge_input_hex: hex(challengeInput),
      challenge_sha256_hex: Buffer.from(challenge, "base64url").toString("hex"),
      challenge_b64url: challenge,
      rejection_sha256: rejectionSha256(sha),
      rejection_challenge_b64url: await approvalChallengeOf(rejectionSha256(sha)),
      client_data_json: cdj,
      client_data_sha256: hex(sha256(cdj)),
      es256_leg: { authenticator_data_hex: hex(esAuth), signed_bytes_hex: hex(esSigned), signature_der_b64url: b64u(esSig), assertion: esAssertion },
      pq_leg: {
        alg: PQ_ALG,
        authenticator_data_hex: Buffer.from(pqAssertion.response.authenticatorData, "base64url").toString("hex"),
        client_data_json: Buffer.from(pqAssertion.response.clientDataJSON, "base64url").toString("utf8"),
        signed_bytes_hex: hex(pqSigned),
        assertion: pqAssertion,
      },
      notary: {
        tier: tier ? { above: tier.above, k: tier.k, from: tier.from } : null,
        cosignature_message_hex: hex(msg),
        cosignatures,
        request_body_sha256: hex(sha256(body)),
        link_message: { ...linkMsg, body: `(the request body: SHA-256 ${hex(sha256(body))})` },
        link_signed_bytes_sha256: hex(sha256(signedBytes(linkMsg))),
        link_message_sha256: messageSha256(linkMsg),
      },
    });
  }

  // The leg binding (pqBindHash) and its challenge, as the engine and the worker compute them.
  const spkiOfLeg = hex(sha256(legSpkiDer));
  const bindHash = pqBindHash(es.credentialId, leg.legId, spkiOfLeg);
  if (hex(sha256(bindText(es.credentialId, leg.legId, spkiOfLeg))) !== bindHash) throw new Error("bindText and pqBindHash differ");
  const bindCh = await approvalChallengeOf(bindHash);
  if ((await bindChallenge(es.credentialId, leg.legId, spkiOfLeg)) !== bindCh) throw new Error("the worker's binding challenge differs");

  // The notary policy receipts (the genesis version's online notaries).
  const receipts = (["N1", "N2"] as const).map((n) => {
    const r = policyReceipt(notaries[n]!, COMPANY, policySha256, ACTIVE_FROM);
    const v = verifyReceipt(r, { ed25519: notaries[n]!.ed25519Public, ml_dsa_65: notaries[n]!.mlDsaPublic, key_id: notaries[n]!.keyId }, { company: COMPANY, policy_sha256: policySha256 });
    if (!v.ok) throw new Error(`${n}'s receipt does not verify: ${v.reason}`);
    return { notary: n, key_id: r.key_id, ed25519: r.ed25519, ml_dsa_65_sha256: hex(sha256(Buffer.from(r.ml_dsa_65, "base64url"))) };
  });

  // The key log: the CFO's ES256 key as entry 0 (first_key), its leaf, the root, and the signed tree head.
  const log = keyLogSignerFromSeed(seedOf("company key-log signing seed"), hex(seedOf("company key-log blinded id").slice(0, 16)));
  const { spki, algorithm } = spkiOfCose(es.cose);
  const entry: KeyLogEntry = {
    v: KEYLOG_ENTRY_SCHEMA, log: log.logId, seq: 0, event: "enrol", key_type: "passkey", credential_id: es.credentialId,
    fingerprint: spkiFingerprint(b64u(spki)), algorithm, key: { cose: es.cose, spki: b64u(spki), rp_id: RP.rpId, origin: RP.origin },
    at: "2026-12-01T00:00:00.000Z", authorised_by: { kind: "first_key" },
  };
  const leaf = leafHashOf(entryBytes(entry));
  const root = rootOf([leaf]);
  const head = signTreeHead(log, 1, root, "2026-12-01T00:00:01.000Z");
  const { sig: headSig, pq_sig: headPq, ...headBody } = head;

  // The request ids of one bill: attempt 0 and the replacement chain.
  const bill = { invoice_no: "TEST-INV-001", vendor: "Test Supplier One" };
  const rid0 = payoutRequestId(db, bill);
  db.close();

  // AP2: the bytes both legs of an agent key sign, for a mandate and a capability statement.
  const ap2Body = { vct: "purser.ap2/payment-mandate/v1", tenant: COMPANY, terms_sha256: (termsVectors[0] as { terms_sha256: string }).terms_sha256 };

  const vectors: PapVectors = {
    spec: "PAP-1, the Purser Approval Protocol, version 1 (docs/spec/pap-1.md)",
    generated_by: "scripts/pap-vectors.ts (from the code; test/pap-vectors.test.ts recomputes it)",
    note: "Test keys derived from public labels (SHA-256 of 'PAP-1 test vector: <label>'); test money only; no real account or payee.",
    relying_party: RP,
    company: COMPANY,
    tags: {
      approve: APPROVE_TAG, signin: SIGNIN_TAG, reject_prefix: "kit11 reject v1 ", confirm: CONFIRM_TAG, key_rotation: ROTATION_TAG,
      pq_leg_bind: "purser.pq-leg.bind/v1", pq_leg_revoke: "purser.pq-leg.revoke/v1", approval_key_endorse: "purser.approval-key.endorse/v1", approval_key_revoke: "purser.approval-key.revoke/v1",
      pq_prf_label: PQ_PRF_LABEL, pq_wrap_info: PQ_WRAP_INFO, pq_aad: PQ_AAD_TAG,
      notary: NOTARY_CONTEXT, notary_policy: POLICY_CONTEXT, notary_partner: PARTNER_CONTEXT, notary_partner_receipt: PARTNER_RECEIPT_CONTEXT,
      notary_link: LINK_V, notarize_request: NOTARIZE_V, partner_cosign_request: PARTNER_COSIGN_V, keylog_entry: KEYLOG_ENTRY_SCHEMA, keylog_head: KEYLOG_HEAD_SCHEMA,
      payout_request_id: "purser:payout:1:", replacement_request_id: "purser:replacement:1:",
      terms_schemas: [TERMS_SCHEMA, TERMS_SCHEMA_V2],
    },
    fips204_contexts: PQ_CONTEXT,
    agent_contexts: AGENT_CONTEXT,
    suites: { known: KNOWN_SCHEMES, allowed: CRYPTO_ALLOW_LIST, notary_link: LINK_SCHEME },
    terms: termsVectors,
    signin: { nonce_b64url: b64u(seedOf("sign-in nonce").slice(0, 32)), challenge_b64url: await signInChallengeOf(b64u(seedOf("sign-in nonce").slice(0, 32))) },
    pq_leg_binding: {
      partner_credential_id: es.credentialId, leg_credential_id: leg.legId, leg_cose_b64url: legCose, leg_spki_sha256: spkiOfLeg,
      aaguid: PQ_PRF_WORKER_AAGUID, prf_salt_hex: PQ_PRF_SALT_HEX, wrap_aad_hex: hex(aadBytes(es.credentialId, COMPANY, leg.legId)), wrapped_seed_b64url: leg.rec.wrapped_seed, wrap_iv_b64url: leg.rec.iv,
      bind_text: bindText(es.credentialId, leg.legId, spkiOfLeg), bind_sha256: bindHash, bind_challenge_b64url: bindCh,
      revoke_text: revokeText(leg.legId), revoke_sha256: pqRevokeHash(leg.legId),
    },
    notary_policy: {
      policy_terms: policy, policy_sha256: policySha256, genesis_pin: policySha256,
      notaries: Object.fromEntries(Object.entries(notaries).map(([n, k]) => [n, { key_id: k.keyId, ed25519: k.ed25519Public, ml_dsa_65_sha256: hex(sha256(Buffer.from(k.mlDsaPublic, "base64url"))) }])),
      receipt_message_hex: hex(receiptMessage(COMPANY, policySha256, ACTIVE_FROM)), active_from: ACTIVE_FROM, receipts,
      partner_cosignature_message_hex: hex(partnerMessage({ terms_sha256: (termsVectors[2] as { terms_sha256: string }).terms_sha256, enrolment_sha256: policySha256, tenant: hex(seedOf("partner tenant reference").slice(0, 16)), band: "EUR>10000.00", request_id: rid0, expires_at: "2026-12-05T09:00:00Z", notarized_at: NOTARIZED_AT })),
    },
    key_log: {
      entry, entry_canonical_json: canonicalJson(entry), leaf_hash: leaf, root, head_body: headBody, head_signed_text: canonicalJson(headBody),
      head_ed25519: headSig, head_ml_dsa_65_sha256: hex(sha256(Buffer.from(headPq, "base64url"))),
      endorsement: { credential_id: leg.legId, fingerprint: spkiOfLeg, sha256: endorsementHash(leg.legId, spkiOfLeg), challenge_b64url: await approvalChallengeOf(endorsementHash(leg.legId, spkiOfLeg)) },
      revocation: { credential_id: es.credentialId, fingerprint: entry.fingerprint, sha256: revocationHash(es.credentialId, entry.fingerprint) },
    },
    request_ids: { company_key: companyKey, bill, seed_text: payoutSeedText(companyKey, bill), attempt_0: rid0, attempt_1: replacementRequestId(rid0), attempt_2: replacementRequestId(replacementRequestId(rid0)) },
    ap2: {
      mandate_body: ap2Body, mandate_signed_hex: hex(hybridMessage("mandate", ap2Body)), attestation_signed_hex: hex(hybridMessage("attestation", ap2Body)),
    },
  };
  vectors.count = countVectors(vectors);
  if (previous && pqLegsRefreshed.length) vectors.pq_legs_refreshed = pqLegsRefreshed;
  return vectors;
}

/** How many vectors the file holds: one per terms case per value family, plus each standalone group. */
export function countVectors(v: PapVectors): number {
  const t = (v.terms as unknown[]).length;
  // per terms case: canonical terms, terms hash, challenge, rejection, ES256 leg, ML-DSA leg, notary message, notary request, link digest
  return t * 9 + 1 /* sign-in */ + 1 /* leg binding */ + 1 /* leg revocation */ + 1 /* policy + genesis pin */ + 1 /* receipt */ + 1 /* partner */ + 1 /* key-log entry */ + 1 /* tree head */ + 1 /* endorsement */ + 1 /* revocation */ + 3 /* request ids */ + 2 /* AP2 */;
}

export const vectorsJson = (v: PapVectors): string => `${JSON.stringify(v, null, 2)}\n`;

async function main(): Promise<void> {
  let previous: PapVectors | null;
  try { previous = JSON.parse(readFileSync(VECTORS_FILE, "utf8")) as PapVectors; } catch { previous = null; }
  const v = await buildVectors(previous);
  delete v.pq_legs_refreshed;
  const text = vectorsJson(v);
  if (process.argv.includes("--check")) {
    if (!previous || vectorsJson(previous) !== text) { console.error("pap-vectors: docs/spec/pap-1-vectors.json differs from what the code computes; run npx tsx scripts/pap-vectors.ts"); process.exit(1); }
    console.log(`pap-vectors: ${String(v.count)} vectors, as committed`);
    return;
  }
  writeFileSync(VECTORS_FILE, text);
  console.log(`pap-vectors: wrote ${String(v.count)} vectors to docs/spec/pap-1-vectors.json`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
