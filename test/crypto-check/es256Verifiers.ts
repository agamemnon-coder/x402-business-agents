// The functions that check an ES256 passkey signature where a payment or a sign-in is decided, and two offline checks, as one list: each with the bytes it hashes itself
// (`signed`: authenticatorData || SHA-256(clientDataJSON) of one fixed assertion) and `accepts`, its answer for a key (an
// uncompressed P-256 point) and a signature exactly as an authenticator would send it. Everything but the key and the
// signature is right in that assertion, so the answer is the signature check's.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { canonicalJson } from "../../src/lib/canonicalJson.js";
import { challengeFor, verifyStoredSignature } from "../../src/passkey/storedSignature.js";
import { verifyApprovalSignature } from "../../src/passkey/webauthn.js";
import { verifyProofBundleIndependent } from "../../src/proof/verifyIndependent.js";
import { RECEIPT_FORMAT, verifyReceipt } from "../../src/try/receipt.js";
import { verifyAssertion as notaryVerify } from "../../notary/src/webauthn.js";
import { verifyAssertion as workerVerify } from "../../worker/src/webauthn.js";
import { b64u, coseOf, sha256, spkiOf } from "./wycheproof.js";

const RP = "pay.example", ORIGIN = `https://${RP}`, ID = "Y3JlZA";
const TERMS = { schema: "kit11.approval-terms/v1", kind: "supplier_payment", proposal_id: "P-0001", expires_at: "2026-12-31T00:00:00Z", amount: "1850.00", currency: "EUR" };
const HASH = sha256(canonicalJson(TERMS, "no-numbers")).toString("hex");
const CLIENT = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: challengeFor(HASH), origin: ORIGIN, crossOrigin: false }));
/** RP id hash, user present and verified, counter 7. */
const AUTH = Buffer.concat([sha256(RP), Buffer.from([0x05, 0, 0, 0, 7])]);
const SIGNED = Buffer.concat([AUTH, sha256(CLIENT)]);
const fields = (sig: Uint8Array) => ({ authenticatorData: b64u(AUTH), clientDataJSON: b64u(CLIENT), signature: b64u(sig) });
const response = (sig: Uint8Array) => ({ id: ID, rawId: ID, type: "public-key" as const, clientExtensionResults: {}, response: fields(sig) });
const xy = (point: Uint8Array) => ({ x: b64u(point.subarray(1, 33)), y: b64u(point.subarray(33)) });
const jwk = (point: Uint8Array) => ({ kty: "EC", crv: "P-256", ...xy(point) });

/** A recorded proof bundle (docs/film/under-the-hood/try-proof.json): its passkey and signature are replaced case by case. */
interface Bundle { assertion: { authenticatorData: string; clientDataJSON: string; signature: string }; public_key: { cose: string } }
const PROOF = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../docs/film/under-the-hood/try-proof.json"), "utf8")) as Bundle;
const PROOF_SIGNED = Buffer.concat([Buffer.from(PROOF.assertion.authenticatorData, "base64url"), sha256(Buffer.from(PROOF.assertion.clientDataJSON, "base64url"))]);
const proof = (point: Uint8Array, sig: Uint8Array) => ({ ...PROOF, assertion: { ...PROOF.assertion, signature: b64u(sig) }, public_key: { ...PROOF.public_key, cose: b64u(coseOf(point)) } });

type Checks = { ok: boolean; checks: { check: string; ok: boolean }[] };
/** The answer of a verifier that lists its checks: its "signature" line, with every other line of the format holding. */
const line = (r: Checks): boolean => r.checks.some((c) => c.check === "signature") && r.checks.filter((c) => c.check === "signature").every((c) => c.ok);
const receipt = (point: Uint8Array, sig: Uint8Array) => ({
  receipt: RECEIPT_FORMAT, terms: TERMS, terms_sha256: HASH, algorithm: "ES256", challenge_scheme: "v1", rp_id: RP, origin: ORIGIN, assertion: fields(sig), public_key: jwk(point),
});

export interface Es256Verifier { name: string; signed: Uint8Array; accepts(point: Uint8Array, sig: Uint8Array): boolean | Promise<boolean> }

/** What decides about money: approving, the execution guard's re-check, the sign-in, the notary's co-signature; and the offline receipt check and the second proof verifier. */
export const DECIDING: Es256Verifier[] = [
  { name: "the execution guard's re-check (src/passkey/storedSignature.ts)", signed: SIGNED,
    accepts: (p, s) => verifyStoredSignature(response(s), HASH, { credential_id: ID, public_key: b64u(coseOf(p)), rp_id: RP, origin: ORIGIN }).ok },
  { name: "approval, @simplewebauthn/server (src/passkey/webauthn.ts)", signed: SIGNED,
    accepts: async (p, s) => (await verifyApprovalSignature(response(s), HASH, { credential_id: ID, public_key: b64u(coseOf(p)), counter: 0, transports: null, rp_id: RP, origin: ORIGIN, label: "vector", aaguid: null, registration_json: "{}", enrolled_at: "2026-12-10T00:00:00Z", status: "ACTIVE" }, 0)).ok },
  { name: "the Worker's sign-in, WebCrypto and the library (worker/src/webauthn.ts)", signed: SIGNED,
    accepts: async (p, s) => (await workerVerify(fields(s), xy(p), { challenge: challengeFor(HASH), origin: ORIGIN, rpId: RP, lastCounter: 0 })).ok },
  { name: "the approval notary (notary/src/webauthn.ts)", signed: SIGNED,
    accepts: (p, s) => notaryVerify(response(s), HASH, { credential_id: ID, alg: "ES256", spki: b64u(spkiOf(p)), rp_id: RP, origin: ORIGIN, person: "cfo" }).ok },
  { name: "the receipt check (src/try/receipt.ts)", signed: SIGNED, accepts: (p, s) => line(verifyReceipt(receipt(p, s))) },
  { name: "the second proof verifier, @noble/curves (src/proof/verifyIndependent.ts)", signed: PROOF_SIGNED,
    accepts: (p, s) => line(verifyProofBundleIndependent(proof(p, s))) },
];
