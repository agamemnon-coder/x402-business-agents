// The FIDO Metadata Service (MDS3) BLOB, verified offline (docs/security/post-quantum.md, "Hardware security keys").
// FIDO Alliance, "FIDO Metadata Service" v3.0 (https://fidoalliance.org/specs/mds/fido-metadata-service-v3.0-ps-20210518.html),
// section 3.2 "Metadata BLOB object processing rules", as Purser applies them:
//
//   - the BLOB is a JWS in compact form whose header carries the signing chain (x5c); Purser verifies that chain up to
//     a root it pins (FIDO's: GlobalSign Root CA - R3, MDS_ROOTS below; tests pin their own), each certificate valid at
//     the time of the check, each signed by the next, the last by the pinned root, and then the JWS signature;
//   - the payload ({legalHeader, no, nextUpdate, entries}) is parsed with zod: it is data;
//   - a BLOB past its nextUpdate is stale and refused (the spec: fetch the next one), unless the caller allows a grace;
//   - the certificate revocation lists the spec asks for (P08-007, 12 Dec 2026): given `crls` (DER, as each CA's CRL
//     distribution point serves them), every certificate of the x5c chain needs a current CRL from its issuer (the next
//     certificate, or the pinned root), signed by that issuer, that covers it (../attest/crlScope.ts: its issuing
//     distribution point, no critical extension unread) and does not list its serial. `requireCrls` refuses a
//     BLOB checked without them; refreshMds (./pqSecurityKeyLeg.ts), the path that applies a new BLOB to the enrolled
//     legs, always requires them.
//
// An entry's status reports decide whether an authenticator model is trusted: REVOKED, ATTESTATION_KEY_COMPROMISE,
// USER_VERIFICATION_BYPASS, USER_KEY_REMOTE_COMPROMISE and USER_KEY_PHYSICAL_COMPROMISE refuse it (an attestation key
// compromise names its certificate when it is one key: then only a chain holding that certificate is refused).

import { createHash, verify as cryptoVerify, X509Certificate } from "node:crypto";
import { z } from "zod";
import { crlScopeRefusal, crlUris } from "../attest/crlScope.js";
import { certParts, crlParts } from "../attest/der.js";
import { ecdsaRawToDer } from "../eidas/der.js";
import { ZERO_AAGUID } from "./mdsWhere.js";

/**
 * FIDO's MDS3 root, GlobalSign Root CA - R3 (the BLOB at https://mds3.fidoalliance.org/ chains to it), as published by
 * GlobalSign (https://secure.globalsign.com/cacert/root-r3.crt, fetched 4 December 2026). Public: a root certificate.
 * SHA-256 fingerprint CB:B5:22:D7:B7:F1:27:AD:6A:01:13:86:5B:DF:1C:D4:10:2E:7D:07:59:AF:63:5A:7C:F4:72:0D:C9:63:C5:3B.
 */
export const FIDO_MDS_ROOT_PEM = `-----BEGIN CERTIFICATE-----
MIIDXzCCAkegAwIBAgILBAAAAAABIVhTCKIwDQYJKoZIhvcNAQELBQAwTDEgMB4G
A1UECxMXR2xvYmFsU2lnbiBSb290IENBIC0gUjMxEzARBgNVBAoTCkdsb2JhbFNp
Z24xEzARBgNVBAMTCkdsb2JhbFNpZ24wHhcNMDkwMzE4MTAwMDAwWhcNMjkwMzE4
MTAwMDAwWjBMMSAwHgYDVQQLExdHbG9iYWxTaWduIFJvb3QgQ0EgLSBSMzETMBEG
A1UEChMKR2xvYmFsU2lnbjETMBEGA1UEAxMKR2xvYmFsU2lnbjCCASIwDQYJKoZI
hvcNAQEBBQADggEPADCCAQoCggEBAMwldpB5BngiFvXAg7aEyiie/QV2EcWtiHL8
RgJDx7KKnQRfJMsuS+FggkbhUqsMgUdwbN1k0ev1LKMPgj0MK66X17YUhhB5uzsT
gHeMCOFJ0mpiLx9e+pZo34knlTifBtc+ycsmWQ1z3rDI6SYOgxXG71uL0gRgykmm
KPZpO/bLyCiR5Z2KYVc3rHQU3HTgOu5yLy6c+9C7v/U9AOEGM+iCK65TpjoWc4zd
QQ4gOsC0p6Hpsk+QLjJg6VfLuQSSaGjlOCZgdbKfd/+RFO+uIEn8rUAVSNECMWEZ
XriX7613t2Saer9fwRPvm2L7DWzgVGkWqQPabumDk3F2xmmFghcCAwEAAaNCMEAw
DgYDVR0PAQH/BAQDAgEGMA8GA1UdEwEB/wQFMAMBAf8wHQYDVR0OBBYEFI/wS3+o
LkUkrk1Q+mOai97i3Ru8MA0GCSqGSIb3DQEBCwUAA4IBAQBLQNvAUKr+yAzv95ZU
RUm7lgAJQayzE4aGKAczymvmdLm6AC2upArT9fHxD4q/c2dKg8dEe3jgr25sbwMp
jjM5RcOO5LlXbKr8EpbsU8Yt5CRsuZRj+9xTaGdWPoO4zzUhw8lo/s7awlOqzJCK
6fBdRoyV3XpYKBovHd7NADdBj+1EbddTKJd+82cEHhXXipa0095MJ6RMG3NzdvQX
mcIfeg7jLQitChws/zyrVQ4PkX4268NXSb7hLi18YIvDQVETI53O9zJrlAGomecs
Mx86OyXShkDOOyyGeMlhLxS67ttVb9+E7gUJTb0o2HLO02JQZR7rkpeDMdmztcpH
WD9f
-----END CERTIFICATE-----`;
export const FIDO_MDS_ROOT_SHA256 = "cbb522d7b7f127ad6a0113865bdf1cd4102e7d0759af635a7cf4720dc963c53b";

/** The status reports that make Purser refuse an authenticator model (FIDO MDS3, AuthenticatorStatus). */
export const UNTRUSTED_STATUSES = ["REVOKED", "ATTESTATION_KEY_COMPROMISE", "USER_VERIFICATION_BYPASS", "USER_KEY_REMOTE_COMPROMISE", "USER_KEY_PHYSICAL_COMPROMISE"] as const;

const StatusReport = z.object({
  status: z.string().max(60),
  effectiveDate: z.string().max(40).optional(),
  certificate: z.string().max(20_000).optional(),
}).passthrough();

const Entry = z.object({
  aaguid: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/).optional(),
  metadataStatement: z.object({
    description: z.string().max(400).optional(),
    attestationRootCertificates: z.array(z.string().max(20_000)).max(200).default([]),
    authenticationAlgorithms: z.array(z.string().max(80)).max(40).optional(),
  }).passthrough().optional(),
  statusReports: z.array(StatusReport).max(200).default([]),
  timeOfLastStatusChange: z.string().max(40).optional(),
}).passthrough();
export type MdsEntry = z.infer<typeof Entry>;

const Payload = z.object({
  legalHeader: z.string().max(2000).optional(),
  no: z.number().int().min(0),
  nextUpdate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  entries: z.array(Entry).max(20_000),
}).passthrough();

export interface MdsBlob {
  no: number; nextUpdate: string; entries: MdsEntry[]; signer: string; rootSha256: string;
  /** Where each certificate of the signing chain says its issuer's CRL is, leaf first ([]: it names none). */
  crlUris?: string[][];
}

export class MdsError extends Error {
  /** "payload": signed well, but no metadata BLOB; "stale": past its next update; "unverified": anything about its chain or signature. */
  constructor(message: string, readonly code: "unverified" | "payload" | "stale" = "unverified") { super(message); }
}

const b64url = (s: string) => Buffer.from(s, "base64url");
export const certSha256 = (c: X509Certificate) => createHash("sha256").update(c.raw).digest("hex");

/** Whether `c` is valid at `now` (notBefore <= now <= notAfter). */
export const validAt = (c: X509Certificate, now: Date) => Date.parse(c.validFrom) <= now.getTime() && now.getTime() <= Date.parse(c.validTo);

/** Whether `c` names `issuer` as its issuer and its signature verifies with the issuer's key (false on any error). */
function issuedBy(c: X509Certificate, issuer: X509Certificate): boolean {
  try { return c.checkIssued(issuer) && c.verify(issuer.publicKey); } catch { return false; }
}

/**
 * Checks a chain, leaf first: each certificate valid at `now`, each signed by the next and issued by it, the last
 * signed by one of `roots` (or itself one of them). The root used, or a refusal. Only classical CA signatures can be
 * checked by Node's X.509 (RSA, ECDSA, Ed25519): a chain signed with ML-DSA is refused here, said so.
 */
export function chainRefusal(chain: X509Certificate[], roots: X509Certificate[], now: Date): { ok: true; root: X509Certificate } | { ok: false; reason: string } {
  if (!chain.length) return { ok: false, reason: "no certificate chain" };
  for (const [i, c] of chain.entries()) {
    if (!validAt(c, now)) return { ok: false, reason: `certificate ${i} (${c.subject.replace(/\n/g, ", ").slice(0, 120)}) is not valid at ${now.toISOString()}` };
    const next = chain[i + 1];
    if (next) {
      if (!next.ca) return { ok: false, reason: `certificate ${i + 1} is not a CA` };
      if (!issuedBy(c, next)) return { ok: false, reason: `certificate ${i} is not signed by certificate ${i + 1}` };
    }
  }
  const last = chain.at(-1)!;
  for (const r of roots) {
    if (!validAt(r, now)) continue;
    if (last.raw.equals(r.raw)) return { ok: true, root: r };
    if (r.ca && issuedBy(last, r)) return { ok: true, root: r };
  }
  return { ok: false, reason: "the chain does not lead to a pinned root" };
}

const CRL_HASH: Readonly<Record<string, string>> = {
  "1.2.840.113549.1.1.11": "sha256", "1.2.840.113549.1.1.12": "sha384", "1.2.840.113549.1.1.13": "sha512", // RSA PKCS#1 v1.5
  "1.2.840.10045.4.3.2": "sha256", "1.2.840.10045.4.3.3": "sha384", "1.2.840.10045.4.3.4": "sha512", // ECDSA
};

/**
 * Each certificate of `chain` (leaf first) against the CRLs: a current CRL (thisUpdate passed, nextUpdate present and not
 * passed) whose issuer is the certificate's issuer byte for byte and whose signature verifies under that issuer's key
 * (RSA PKCS#1 v1.5 or ECDSA, SHA-256/384/512), not listing the certificate's serial. The issuer of the last one is
 * `root`; a chain that ends in the root itself needs no CRL for it. Null, or the refusal.
 */
function crlRefusal(chain: X509Certificate[], root: X509Certificate, crls: readonly Uint8Array[], now: Date): string | null {
  const parsed = crls.map((c) => { try { return crlParts(c); } catch { return null; } });
  for (const [i, c] of chain.entries()) {
    if (c.raw.equals(root.raw)) continue;
    const issuer = chain[i + 1] ?? root;
    const name = certParts(new Uint8Array(issuer.raw)).subject;
    const from = parsed.filter((p) => p && Buffer.from(p.issuer).equals(Buffer.from(name)) && CRL_HASH[p.signatureAlgorithm]
      && (() => { try { return cryptoVerify(CRL_HASH[p.signatureAlgorithm]!, p.tbs, issuer.publicKey, p.signature); } catch { return false; } })());
    const who = `certificate ${i} (${c.subject.replace(/\n/g, ", ").slice(0, 80)})`;
    if (!from.length) return `no CRL signed by the issuer of ${who}`;
    const scope = from.map((p) => crlScopeRefusal(p!, new Uint8Array(c.raw), new Uint8Array(issuer.raw)));
    const covering = from.filter((_, n) => scope[n] === null);
    // A list that does list it is heeded whatever it covers besides: a revocation is never argued away by its scope.
    const serial = certParts(new Uint8Array(c.raw)).serial;
    if (from.some((p) => p!.revoked.includes(serial))) return `${who} is revoked by its issuer's CRL`;
    if (!covering.length) return `the issuer's CRL does not cover ${who}: ${scope[0]}`;
    const current = covering.filter((p) => p!.thisUpdate.getTime() <= now.getTime() && p!.nextUpdate !== null && now.getTime() <= p!.nextUpdate.getTime());
    if (!current.length) return `the issuer's CRL for ${who} is not current at ${now.toISOString()}: fetch it again`;
  }
  return null;
}

/** Parses PEM or base64 DER certificates. */
export function certificate(text: string): X509Certificate {
  const t = text.trim();
  return new X509Certificate(t.startsWith("-----BEGIN") ? t : Buffer.from(t, "base64"));
}

interface VerifyOptions { roots?: readonly string[]; now: Date; crls?: readonly Uint8Array[]; requireCrls?: boolean }
/** A BLOB whose chain and signature verified, its payload not read yet: its bytes, and where the payload stands in them. */
interface SignedBlob { bytes: Buffer; from: number; to: number; signer: string; rootSha256: string; crlUris: string[][] }

/** Checks the header, the chain (with `crls`: its CAs' revocation lists too) and the signature. Nothing of the payload is read. */
function signedBlob(jws: string | Uint8Array, o: VerifyOptions): SignedBlob {
  let bytes = typeof jws === "string" ? Buffer.from(jws, "utf8") : Buffer.from(jws.buffer, jws.byteOffset, jws.byteLength);
  let end = bytes.length, start = 0;
  while (end > start && bytes[end - 1]! <= 0x20) end--;
  while (start < end && bytes[start]! <= 0x20) start++;
  bytes = bytes.subarray(start, end);
  const one = bytes.indexOf(0x2e), two = one < 0 ? -1 : bytes.indexOf(0x2e, one + 1);
  if (two < 0 || bytes.indexOf(0x2e, two + 1) >= 0) throw new MdsError("the MDS BLOB is not a compact JWS");
  let header: { alg?: unknown; x5c?: unknown; typ?: unknown };
  try { header = JSON.parse(b64url(bytes.toString("latin1", 0, one)).toString("utf8")) as typeof header; } catch { throw new MdsError("the MDS BLOB's header is not JSON"); }
  if (!Array.isArray(header.x5c) || !header.x5c.length || header.x5c.length > 5 || !header.x5c.every((x) => typeof x === "string")) throw new MdsError("the MDS BLOB's header has no x5c chain (an x5u is not fetched offline)");
  let chain: X509Certificate[];
  try { chain = (header.x5c as string[]).map(certificate); } catch { throw new MdsError("the MDS BLOB's x5c holds a certificate that cannot be read"); }
  const roots = (o.roots ?? [FIDO_MDS_ROOT_PEM]).map(certificate);
  const c = chainRefusal(chain, roots, o.now);
  if (!c.ok) throw new MdsError(`the MDS BLOB's signing chain: ${c.reason}`);
  if (o.requireCrls && !o.crls?.length) throw new MdsError("the MDS BLOB's signing chain is checked against its CAs' CRLs: none was given");
  if (o.crls) {
    const why = crlRefusal(chain, c.root, o.crls, o.now);
    if (why) throw new MdsError(`the MDS BLOB's signing chain: ${why}`);
  }
  const data = bytes.subarray(0, two);
  const sig = b64url(bytes.toString("latin1", two + 1));
  const key = chain[0]!.publicKey;
  let ok: boolean;
  try {
    if (header.alg === "RS256") ok = cryptoVerify("sha256", data, key, sig);
    // As DER: Cloudflare's runtime takes no key object beside dsaEncoding (test/cloud-key-models-workerd.test.ts).
    else if (header.alg === "ES256") ok = sig.length === 64 && cryptoVerify("sha256", data, key, ecdsaRawToDer(sig));
    else throw new MdsError(`the MDS BLOB is signed with ${String(header.alg).slice(0, 20)}, which this verifier does not take (RS256, as FIDO signs it; ES256)`);
  } catch (e) {
    if (e instanceof MdsError) throw e;
    ok = false;
  }
  if (!ok) throw new MdsError("the MDS BLOB's signature does not verify");
  return { bytes, from: one + 1, to: two, signer: chain[0]!.subject.replace(/\n/g, ", "), rootSha256: certSha256(c.root),
    crlUris: chain.filter((x) => !x.raw.equals(c.root.raw)).map((x) => crlUris(new Uint8Array(x.raw))) };
}

const notABlob = (e: unknown): MdsError => new MdsError(`the MDS BLOB's payload is not a metadata BLOB${e instanceof z.ZodError ? ` (${e.issues.slice(0, 2).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")})` : ""}`, "payload");
function refuseStale(p: { no: number; nextUpdate: string }, now: Date, graceDays = 0): void {
  if (now.getTime() > Date.parse(`${p.nextUpdate}T00:00:00Z`) + graceDays * 86_400_000) throw new MdsError(`the MDS BLOB (no ${p.no}) is stale: its next update was due ${p.nextUpdate}; fetch the current one`, "stale");
}

/**
 * Verifies an MDS3 BLOB (the JWS text) against pinned roots, at `now`. A BLOB past nextUpdate is refused unless
 * `graceDays` allows it. Throws MdsError with the reason.
 */
export function verifyMdsBlob(jws: string, o: VerifyOptions & { graceDays?: number }): MdsBlob {
  const b = signedBlob(jws, o);
  let payload: z.infer<typeof Payload>;
  try { payload = Payload.parse(JSON.parse(b64url(b.bytes.toString("latin1", b.from, b.to)).toString("utf8"))); } catch (e) { throw notABlob(e); }
  refuseStale(payload, o.now, o.graceDays);
  return { no: payload.no, nextUpdate: payload.nextUpdate, entries: payload.entries, signer: b.signer, rootSha256: b.rootSha256, crlUris: b.crlUris };
}

/** Where the certificates of a BLOB's signing chain say their issuers' CRLs are, once the chain and the signature verified. */
export const mdsCrlUris = (jws: Uint8Array, o: Pick<VerifyOptions, "roots" | "now">): string[][] => signedBlob(jws, o).crlUris;

/** A model the BLOB reports revoked or compromised (UNTRUSTED_STATUSES), as ./modelStatus.ts keeps it. */
export interface BadModel { aaguid: string; status: string; description: string | null }
/** The entry's model when its status refuses it whole. A compromise that names one attestation certificate says nothing of a key without that certificate (statusRefusal). */
export function badModel(e: MdsEntry): BadModel | null {
  if (!e.aaguid || e.aaguid === ZERO_AAGUID || !statusRefusal(e)) return null;
  const r = e.statusReports.filter((x) => (UNTRUSTED_STATUSES as readonly string[]).includes(x.status)).at(-1);
  return { aaguid: e.aaguid, status: r?.status ?? "REVOKED", description: e.metadataStatement?.description ?? null };
}

/**
 * Only what a BLOB says of the models it reports unsafe, for a place with little memory (Purser Cloud: a Worker has
 * 128 MB; on 26 Dec 2026 the BLOB was 11.6 MB, 561 entries, one of them such a model). The same checks as
 * verifyMdsBlob, CRLs required, then the payload is decoded over its own bytes and its entries are parsed one at a time.
 * `jws` is used up: its bytes are overwritten.
 */
export function badModelsInBlob(jws: Uint8Array, o: VerifyOptions & { crls: readonly Uint8Array[] }): { no: number; nextUpdate: string; entries: number; models: BadModel[] } {
  const b = signedBlob(jws, { ...o, requireCrls: true });
  // Three bytes come out of every four, so what is written never reaches what is still to be read.
  let w = b.from;
  for (let r = b.from; r < b.to; r += 65_536) w += Buffer.from(b.bytes.toString("latin1", r, Math.min(b.to, r + 65_536)), "base64url").copy(b.bytes, w);
  const models: BadModel[] = [];
  let n = 0;
  try {
    const head = eachEntry(b.bytes.subarray(b.from, w), (text) => {
      if (++n > 20_000) throw new Error("too many entries");
      const m = badModel(Entry.parse(JSON.parse(text)));
      if (m) models.push(m);
    });
    const p = Payload.parse(JSON.parse(head));
    refuseStale(p, o.now);
    return { no: p.no, nextUpdate: p.nextUpdate, entries: n, models };
  } catch (e) { throw e instanceof MdsError ? e : notABlob(e); }
}

/**
 * Hands each object of the payload's top-level "entries" to `take`, as its own text, and answers the payload's text with
 * that list empty. What it cuts is parsed by JSON.parse, so it only has to find where strings and objects end.
 */
function eachEntry(json: Buffer, take: (text: string) => void): string {
  const space = (i: number): number => { while (json[i] === 0x20 || json[i] === 0x0a || json[i] === 0x0d || json[i] === 0x09) i++; return i; };
  const afterString = (i: number): number => { for (i++; i < json.length; i++) { if (json[i] === 0x5c) i++; else if (json[i] === 0x22) return i + 1; } throw new Error("a string does not end"); };
  /** Past the object or list that begins at i. */
  const afterObject = (i: number): number => {
    for (let depth = 0; i < json.length;) {
      const c = json[i]!;
      if (c === 0x22) { i = afterString(i); continue; }
      if (c === 0x7b || c === 0x5b) depth++;
      else if ((c === 0x7d || c === 0x5d) && --depth === 0) return i + 1;
      i++;
    }
    throw new Error("an object does not end");
  };
  let i = space(0), cut: [number, number] | null = null;
  if (json[i] !== 0x7b) throw new Error("not an object");
  for (i++; i < json.length;) {
    const c = json[i]!;
    if (c === 0x7b || c === 0x5b) { i = afterObject(i); continue; }
    if (c !== 0x22) { i++; continue; }
    const from = i;
    i = afterString(i);
    const colon = space(i);
    if (json[colon] !== 0x3a || JSON.parse(json.toString("utf8", from, i)) !== "entries") continue;
    i = space(colon + 1);
    if (cut || json[i] !== 0x5b) throw new Error("the entries are not one list");
    const open = i;
    for (i = space(i + 1); json[i] !== 0x5d;) {
      if (json[i] !== 0x7b) throw new Error("an entry is not an object");
      const end = afterObject(i);
      take(json.toString("utf8", i, end));
      i = space(end);
      if (json[i] === 0x2c) { i = space(i + 1); if (json[i] !== 0x7b) throw new Error("an entry is missing"); } else if (json[i] !== 0x5d) throw new Error("the entries do not end");
    }
    cut = [open, ++i];
  }
  if (!cut) throw new Error("no entries");
  return `${json.toString("utf8", 0, cut[0])}[]${json.toString("utf8", cut[1])}`;
}

/** The entry for an AAGUID, or null (not in MDS). */
export function mdsEntry(blob: MdsBlob, aaguid: string): MdsEntry | null {
  return blob.entries.find((e) => e.aaguid === aaguid.toLowerCase()) ?? null;
}

/**
 * Why an entry's status refuses an authenticator, or null. `chain`: the attestation chain the authenticator presented
 * (an ATTESTATION_KEY_COMPROMISE report that names one certificate refuses only a chain holding it).
 */
export function statusRefusal(e: MdsEntry, chain: X509Certificate[] = []): string | null {
  for (const r of e.statusReports) {
    if (!(UNTRUSTED_STATUSES as readonly string[]).includes(r.status)) continue;
    if (r.status === "ATTESTATION_KEY_COMPROMISE" && r.certificate) {
      let named: Buffer | null = null;
      try { named = certificate(r.certificate).raw; } catch { named = null; }
      if (named && !chain.some((c) => c.raw.equals(named!))) continue;
    }
    return `the FIDO Metadata Service reports this authenticator ${r.status}${r.effectiveDate ? ` (since ${r.effectiveDate})` : ""}: refused`;
  }
  return null;
}
