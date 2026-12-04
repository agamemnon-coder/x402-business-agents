// Packed attestation of a hardware security key's post-quantum credential (docs/security/post-quantum.md, "Hardware
// security keys"), checked against the FIDO Metadata Service (./mds.ts). WebAuthn Level 3, section 8.2 "Packed
// Attestation Statement Format" (https://www.w3.org/TR/webauthn-3/#sctn-packed-attestation), with x5c:
//
//   - attStmt is {alg, sig, x5c}; sig is the attestation key's signature over authenticatorData || SHA-256(clientDataJSON),
//     with alg the attestation key's algorithm (the credential's own key is ML-DSA, COSE AKP, RFC 9964: a different key);
//   - the attestation certificate (x5c[0]) is version 3, its subject's OU is "Authenticator Attestation", its basic
//     constraints say it is not a CA, and when it carries id-fido-gen-ce-aaguid (1.3.6.1.4.1.45724.1.1.4) that AAGUID is
//     the one in the authenticator data;
//   - the chain x5c leads to one of the attestationRootCertificates the MDS entry for that AAGUID lists, each
//     certificate valid now; an AAGUID with no MDS entry, a chain to any other root, and an entry whose status reports
//     a revocation or a compromise (./mds.ts UNTRUSTED_STATUSES) are refused.
//
// Not taken: self attestation (no x5c: nothing ties the key to a model), ECDAA, and an attestation key or a CA that
// signs with ML-DSA (Node's X.509 cannot check one yet; refused with that reason, never read as verified).

import { createHash, verify as cryptoVerify, type X509Certificate } from "node:crypto";
import { certificate, certSha256, chainRefusal, mdsEntry, statusRefusal, type MdsBlob } from "./mds.js";

/** id-fido-gen-ce-aaguid, DER-encoded OID (1.3.6.1.4.1.45724.1.1.4). */
const AAGUID_OID = Buffer.from("060b2b0601040182e51c010104", "hex");

export interface AttestationInput {
  fmt: unknown;
  attStmt: Map<string, unknown> | undefined;
  authData: Uint8Array;
  clientDataJSON: Uint8Array;
  /** The AAGUID in the authenticator data, as a UUID string. */
  aaguid: string;
}

export interface VerifiedAttestation { aaguid: string; description: string | null; rootSha256: string; chainSha256: string[]; mdsNo: number; statuses: string[] }

/** The AAGUID an attestation certificate states (id-fido-gen-ce-aaguid), or null when it states none. */
export function certAaguid(c: X509Certificate): string | null {
  const der = c.raw;
  const at = der.indexOf(AAGUID_OID);
  if (at < 0) return null;
  let i = at + AAGUID_OID.length;
  if (der[i] === 0x01 && der[i + 1] === 0x01) i += 3; // critical BOOLEAN
  // extnValue OCTET STRING (18 bytes) wrapping an OCTET STRING of 16 bytes.
  if (der[i] !== 0x04 || der[i + 1] !== 0x12 || der[i + 2] !== 0x04 || der[i + 3] !== 0x10) return "malformed";
  const h = der.subarray(i + 4, i + 20).toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** COSE algorithm of an attestation signature -> how Node verifies it (classical only). */
function verifyWith(alg: number): ((data: Buffer, key: X509Certificate["publicKey"], sig: Buffer) => boolean) | string {
  switch (alg) {
    case -7: return (d, k, s) => cryptoVerify("sha256", d, k, s);
    case -35: return (d, k, s) => cryptoVerify("sha384", d, k, s);
    case -36: return (d, k, s) => cryptoVerify("sha512", d, k, s);
    case -8: return (d, k, s) => cryptoVerify(null, d, k, s);
    case -257: return (d, k, s) => cryptoVerify("sha256", d, k, s);
    case -37: return (d, k, s) => cryptoVerify("sha256", d, { key: k, padding: 6, saltLength: 32 }, s);
    case -48: case -49: case -50: return "an attestation key that signs with ML-DSA cannot be checked here yet (Node's X.509 has no ML-DSA): refused";
    default: return `attestation algorithm ${alg} is not one this verifier takes`;
  }
}

/** Why a security key's attestation does not stand, or what it proves. `now` and the MDS BLOB (verified) decide. */
export function verifyPackedAttestation(x: AttestationInput, mds: MdsBlob, now: Date): { ok: true; att: VerifiedAttestation } | { ok: false; reason: string } {
  const no = (reason: string) => ({ ok: false as const, reason });
  if (x.fmt === "none") return no("the security key gave no attestation (\"none\"), and this company requires one: refused");
  if (x.fmt !== "packed") return no(`attestation format ${JSON.stringify(String(x.fmt)).slice(0, 40)} is not taken (packed only)`);
  const st = x.attStmt;
  const alg = st?.get("alg"), sig = st?.get("sig"), x5c = st?.get("x5c");
  if (typeof alg !== "number" || !(sig instanceof Uint8Array)) return no("the packed attestation statement is malformed");
  if (!Array.isArray(x5c) || !x5c.length) return no("self attestation (no certificate chain): nothing ties this key to a model in the FIDO Metadata Service: refused");
  if (st?.has("ecdaaKeyId")) return no("ECDAA attestation is not taken");
  let chain: X509Certificate[];
  try { chain = x5c.map((b) => { if (!(b instanceof Uint8Array)) throw new Error("x5c"); return certificate(Buffer.from(b).toString("base64")); }); } catch { return no("the attestation chain holds a certificate that cannot be read"); }
  const leaf = chain[0]!;
  const v = verifyWith(alg);
  if (typeof v === "string") return no(v);
  const signed = Buffer.concat([Buffer.from(x.authData), createHash("sha256").update(x.clientDataJSON).digest()]);
  let ok: boolean;
  try { ok = v(signed, leaf.publicKey, Buffer.from(sig)); } catch { ok = false; }
  if (!ok) return no("the attestation signature does not verify with the attestation certificate");
  // WebAuthn 8.2.1: the attestation certificate's requirements.
  if (!/(^|\n)OU=Authenticator Attestation(\n|$)/.test(leaf.subject)) return no("the attestation certificate's subject OU is not \"Authenticator Attestation\"");
  if (leaf.ca) return no("the attestation certificate is a CA certificate");
  const certId = certAaguid(leaf);
  if (certId === "malformed") return no("the attestation certificate's AAGUID extension is malformed");
  if (certId !== null && certId !== x.aaguid) return no(`the attestation certificate is for AAGUID ${certId}, the authenticator says ${x.aaguid}`);
  if (/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(x.aaguid)) return no("the authenticator has no AAGUID: it cannot be found in the FIDO Metadata Service");
  const entry = mdsEntry(mds, x.aaguid);
  if (!entry) return no(`AAGUID ${x.aaguid} is not in the FIDO Metadata Service (BLOB no ${mds.no}): refused`);
  let roots: X509Certificate[];
  try { roots = (entry.metadataStatement?.attestationRootCertificates ?? []).map(certificate); } catch { return no("the MDS entry's attestation roots cannot be read"); }
  const c = chainRefusal(chain, roots, now);
  if (!c.ok) return no(`the attestation chain is not one the FIDO Metadata Service lists for this model (${c.reason}): refused`);
  const status = statusRefusal(entry, chain);
  if (status) return no(status);
  return {
    ok: true,
    att: {
      aaguid: x.aaguid, description: entry.metadataStatement?.description ?? null, rootSha256: certSha256(c.root), chainSha256: chain.map(certSha256), mdsNo: mds.no,
      statuses: entry.statusReports.map((r) => r.status),
    },
  };
}
