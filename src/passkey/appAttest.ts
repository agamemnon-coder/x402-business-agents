// Apple App Attest, the server's half (docs/security/app-enclave.md): what proves an app-enclave leg's ML-DSA key was
// made by Purser's genuine iOS app on a genuine Apple device. Written from Apple's documentation, read on 4 Dec 2026:
//   "Validating apps that connect to your server"
//     https://developer.apple.com/documentation/devicecheck/validating-apps-that-connect-to-your-server
//   "Attestation Object Validation Guide" (a real attestation object and every intermediate value)
//     https://developer.apple.com/documentation/devicecheck/attestation-object-validation-guide
//
// The attestation (DCAppAttestService.attestKey, once, at binding), each step in Apple's order:
//   1. x5c = [credCert, caCert] chains to Apple's App Attest root (src/passkey/appAttestRoot.ts), each valid now;
//   2-4. nonce = SHA-256(authData ‖ clientDataHash) equals the single OCTET STRING in credCert's extension
//      1.2.840.113635.100.8.2;
//   5. SHA-256 of credCert's public key (X9.62 uncompressed point) is the key id the app sent;
//   6. the authenticator data's RP ID is SHA-256 of an allowed App ID (Team ID "." bundle id);
//   7. its counter is 0;
//   8. its aaguid is "appattest" + seven 0x00 (production) or "appattestdevelop" (development): the one required;
//   9. its credentialId is the key id;
//   10-11. its extensions' apple_validation_category_01 and apple_bundle_version_01, read when present (the category
//      checked against the policy's list when it has one).
// Plus: the COSE key in the authenticator data is credCert's key (P-256), and nothing follows the extensions.
//
// An assertion (DCAppAttestService.generateAssertion, at each approval):
//   nonce = SHA-256(authenticatorData ‖ SHA-256(clientData)); the stored P-256 key's ECDSA-SHA-256 signature over
//   nonce; the RP ID is the App ID's; the counter is greater than the last one accepted.
//
// What this proves, and what not: Apple's servers vouch (ECDSA P-384 chain, P-256 leaf: classical cryptography) that
// the key in the Secure Enclave was made for this App ID by an app Apple signed, on a device Apple recognises. It does
// NOT prove anything about the ML-DSA key other than that this genuine app put its hash in the attested client data
// (src/passkey/appEnclave.ts). Every value here is data parsed strictly; nothing in it is ever an instruction.

import { createHash, createPublicKey, timingSafeEqual, verify as nodeVerify, X509Certificate, type KeyObject } from "node:crypto";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { children, DerError, parseDer, certParts } from "../attest/der.js";
import { APP_ATTEST_PRODUCTION_ROOTS } from "./appAttestRoot.js";

/** credCert's extension carrying the nonce. */
export const APP_ATTEST_NONCE_OID = "1.2.840.113635.100.8.2";
/** The aaguid field: production, or development (Apple's validation steps, step 8). */
export const APP_ATTEST_AAGUID = { production: Buffer.from("appattest\0\0\0\0\0\0\0", "latin1"), development: Buffer.from("appattestdevelop", "latin1") } as const;
export type AppAttestEnvironment = keyof typeof APP_ATTEST_AAGUID;

/** P-256 for the attested key; P-384 for Apple's root and CA (both as node:crypto names them). */
const LEAF_CURVE = { namedCurve: "prime256v1" } as const;
const CA_CURVE = "secp384r1";

export interface AppAttestPolicy {
  /** The App IDs accepted: Team ID "." bundle id (on macOS the signing identifier), as Apple hashes into the RP ID. */
  appIds: readonly string[];
  /** The environment required: an attestation from the other one is refused. */
  environment: AppAttestEnvironment;
  /** Trust anchors (PEM). Production: Apple's root only (the default). Tests pass their own; production never does. */
  roots?: readonly string[];
  /**
   * apple_validation_category_01 values accepted when an attestation carries the extension (2 TestFlight, 4 App Store,
   * 3 development signing...; Apple's table). Null or absent: read and recorded, not enforced (see the doc's limits).
   */
  validationCategories?: readonly number[] | null;
}

export type AppAttestErrorCode = "malformed" | "bad_chain" | "not_valid_now" | "nonce_mismatch" | "key_mismatch" | "wrong_app" | "wrong_environment" | "counter" | "bad_signature" | "validation_category";

/** A refusal: the attestation or assertion proves nothing. */
export class AppAttestError extends Error {
  constructor(readonly code: AppAttestErrorCode, message: string) { super(message); this.name = "AppAttestError"; }
}

export interface AttestedAppKey {
  /** The key id, base64 (as DCAppAttestService gives it). */
  keyId: string;
  /** The attested P-256 key's SubjectPublicKeyInfo, base64url DER. */
  publicKeySpki: string;
  appId: string;
  environment: AppAttestEnvironment;
  /** Apple's receipt (for the fraud metric; not checked here), base64url. */
  receipt: string;
  validationCategory: number | null;
  bundleVersion: string | null;
}

const sha256 = (...parts: Uint8Array[]): Buffer => { const h = createHash("sha256"); for (const p of parts) h.update(p); return h.digest(); };
const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && timingSafeEqual(a, b);
const no = (code: AppAttestErrorCode, message: string): never => { throw new AppAttestError(code, message); };

/** One CBOR item that fills `bytes` exactly (its canonical re-encoding is the bytes given), or a refusal. */
function cborWhole<T>(bytes: Uint8Array, what: string): T {
  let v: T;
  try { v = isoCBOR.decodeFirst<T>(Uint8Array.from(bytes)); } catch { return no("malformed", `the ${what} is not CBOR`); }
  if (!same(Buffer.from(isoCBOR.encode(v as never)), Buffer.from(bytes))) no("malformed", `the ${what} has bytes it does not account for (or is not canonical CBOR)`);
  return v;
}

/** The first CBOR item of `bytes` and its length (by canonical re-encoding: the encoder Apple's and ours share). */
function cborFirst<T>(bytes: Uint8Array, what: string): { value: T; length: number } {
  let v: T;
  try { v = isoCBOR.decodeFirst<T>(Uint8Array.from(bytes)); } catch { return no("malformed", `the ${what} is not CBOR`); }
  const enc = Buffer.from(isoCBOR.encode(v as never));
  if (enc.length > bytes.length || !same(enc, Buffer.from(bytes.subarray(0, enc.length)))) no("malformed", `the ${what} is not canonical CBOR`);
  return { value: v, length: enc.length };
}

function certOf(what: string, der: unknown): X509Certificate {
  if (!(der instanceof Uint8Array)) return no("malformed", `the ${what} is not a certificate's bytes`);
  try { return new X509Certificate(Buffer.from(der)); } catch { return no("malformed", `the ${what} is not an X.509 certificate`); }
}

function validNow(what: string, x: X509Certificate, now: Date): void {
  const t = now.getTime();
  if (!(Date.parse(x.validFrom) <= t && t <= Date.parse(x.validTo))) no("not_valid_now", `the ${what} is not valid on ${now.toISOString()} (${x.validFrom} to ${x.validTo})`);
}

/** The uncompressed X9.62 point of a P-256 key, or a refusal. */
function p256Point(k: KeyObject, what: string): Buffer {
  if (k.asymmetricKeyType !== "ec" || k.asymmetricKeyDetails?.namedCurve !== LEAF_CURVE.namedCurve) no("bad_chain", `the ${what} is not a P-256 key`);
  const jwk = k.export({ format: "jwk" });
  return Buffer.concat([Buffer.from([4]), Buffer.from(String(jwk.x), "base64url"), Buffer.from(String(jwk.y), "base64url")]);
}

/** credCert chains to one of `roots`: leaf ← CA ← root, each signature and issuer checked, each valid at `now`. */
function checkChain(leaf: X509Certificate, ca: X509Certificate, roots: readonly string[], now: Date): void {
  if (!ca.ca) no("bad_chain", "the App Attest intermediate is not a CA certificate");
  if (leaf.ca) no("bad_chain", "the App Attest credential certificate is a CA certificate");
  if (!leaf.checkIssued(ca) || !leaf.verify(ca.publicKey)) no("bad_chain", "the credential certificate is not signed by the App Attest intermediate given");
  const anchor = roots.map((pem) => new X509Certificate(pem)).find((r) => ca.checkIssued(r) && ca.verify(r.publicKey));
  if (!anchor) no("bad_chain", "the App Attest intermediate does not chain to a trusted App Attest root");
  const root = anchor!;
  if (root.publicKey.asymmetricKeyDetails?.namedCurve !== CA_CURVE) no("bad_chain", "the App Attest root is not a P-384 key");
  validNow("App Attest root", root, now);
  validNow("App Attest intermediate", ca, now);
  validNow("App Attest credential certificate", leaf, now);
}

/** credCert's nonce: the extension 1.2.840.113635.100.8.2, a SEQUENCE holding one [1] holding one OCTET STRING. */
function nonceOf(leafDer: Uint8Array): Buffer {
  try {
    const v = certParts(leafDer).extensions.get(APP_ATTEST_NONCE_OID);
    if (!v) return no("nonce_mismatch", `the credential certificate has no nonce extension (${APP_ATTEST_NONCE_OID})`);
    const seq = parseDer(v);
    const [tagged, ...more] = seq.tag === 0x30 ? children(seq) : [];
    if (!tagged || more.length || tagged.tag !== 0xa1) throw new DerError("not SEQUENCE { [1] OCTET STRING }");
    const [octets, ...rest] = children(tagged);
    if (!octets || rest.length || octets.tag !== 0x04) throw new DerError("not SEQUENCE { [1] OCTET STRING }");
    return Buffer.from(octets.value);
  } catch (e) {
    if (e instanceof AppAttestError) throw e;
    return no("malformed", `the credential certificate's nonce does not parse (${e instanceof Error ? e.message : "DER"})`);
  }
}

/** The App ID whose SHA-256 is `rpIdHash`, or a refusal (the attestation or assertion is for another app). */
function appIdOf(rpIdHash: Uint8Array, appIds: readonly string[]): string {
  const id = appIds.find((a) => same(sha256(Buffer.from(a, "utf8")), rpIdHash));
  return id ?? no("wrong_app", `the App Attest key is for another app (its RP ID is not SHA-256 of ${appIds.join(" or ") || "an allowed App ID"})`);
}

/** apple_validation_category_01 (4 bytes, read little-endian) and apple_bundle_version_01 from an extensions map. */
function appleExtensions(ext: unknown): { validationCategory: number | null; bundleVersion: string | null; categoryBytes: string | null } {
  if (ext === undefined) return { validationCategory: null, bundleVersion: null, categoryBytes: null };
  if (!(ext instanceof Map)) return no("malformed", "the authenticator data's extensions are not a CBOR map");
  const cat = ext.get("apple_validation_category_01");
  const ver = ext.get("apple_bundle_version_01");
  if (cat !== undefined && !(cat instanceof Uint8Array && cat.length === 4)) no("malformed", "apple_validation_category_01 is not 4 bytes");
  if (ver !== undefined && typeof ver !== "string") no("malformed", "apple_bundle_version_01 is not a string");
  return {
    validationCategory: cat ? Buffer.from(cat as Uint8Array).readUInt32LE(0) : null,
    bundleVersion: (ver as string | undefined) ?? null,
    categoryBytes: cat ? Buffer.from(cat as Uint8Array).toString("hex") : null,
  };
}

function checkCategory(e: ReturnType<typeof appleExtensions>, policy: Pick<AppAttestPolicy, "validationCategories">): void {
  const allowed = policy.validationCategories;
  if (!allowed || e.validationCategory === null) return;
  // Apple documents a UInt32 without its byte order; read little-endian, and both readings are named when refused.
  if (!allowed.includes(e.validationCategory)) no("validation_category", `the app's validation category is ${e.validationCategory} (bytes ${e.categoryBytes}), not one of ${allowed.join(", ")}`);
}

/**
 * Verifies an App Attest attestation object (Apple's steps 1 to 11, above) for `keyId` (base64, as the app received
 * it from generateKey) and the `clientDataHash` the app passed to attestKey. Throws AppAttestError naming the first
 * check that failed; returns the attested key to store.
 */
export function verifyAppAttestation(attestationObject: Uint8Array, a: { keyId: string; clientDataHash: Uint8Array }, policy: AppAttestPolicy, now: Date): AttestedAppKey {
  const att = cborWhole<Map<string, unknown>>(attestationObject, "attestation object");
  if (!(att instanceof Map) || att.size !== 3 || att.get("fmt") !== "apple-appattest") no("malformed", `not an App Attest attestation (fmt ${String(att instanceof Map ? att.get("fmt") : "?")})`);
  const stmt = att.get("attStmt");
  const authData = att.get("authData");
  if (!(stmt instanceof Map) || !(authData instanceof Uint8Array)) return no("malformed", "the attestation has no attStmt or authData");
  const x5c = stmt.get("x5c");
  const receipt = stmt.get("receipt");
  if (!Array.isArray(x5c) || x5c.length !== 2 || !(receipt instanceof Uint8Array)) no("malformed", "attStmt is not { x5c: [credCert, caCert], receipt }");
  const keyId = Buffer.from(a.keyId, "base64");
  if (keyId.length !== 32 || keyId.toString("base64") !== a.keyId) no("malformed", "the key id is not 32 bytes of base64");
  if (!(a.clientDataHash instanceof Uint8Array) || a.clientDataHash.length < 16) no("malformed", "the client data hash is under 16 bytes");

  // 1. The chain to Apple's root (or, in tests only, the roots given).
  const leaf = certOf("credential certificate", (x5c as unknown[])[0]);
  const ca = certOf("App Attest intermediate", (x5c as unknown[])[1]);
  checkChain(leaf, ca, policy.roots ?? APP_ATTEST_PRODUCTION_ROOTS, now);
  // 2-4. The nonce.
  if (!same(nonceOf(new Uint8Array(leaf.raw)), sha256(authData, a.clientDataHash))) no("nonce_mismatch", "the credential certificate's nonce is not SHA-256(authData ‖ clientDataHash): the attestation is for other client data");
  // 5. The key id is the hash of credCert's key.
  const point = p256Point(leaf.publicKey, "credential certificate's key");
  if (!same(sha256(point), keyId)) no("key_mismatch", "the key id is not the SHA-256 of the attested key");
  // 6-9. The authenticator data.
  const ad = Buffer.from(authData);
  if (ad.length < 37 + 16 + 2) no("malformed", "the authenticator data is too short");
  const appId = appIdOf(ad.subarray(0, 32), policy.appIds);
  if (ad.readUInt32BE(33) !== 0) no("counter", `the attestation's counter is ${ad.readUInt32BE(33)}, not 0`);
  const aaguid = ad.subarray(37, 53);
  const env = (Object.keys(APP_ATTEST_AAGUID) as AppAttestEnvironment[]).find((k) => same(APP_ATTEST_AAGUID[k], aaguid));
  if (!env) no("malformed", "the aaguid is neither App Attest's production nor its development one");
  if (env !== policy.environment) no("wrong_environment", `the key was attested in the ${env} environment; ${policy.environment} is required`);
  const credLen = ad.readUInt16BE(53);
  const credId = ad.subarray(55, 55 + credLen);
  if (credLen !== 32 || !same(credId, keyId)) no("key_mismatch", "the authenticator data's credentialId is not the key id");
  const cose = cborFirst<Map<number, unknown>>(ad.subarray(55 + credLen), "attested COSE key");
  const c = cose.value;
  if (!(c instanceof Map) || c.get(1) !== 2 || c.get(3) !== -7 || c.get(-1) !== 1) no("key_mismatch", "the authenticator data's key is not an ES256 P-256 COSE key");
  if (!same(Buffer.concat([Buffer.from([4]), Buffer.from(c.get(-2) as Uint8Array), Buffer.from(c.get(-3) as Uint8Array)]), point)) no("key_mismatch", "the authenticator data's key is not the credential certificate's");
  // 10-11. The extensions, when present: Apple's sample carries them without the ED flag, so they are read by position.
  const rest = ad.subarray(55 + credLen + cose.length);
  const e = appleExtensions(rest.length ? cborWhole<unknown>(rest, "authenticator data's extensions") : undefined);
  checkCategory(e, policy);
  return {
    keyId: a.keyId, publicKeySpki: leaf.publicKey.export({ type: "spki", format: "der" }).toString("base64url"), appId, environment: env!,
    receipt: Buffer.from(receipt as Uint8Array).toString("base64url"), validationCategory: e.validationCategory, bundleVersion: e.bundleVersion,
  };
}

/**
 * Verifies an App Attest assertion over `clientData` with the stored key: the signature over SHA-256(authenticatorData
 * ‖ SHA-256(clientData)), the App ID, and (unless `previousCounter` is null: the same assertion checked again before
 * paying) a counter greater than the last accepted. Throws AppAttestError; returns the counter.
 */
export function verifyAppAssertion(assertion: Uint8Array, a: { clientData: Uint8Array; publicKeySpki: string; appId: string; previousCounter: number | null }, policy: Pick<AppAttestPolicy, "validationCategories"> = {}): { counter: number; validationCategory: number | null } {
  const m = cborWhole<Map<string, unknown>>(assertion, "App Attest assertion");
  if (!(m instanceof Map) || m.size !== 2) no("malformed", "the App Attest assertion is not { signature, authenticatorData }");
  const sig = m.get("signature");
  const authData = m.get("authenticatorData");
  if (!(sig instanceof Uint8Array) || !(authData instanceof Uint8Array) || authData.length < 37) return no("malformed", "the App Attest assertion is not { signature, authenticatorData }");
  let key: KeyObject;
  try { key = createPublicKey({ key: Buffer.from(a.publicKeySpki, "base64url"), format: "der", type: "spki" }); } catch { return no("malformed", "the stored App Attest key cannot be read"); }
  p256Point(key, "stored App Attest key");
  const nonce = sha256(authData, sha256(a.clientData));
  let ok: boolean;
  try { ok = nodeVerify("sha256", nonce, key, Buffer.from(sig)); } catch { ok = false; }
  if (!ok) no("bad_signature", "the App Attest assertion's signature does not verify over this client data");
  const ad = Buffer.from(authData);
  if (!same(ad.subarray(0, 32), sha256(Buffer.from(a.appId, "utf8")))) no("wrong_app", `the App Attest assertion is for another app than ${a.appId}`);
  const counter = ad.readUInt32BE(33);
  if (a.previousCounter !== null && counter <= a.previousCounter) no("counter", `the App Attest counter went from ${a.previousCounter} to ${counter}: it must increase (a replayed or cloned assertion)`);
  const e = appleExtensions(ad.length > 37 ? cborWhole<unknown>(ad.subarray(37), "assertion's extensions") : undefined);
  checkCategory(e, policy);
  return { counter, validationCategory: e.validationCategory };
}
