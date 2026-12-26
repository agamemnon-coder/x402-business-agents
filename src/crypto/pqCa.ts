// Purser's private certificate authority for the channels where Purser runs both ends (docs/security/post-quantum.md,
// "Our own channels"): the notary link (N2 dials out to N1's hub), the runner on a company's own machine, and the
// appliance. It issues ML-DSA-65 X.509 certificates (FIPS 204; RFC 9881 for the identifiers and key formats), so the
// TLS handshake itself is authenticated post-quantum where both ends run OpenSSL 3.5 or later (Node 22.20+ and 24.x
// bundle it): the server's CertificateVerify, and the client's in mutual TLS, are ML-DSA-65 signatures.
//
// Why ML-DSA-65 alone in the certificate, not a composite: the composite ML-DSA signatures draft
// (draft-ietf-lamps-pq-composite-sigs) is not in OpenSSL 3.5 or 3.6, so no TLS stack Purser runs could use one. The
// hybrid half lives one layer up instead: src/crypto/pqChannelAuth.ts makes each end sign the TLS exporter with Ed25519
// AND ML-DSA-65 under keys the other end pinned, so impersonating an end needs BOTH a forged certificate AND a forgery of
// both signatures.
//
// Not for public hosts: browsers trust no post-quantum WebPKI chain (docs/security/pq-certificates.md), and Cloudflare
// terminates TLS for Purser Cloud with its own classical certificate. A Worker can neither present nor check one of these.
//
// DER by hand (RFC 5280), as notary/src/selfCert.ts does: no dependency, no openssl command. The signatures are pure
// ML-DSA with the empty context, as RFC 9881 requires for X.509, made with @noble/post-quantum.

import { createHash, randomBytes, X509Certificate } from "node:crypto";
import { createSecureContext, type ConnectionOptions, type TlsOptions } from "node:tls";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

/** id-ml-dsa-65 (NIST CSOR, RFC 9881): 2.16.840.1.101.3.4.3.18. */
export const ML_DSA_65_OID = "2.16.840.1.101.3.4.3.18";
/** The TLS 1.3 SignatureScheme OpenSSL 3.5 names `mldsa65` (0x0905, draft-ietf-tls-mldsa). */
export const PQ_TLS_SIGALG = "mldsa65";
/** The only key exchange group both ends offer on our own channels. */
export const PQ_TLS_GROUP = "X25519MLKEM768";
const ML_PUB = 1952;

// --- DER --------------------------------------------------------------------------------------------------------------

const tlv = (tag: number, body: Uint8Array): Buffer => {
  const n = body.length;
  if (n > 0xffffff) throw new Error("too long for this encoder");
  const len = n < 0x80 ? [n] : n < 0x100 ? [0x81, n] : n < 0x10000 ? [0x82, n >> 8, n & 0xff] : [0x83, n >> 16, (n >> 8) & 0xff, n & 0xff];
  return Buffer.concat([Buffer.from([tag, ...len]), body]);
};
const seq = (...p: Uint8Array[]) => tlv(0x30, Buffer.concat(p));
const oid = (dotted: string): Buffer => {
  const [a, b, ...rest] = dotted.split(".").map(Number);
  const out = [a! * 40 + b!];
  for (const v of rest) {
    const bytes = [v & 0x7f];
    for (let x = v >>> 7; x > 0; x >>>= 7) bytes.unshift((x & 0x7f) | 0x80);
    out.push(...bytes);
  }
  return tlv(0x06, Buffer.from(out));
};
const ML_DSA_65_ALG = seq(oid(ML_DSA_65_OID)); // parameters absent (RFC 9881 section 2)
const utf8 = (s: string) => tlv(0x0c, Buffer.from(s, "utf8"));
const time = (d: Date) => {
  const iso = d.toISOString();
  // UTCTime through 2049, GeneralizedTime after (RFC 5280 4.1.2.5)
  return d.getUTCFullYear() < 2050 ? tlv(0x17, Buffer.from(`${iso.slice(2, 19).replace(/[-T:]/g, "")}Z`, "ascii")) : tlv(0x18, Buffer.from(`${iso.slice(0, 19).replace(/[-T:]/g, "")}Z`, "ascii"));
};
const name = (cn: string) => seq(tlv(0x31, seq(oid("2.5.4.10"), utf8("Purser"))), tlv(0x31, seq(oid("2.5.4.3"), utf8(cn))));
const ext = (id: string, critical: boolean, value: Buffer) => seq(oid(id), ...(critical ? [Buffer.from([0x01, 0x01, 0xff])] : []), tlv(0x04, value));
const keyId = (pub: Uint8Array) => createHash("sha256").update(pub).digest().subarray(0, 20); // RFC 7093 method 1
const ipBytes = (ip: string): Buffer => {
  const v4 = ip.split(".");
  if (v4.length === 4 && v4.every((p) => /^\d{1,3}$/.test(p) && Number(p) < 256)) return Buffer.from(v4.map(Number));
  throw new Error(`only IPv4 literals are supported in a certificate here: ${ip}`);
};

// --- keys -------------------------------------------------------------------------------------------------------------

export interface MlDsaKey { seed: Uint8Array; publicKey: Uint8Array; secretKey: Uint8Array }

/** An ML-DSA-65 key from its 32-byte seed (FIPS 204 ML-DSA.KeyGen_internal). */
export function mlDsa65FromSeed(seed: Uint8Array): MlDsaKey {
  if (seed.length !== 32) throw new Error("an ML-DSA seed is 32 bytes");
  const k = ml_dsa65.keygen(seed);
  return { seed: Uint8Array.from(seed), publicKey: k.publicKey, secretKey: k.secretKey };
}

/** The private key as PKCS#8 PEM, seed-only form (RFC 9881: `seed [0] IMPLICIT OCTET STRING (SIZE (32))`), which OpenSSL 3.5 reads. */
export function privateKeyPem(seed: Uint8Array): string {
  if (seed.length !== 32) throw new Error("an ML-DSA seed is 32 bytes");
  const der = seq(Buffer.from([0x02, 0x01, 0x00]), ML_DSA_65_ALG, tlv(0x04, tlv(0x80, seed)));
  return pem("PRIVATE KEY", der);
}

/** SubjectPublicKeyInfo DER for an ML-DSA-65 public key. */
export const spkiDer = (pub: Uint8Array): Buffer => {
  if (pub.length !== ML_PUB) throw new Error("an ML-DSA-65 public key is 1952 bytes");
  return seq(ML_DSA_65_ALG, tlv(0x03, Buffer.concat([Buffer.from([0]), pub])));
};

const pem = (label: string, der: Uint8Array) => `-----BEGIN ${label}-----\n${Buffer.from(der).toString("base64").replace(/(.{64})/g, "$1\n").replace(/\n$/, "")}\n-----END ${label}-----\n`;
export const certPemFromDer = (der: Uint8Array): string => pem("CERTIFICATE", der);
export const certDerFromPem = (text: string): Buffer => {
  const m = /-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/.exec(text);
  if (!m) throw new Error("not a PEM certificate");
  return Buffer.from(m[1]!.replace(/\s+/g, ""), "base64");
};

// --- certificates -----------------------------------------------------------------------------------------------------

/** The roles of Purser's own channels: what a certificate's subject names and its usage allows. */
export type EndpointUse = "server" | "client" | "both";

export interface IssueOptions {
  /** The subject's common name, e.g. "n1-hub", "n2-notary", "runner:acme", "appliance:serial". */
  commonName: string;
  publicKey: Uint8Array;
  issuer: { commonName: string; key: MlDsaKey };
  ca: boolean;
  /** How many CAs may stand below a CA (basicConstraints pathLen): 0 unless said; a root's is 1, for a cross-certificate. */
  pathLen?: 0 | 1;
  use?: EndpointUse;
  dns?: string[];
  ip?: string[];
  now?: Date;
  days: number;
}

/** One ML-DSA-65 certificate, signed by the issuer's ML-DSA-65 key. Returns the DER. */
export function issueCertificate(o: IssueOptions): Buffer {
  const now = o.now ?? new Date();
  const serial = randomBytes(16);
  serial[0] = (serial[0]! & 0x7f) | 0x01;
  const exts: Buffer[] = [
    ext("2.5.29.19", true, o.ca ? seq(Buffer.from([0x01, 0x01, 0xff]), Buffer.from([0x02, 0x01, o.pathLen ?? 0])) : seq()), // basicConstraints
    // keyUsage: keyCertSign + cRLSign for the CA, digitalSignature for an endpoint (bit 0 / bits 5 and 6)
    ext("2.5.29.15", true, o.ca ? Buffer.from([0x03, 0x02, 0x01, 0x06]) : Buffer.from([0x03, 0x02, 0x07, 0x80])),
    ext("2.5.29.14", false, tlv(0x04, keyId(o.publicKey))),
    ext("2.5.29.35", false, seq(tlv(0x80, keyId(o.issuer.key.publicKey)))),
  ];
  if (!o.ca) {
    const use = o.use ?? "both";
    const ekus = [...(use !== "client" ? ["1.3.6.1.5.5.7.3.1"] : []), ...(use !== "server" ? ["1.3.6.1.5.5.7.3.2"] : [])];
    exts.push(ext("2.5.29.37", false, seq(...ekus.map(oid))));
    const sans = [...(o.dns ?? []).map((d) => tlv(0x82, Buffer.from(d, "ascii"))), ...(o.ip ?? []).map((i) => tlv(0x87, ipBytes(i)))];
    if (sans.length) exts.push(ext("2.5.29.17", false, seq(...sans)));
  }
  const tbs = seq(
    tlv(0xa0, Buffer.from([0x02, 0x01, 0x02])), // v3
    tlv(0x02, serial),
    ML_DSA_65_ALG,
    name(o.issuer.commonName),
    seq(time(new Date(now.getTime() - 3_600_000)), time(new Date(now.getTime() + o.days * 86_400_000))),
    name(o.commonName),
    spkiDer(o.publicKey),
    tlv(0xa3, seq(...exts)),
  );
  const sig = ml_dsa65.sign(tbs, o.issuer.key.secretKey); // pure ML-DSA, empty context (RFC 9881 section 3)
  return seq(tbs, ML_DSA_65_ALG, tlv(0x03, Buffer.concat([Buffer.from([0]), sig])));
}

export interface PurserCa { commonName: string; key: MlDsaKey; certPem: string }
export interface EndpointCredential { commonName: string; certPem: string; keyPem: string; publicKey: Uint8Array }

/**
 * The private CA: an ML-DSA-65 root from a 32-byte seed. Ten years by default. Its path length is 1, not 0: with 0 a TLS
 * stack refuses the cross-certificate of a rollover (rolloverCa) that stands between this root and an endpoint.
 */
export function makeCa(seed: Uint8Array, o: { commonName?: string; now?: Date; days?: number } = {}): PurserCa {
  const key = mlDsa65FromSeed(seed);
  const commonName = o.commonName ?? "Purser private channel CA (ML-DSA-65)";
  const der = issueCertificate({ commonName, publicKey: key.publicKey, issuer: { commonName, key }, ca: true, pathLen: 1, days: o.days ?? 3650, ...(o.now ? { now: o.now } : {}) });
  return { commonName, key, certPem: certPemFromDer(der) };
}

/** An endpoint's certificate and key under the CA. The endpoint's seed is fresh unless given. A year by default. */
export function issueEndpoint(ca: PurserCa, o: { commonName: string; use?: EndpointUse; dns?: string[]; ip?: string[]; seed?: Uint8Array; now?: Date; days?: number }): EndpointCredential {
  const seed = o.seed ?? randomBytes(32);
  const key = mlDsa65FromSeed(seed);
  const der = issueCertificate({
    commonName: o.commonName, publicKey: key.publicKey, issuer: { commonName: ca.commonName, key: ca.key }, ca: false,
    days: o.days ?? 365, ...(o.use ? { use: o.use } : {}), ...(o.dns ? { dns: o.dns } : {}), ...(o.ip ? { ip: o.ip } : {}), ...(o.now ? { now: o.now } : {}),
  });
  return { commonName: o.commonName, certPem: certPemFromDer(der), keyPem: privateKeyPem(seed), publicKey: key.publicKey };
}

// --- reading a certificate back ---------------------------------------------------------------------------------------

/** Reads one DER element at `at`: its tag, where its body starts and ends. */
function read(der: Uint8Array, at: number): { tag: number; start: number; end: number } {
  const tag = der[at]!;
  let len = der[at + 1]!;
  let start = at + 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n < 1 || n > 3) throw new Error("unsupported DER length");
    len = 0;
    for (let i = 0; i < n; i++) len = (len << 8) | der[start + i]!;
    start += n;
  }
  if (start + len > der.length) throw new Error("truncated DER");
  return { tag, start, end: start + len };
}

/** The parts of a certificate an ML-DSA check needs: the signed bytes, the algorithm, the signature, the subject's key. */
export function certParts(der: Uint8Array): { tbs: Uint8Array; sigAlgOid: Buffer; signature: Uint8Array; subjectPublicKey: Uint8Array | null } {
  const outer = read(der, 0);
  const tbsEl = read(der, outer.start);
  const tbs = der.subarray(outer.start, tbsEl.end);
  const algEl = read(der, tbsEl.end);
  const sigAlgOid = Buffer.from(der.subarray(algEl.start, algEl.end));
  const sigEl = read(der, algEl.end);
  const signature = der.subarray(sigEl.start + 1, sigEl.end);
  // inside the TBS: [0] version, serial, alg, issuer, validity, subject, SPKI
  let p = tbsEl.start;
  for (let i = 0; i < 6; i++) p = read(der, p).end;
  const spki = read(der, p);
  const spkiAlg = read(der, spki.start);
  const bits = read(der, spkiAlg.end);
  const isMl = Buffer.from(der.subarray(spkiAlg.start, spkiAlg.end)).equals(ML_DSA_65_ALG.subarray(2));
  return { tbs, sigAlgOid, signature, subjectPublicKey: isMl ? der.subarray(bits.start + 1, bits.end) : null };
}

/** Whether `der` is an ML-DSA-65 certificate whose signature verifies under `issuerPublicKey`. Never throws. */
export function certSignedBy(der: Uint8Array, issuerPublicKey: Uint8Array): boolean {
  try {
    const c = certParts(der);
    if (!c.sigAlgOid.equals(ML_DSA_65_ALG.subarray(2))) return false;
    return ml_dsa65.verify(c.signature, c.tbs, issuerPublicKey);
  } catch {
    return false;
  }
}

/** The ML-DSA-65 public key a certificate carries, or null for any other key type. */
export function certMlDsaKey(der: Uint8Array): Uint8Array | null {
  try { return certParts(der).subjectPublicKey; } catch { return null; }
}

// --- life cycle: renewal, revocation, root rollover (P04-010, P04-012) ------------------------------------------------
//
// Renewal: an endpoint certificate is renewed with a fresh key once two thirds of its life has passed (renewalDue,
// renewEndpoint), so a host that checks daily always holds one with a third of its life left. Revocation: the CA signs
// an RFC 5280 CRL (version 2, ML-DSA-65, with its authority key id and a CRL number) that lists the serials it revoked
// and is valid for a week at most; crlRefusal refuses a certificate on the list, a list that is stale, or one not signed
// by the CA. OpenSSL takes the same DER in a TLS context's `crl` option. Rollover: a new root is introduced beside the
// old one with a cross-certificate each way (rolloverCa), so during the overlap a peer that trusts either root accepts
// endpoints of both; chainRefusal checks a leaf against the anchors a peer holds, directly or through one cross-cert.

const CN_OID = oid("2.5.4.3").subarray(2);
const els = (der: Uint8Array, start: number, end: number): { tag: number; start: number; end: number }[] => {
  const out: { tag: number; start: number; end: number }[] = [];
  for (let p = start; p < end;) { const e = read(der, p); out.push(e); p = e.end; }
  return out;
};
const parseTime = (der: Uint8Array, e: { tag: number; start: number; end: number }): Date => {
  const t = Buffer.from(der.subarray(e.start, e.end)).toString("ascii");
  const m = e.tag === 0x17 ? /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(t) : e.tag === 0x18 ? /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(t) : null;
  if (!m) throw new Error("not a certificate time");
  const y = e.tag === 0x17 ? (Number(m[1]) < 50 ? 2000 : 1900) + Number(m[1]) : Number(m[1]);
  return new Date(Date.UTC(y, Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])));
};
const commonNameOf = (der: Uint8Array, e: { start: number; end: number }): string => {
  for (const set of els(der, e.start, e.end)) for (const atv of els(der, set.start, set.end)) {
    const [o, v] = els(der, atv.start, atv.end);
    if (o && v && Buffer.from(der.subarray(o.start, o.end)).equals(CN_OID)) return Buffer.from(der.subarray(v.start, v.end)).toString("utf8");
  }
  return "";
};

export interface CertInfo {
  serial: string; issuer: string; subject: string; notBefore: Date; notAfter: Date;
  /** basicConstraints cA, and the keyUsage bits that matter here (RFC 5280 4.2.1.9, 4.2.1.3). */
  ca: boolean; keyCertSign: boolean; digitalSignature: boolean;
  /** The authority and subject key identifiers (hex), or null when absent. */
  aki: string | null; ski: string | null;
}

const OID_BC = oid("2.5.29.19").subarray(2), OID_KU = oid("2.5.29.15").subarray(2), OID_SKI = oid("2.5.29.14").subarray(2), OID_AKI = oid("2.5.29.35").subarray(2);

/** A certificate's serial (hex), names, validity, CA flag, key usage and key identifiers. Throws on what is not one. */
export function certInfo(der: Uint8Array): CertInfo {
  const outer = read(der, 0);
  const tbs = read(der, outer.start);
  const parts = els(der, tbs.start, tbs.end);
  const [, serial, , issuer, validity, subject] = parts;
  if (!serial || !issuer || !validity || !subject) throw new Error("not a certificate");
  const [nb, na] = els(der, validity.start, validity.end);
  let ca = false, keyCertSign = false, digitalSignature = false, aki: string | null = null, ski: string | null = null;
  const extsEl = parts.find((p) => p.tag === 0xa3);
  if (extsEl) {
    const list = read(der, extsEl.start);
    for (const e of els(der, list.start, list.end)) {
      const f = els(der, e.start, e.end);
      const id = Buffer.from(der.subarray(f[0]!.start, f[0]!.end));
      const octets = f[f.length - 1]!;
      const val = read(der, octets.start);
      if (id.equals(OID_BC)) { const b = els(der, val.start, val.end); ca = !!b[0] && b[0].tag === 0x01 && der[b[0].start] === 0xff; }
      else if (id.equals(OID_KU)) { const bits = der[val.start + 1] ?? 0; digitalSignature = (bits & 0x80) !== 0; keyCertSign = (bits & 0x04) !== 0; }
      else if (id.equals(OID_SKI)) ski = Buffer.from(der.subarray(val.start, val.end)).toString("hex");
      else if (id.equals(OID_AKI)) { const k = els(der, val.start, val.end).find((x) => x.tag === 0x80); aki = k ? Buffer.from(der.subarray(k.start, k.end)).toString("hex") : null; }
    }
  }
  return { serial: Buffer.from(der.subarray(serial.start, serial.end)).toString("hex"), issuer: commonNameOf(der, issuer), subject: commonNameOf(der, subject), notBefore: parseTime(der, nb!), notAfter: parseTime(der, na!), ca, keyCertSign, digitalSignature, aki, ski };
}

/** The share of its life after which a certificate is renewed. */
export const RENEW_AT = 2 / 3;
/** Whether a certificate is due for renewal at `now` (two thirds of its life gone, or expired). */
export function renewalDue(der: Uint8Array, now: Date, at: number = RENEW_AT): boolean {
  const i = certInfo(der);
  const life = i.notAfter.getTime() - i.notBefore.getTime();
  return now.getTime() >= i.notBefore.getTime() + life * at;
}

/** A renewed endpoint credential (a fresh key, the same name and use) when `currentPem` is due; null while it is not. */
export function renewEndpoint(ca: PurserCa, currentPem: string, o: { use?: EndpointUse; dns?: string[]; ip?: string[]; days?: number; now: Date }): EndpointCredential | null {
  const der = certDerFromPem(currentPem);
  if (!certSignedBy(der, ca.key.publicKey)) throw new Error("the current certificate is not this CA's: renew it under the CA that issued it");
  if (!renewalDue(der, o.now)) return null;
  return issueEndpoint(ca, { commonName: certInfo(der).subject, ...o });
}

/** An RFC 5280 CRL (v2) by the CA: these serials (hex) revoked, valid from now for `days` (a week at most). */
export function issueCrl(ca: PurserCa, revoked: readonly { serial: string; at: Date }[], o: { now: Date; days?: number; number: number }): Buffer {
  const days = o.days ?? 7;
  if (!(days > 0 && days <= 7)) throw new Error("a revocation list is valid for a week at most");
  if (!Number.isInteger(o.number) || o.number < 1 || o.number > 0x7fffffff) throw new Error("a CRL number is a positive whole number");
  const num = Buffer.alloc(4); num.writeUInt32BE(o.number);
  const list = revoked.map((r) => { if (!/^[0-9a-f]{2,40}$/.test(r.serial)) throw new Error("a serial is hex"); return seq(tlv(0x02, Buffer.from(r.serial, "hex")), time(r.at)); });
  const tbs = seq(
    Buffer.from([0x02, 0x01, 0x01]), // v2
    ML_DSA_65_ALG,
    name(ca.commonName),
    time(o.now),
    time(new Date(o.now.getTime() + days * 86_400_000)),
    ...(list.length ? [seq(...list)] : []),
    tlv(0xa0, seq(ext("2.5.29.35", false, seq(tlv(0x80, keyId(ca.key.publicKey)))), ext("2.5.29.20", false, tlv(0x02, num)))),
  );
  return seq(tbs, ML_DSA_65_ALG, tlv(0x03, Buffer.concat([Buffer.from([0]), ml_dsa65.sign(tbs, ca.key.secretKey)])));
}

/** Why `certDer` is not to be trusted under this CRL, or null: a bad or stale list, or the serial revoked. Never throws. */
export function crlRefusal(certDer: Uint8Array, crlDer: Uint8Array, caPublicKey: Uint8Array, now: Date): string | null {
  try {
    const outer = read(crlDer, 0);
    const tbsEl = read(crlDer, outer.start);
    const alg = read(crlDer, tbsEl.end);
    const sig = read(crlDer, alg.end);
    if (!Buffer.from(crlDer.subarray(alg.start, alg.end)).equals(ML_DSA_65_ALG.subarray(2))) return "the revocation list is not signed with ML-DSA-65";
    if (!ml_dsa65.verify(crlDer.subarray(sig.start + 1, sig.end), crlDer.subarray(outer.start, tbsEl.end), caPublicKey)) return "the revocation list is not signed by this CA";
    const parts = els(crlDer, tbsEl.start, tbsEl.end);
    // The list speaks only for the CA that issued the certificate: its name must be the certificate's issuer.
    if (commonNameOf(crlDer, parts[2]!) !== certInfo(certDer).issuer) return "the revocation list is by another issuer than the certificate's";
    const thisUpdate = parseTime(crlDer, parts[3]!), nextUpdate = parseTime(crlDer, parts[4]!);
    if (thisUpdate.getTime() > now.getTime() + 300_000) return "the revocation list is dated in the future";
    if (nextUpdate.getTime() <= now.getTime()) return `the revocation list went stale at ${nextUpdate.toISOString()}: fetch a fresh one (no certificate is trusted on a stale list)`;
    const exts = parts.find((x) => x.tag === 0xa0), bodyOf = (x: { start: number; end: number }) => els(crlDer, x.start, x.end);
    // This CA marks nothing critical on a list: one that is changes what the list means, so it is not read as clear.
    if (exts && bodyOf(bodyOf(exts)[0]!).some((x) => bodyOf(x).length === 3)) return "the revocation list carries a critical extension this check does not read";
    const serial = certInfo(certDer).serial;
    const listed = parts[5] && parts[5].tag === 0x30 ? els(crlDer, parts[5].start, parts[5].end) : [];
    for (const r of listed) {
      const [sn, when] = els(crlDer, r.start, r.end);
      if (sn && Buffer.from(crlDer.subarray(sn.start, sn.end)).toString("hex") === serial) return `certificate ${serial} was revoked at ${parseTime(crlDer, when!).toISOString()}`;
    }
    return null;
  } catch (e) {
    return `the revocation list cannot be read: ${(e as Error).message}`;
  }
}

/**
 * A new root beside the old one (P04-012): the new CA, and a cross-certificate each way: the new root's key certified
 * by the old (peers that still trust only the old root accept endpoints of the new) and the old root's key certified by
 * the new (peers that already trust only the new root accept endpoints the old one issued, until they are renewed).
 * Each cross-certificate lives no longer than the overlap. After it, peers hold the new root alone.
 */
export function rolloverCa(old: PurserCa, seed: Uint8Array, o: { now: Date; overlapDays: number; commonName?: string; days?: number }): { next: PurserCa; newByOld: string; oldByNew: string } {
  if (!(o.overlapDays >= 1 && o.overlapDays <= 365)) throw new Error("an overlap is from 1 to 365 days");
  const next = makeCa(seed, { commonName: o.commonName ?? `${old.commonName.replace(/ \(gen \d+\)$/, "")} (gen ${o.now.getUTCFullYear()})`, now: o.now, ...(o.days ? { days: o.days } : {}) });
  if (Buffer.from(next.key.publicKey).equals(Buffer.from(old.key.publicKey))) throw new Error("the new root's key is the old one's");
  const newByOld = certPemFromDer(issueCertificate({ commonName: next.commonName, publicKey: next.key.publicKey, issuer: { commonName: old.commonName, key: old.key }, ca: true, now: o.now, days: o.overlapDays }));
  const oldByNew = certPemFromDer(issueCertificate({ commonName: old.commonName, publicKey: old.key.publicKey, issuer: { commonName: next.commonName, key: next.key }, ca: true, now: o.now, days: o.overlapDays }));
  return { next, newByOld, oldByNew };
}

/**
 * Why a leaf is not trusted by a peer holding these root keys, or null: signed by a root directly, or by a key that a
 * cross-certificate from one of the roots vouches for; every certificate on the way inside its validity at `now`.
 */
export function chainRefusal(leafDer: Uint8Array, o: { anchors: readonly Uint8Array[]; crossCerts?: readonly Uint8Array[]; now: Date }): string | null {
  const info = (der: Uint8Array) => { try { return certInfo(der); } catch { return null; } };
  const live = (i: CertInfo | null) => !!i && i.notBefore <= o.now && o.now < i.notAfter;
  const kid = (pub: Uint8Array) => keyId(pub).toString("hex");
  const leaf = info(leafDer);
  if (!live(leaf)) return "the certificate is outside its validity";
  // An endpoint signs (digitalSignature) and is no CA: a CA certificate is never accepted as an endpoint.
  if (leaf!.ca || !leaf!.digitalSignature) return "the certificate is not an endpoint's (a CA, or no digitalSignature key usage)";
  if (o.anchors.some((k) => leaf!.aki === kid(k) && certSignedBy(leafDer, k))) return null;
  for (const x of o.crossCerts ?? []) {
    const xi = info(x), key = certMlDsaKey(x);
    // A cross-certificate counts only as a CA allowed to sign certificates, named as the leaf's issuer, by key id too.
    if (!key || !live(xi) || !xi!.ca || !xi!.keyCertSign) continue;
    if (xi!.subject !== leaf!.issuer || leaf!.aki !== kid(key) || !certSignedBy(leafDer, key)) continue;
    if (o.anchors.some((k) => xi!.aki === kid(k) && certSignedBy(x, k))) return null;
  }
  return "the certificate does not chain to a root this peer holds";
}

// --- TLS --------------------------------------------------------------------------------------------------------------

/**
 * Whether this runtime's TLS can authenticate with ML-DSA-65 certificates: OpenSSL 3.5 or later, and a context that
 * accepts the `mldsa65` signature scheme and an ML-DSA private key. Node 22.20+ and 24.x bundle OpenSSL 3.5; Node's
 * own KeyObject API learnt ML-DSA later (24.7: `generateKeyPair('ml-dsa-65')`), which TLS does not need.
 */
export function pqTlsCertSupport(): { ok: boolean; openssl: string; why?: string } {
  const openssl = process.versions.openssl ?? "unknown";
  const [maj, min] = openssl.split(".").map(Number);
  if (!(maj! > 3 || (maj === 3 && min! >= 5))) return { ok: false, openssl, why: `OpenSSL ${openssl} has no ML-DSA (3.5 is the first)` };
  try {
    const ca = makeCa(new Uint8Array(32).fill(1), { now: new Date("2026-01-01T00:00:00Z") });
    const leaf = issueEndpoint(ca, { commonName: "probe", seed: new Uint8Array(32).fill(2), now: new Date("2026-01-01T00:00:00Z") });
    createSecureContext({ cert: leaf.certPem, key: leaf.keyPem, sigalgs: PQ_TLS_SIGALG, minVersion: "TLSv1.3" });
    new X509Certificate(leaf.certPem);
    return { ok: true, openssl };
  } catch (e) {
    return { ok: false, openssl, why: (e as Error).message.slice(0, 160) };
  }
}

export interface PqMtlsMaterial { caPem: string; certPem: string; keyPem: string }

/**
 * TLS options for one of our own channels: TLS 1.3 only, X25519MLKEM768 the only group, ML-DSA-65 the only signature
 * scheme, the private CA the only trust anchor, and the peer must present a certificate (mutual TLS). A peer with a
 * classical certificate, or one from any other CA, fails the handshake.
 */
export function pqMtlsServerOptions(m: PqMtlsMaterial): TlsOptions {
  return { minVersion: "TLSv1.3", maxVersion: "TLSv1.3", ecdhCurve: PQ_TLS_GROUP, sigalgs: PQ_TLS_SIGALG, ca: [m.caPem], cert: m.certPem, key: m.keyPem, requestCert: true, rejectUnauthorized: true };
}

export function pqMtlsClientOptions(m: PqMtlsMaterial): ConnectionOptions {
  return { minVersion: "TLSv1.3", maxVersion: "TLSv1.3", ecdhCurve: PQ_TLS_GROUP, sigalgs: PQ_TLS_SIGALG, ca: [m.caPem], cert: m.certPem, key: m.keyPem, rejectUnauthorized: true };
}
