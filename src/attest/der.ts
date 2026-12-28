// A small, strict DER reader (ITU-T X.690) for what node:crypto's X509Certificate does not expose: a certificate's
// signature algorithm and its extensions (AMD's VCEK/VLEK carry the chip id and the TCB levels in private
// extensions, docs/security/confidential-notary.md). Definite lengths only, minimal length encodings only, every
// element inside its parent: anything else throws DerError. It reads; it never decides trust.

export class DerError extends Error {
  constructor(message: string) { super(message); this.name = "DerError"; }
}

export interface Tlv {
  /** The identifier octet (single-byte tags only: every tag X.509 uses here). */
  tag: number;
  /** The whole element: tag, length and value. */
  der: Uint8Array;
  value: Uint8Array;
}

/** One element at `offset` of `buf`, which must hold it whole. */
export function readTlv(buf: Uint8Array, offset = 0): Tlv & { end: number } {
  if (offset + 2 > buf.length) throw new DerError("truncated DER element");
  const tag = buf[offset]!;
  if ((tag & 0x1f) === 0x1f) throw new DerError("multi-byte DER tags are not used here");
  let len = buf[offset + 1]!;
  let p = offset + 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n === 0) throw new DerError("indefinite length is not DER");
    if (n > 4) throw new DerError("DER length too large");
    if (p + n > buf.length) throw new DerError("truncated DER length");
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + buf[p + i]!;
    if (buf[p] === 0 || len < 0x80) throw new DerError("non-minimal DER length");
    p += n;
  }
  const end = p + len;
  if (end > buf.length) throw new DerError("DER element runs past its parent");
  return { tag, der: buf.subarray(offset, end), value: buf.subarray(p, end), end };
}

/** The elements of a constructed value (a SEQUENCE's or a context tag's), which must fill it exactly. */
export function children(t: Tlv): Tlv[] {
  if (!(t.tag & 0x20)) throw new DerError("not a constructed DER element");
  const out: Tlv[] = [];
  let p = 0;
  while (p < t.value.length) {
    const c = readTlv(t.value, p);
    out.push({ tag: c.tag, der: c.der, value: c.value });
    p = c.end;
  }
  return out;
}

/** The first element of a constructed value that must have one. */
function firstOf(t: Tlv, what: string): Tlv {
  const c = children(t)[0];
  if (!c) throw new DerError(`${what} is empty`);
  return c;
}

/** The single element `buf` holds (nothing after it). */
export function parseDer(buf: Uint8Array): Tlv {
  const t = readTlv(buf, 0);
  if (t.end !== buf.length) throw new DerError("bytes after the DER element");
  return { tag: t.tag, der: t.der, value: t.value };
}

/** An OBJECT IDENTIFIER's dotted form. */
export function oidOf(t: Tlv): string {
  if (t.tag !== 0x06 || t.value.length === 0) throw new DerError("not an OBJECT IDENTIFIER");
  const parts: number[] = [];
  let v = 0;
  for (let i = 0; i < t.value.length; i++) {
    const b = t.value[i]!;
    if (v === 0 && b === 0x80) throw new DerError("non-minimal OID arc");
    v = v * 128 + (b & 0x7f);
    if (v > Number.MAX_SAFE_INTEGER / 128) throw new DerError("OID arc too large");
    if (!(b & 0x80)) { parts.push(v); v = 0; }
  }
  if (t.value[t.value.length - 1]! & 0x80) throw new DerError("truncated OID");
  const first = parts.shift()!;
  const head = first < 80 ? [Math.floor(first / 40), first % 40] : [2, first - 80];
  return [...head, ...parts].join(".");
}

/** A non-negative INTEGER that fits in a JavaScript number. */
export function smallIntOf(t: Tlv): number {
  if (t.tag !== 0x02 || t.value.length === 0 || t.value.length > 6) throw new DerError("not a small INTEGER");
  if (t.value[0]! & 0x80) throw new DerError("a negative INTEGER where a level is expected");
  if (t.value.length > 1 && t.value[0] === 0 && !(t.value[1]! & 0x80)) throw new DerError("non-minimal INTEGER");
  let n = 0;
  for (const b of t.value) n = n * 256 + b;
  return n;
}

/** A certificate's outer signature algorithm OID and its extensions (OID -> extnValue's contents). */
export interface CertParts {
  signatureAlgorithm: string;
  extensions: Map<string, Uint8Array>;
  /** The serial number, lowercase hex as intHexOf writes it (what a CRL entry names). */
  serial: string;
  /** The subject Name's DER, compared byte for byte with a CRL's issuer. */
  subject: Uint8Array;
}

/** Reads a DER X.509 certificate's signature algorithm and v3 extensions (RFC 5280 section 4.1). */
export function certParts(der: Uint8Array): CertParts {
  const cert = parseDer(der);
  const [tbs, sigAlg, sig] = cert.tag === 0x30 ? children(cert) : [];
  if (!tbs || !sigAlg || !sig || tbs.tag !== 0x30 || sigAlg.tag !== 0x30 || sig.tag !== 0x03) throw new DerError("not an X.509 certificate");
  const algOid = children(sigAlg)[0];
  if (!algOid) throw new DerError("certificate without a signature algorithm");
  const extensions = new Map<string, Uint8Array>();
  const extsWrapper = children(tbs).find((c) => c.tag === 0xa3);
  if (extsWrapper) {
    const [exts] = children(extsWrapper);
    if (!exts || exts.tag !== 0x30) throw new DerError("bad extensions");
    for (const ext of children(exts)) {
      const parts = children(ext);
      if (!parts.length) throw new DerError("an extension is empty");
      const oid = oidOf(parts[0]!);
      const value = parts[parts.length - 1]!;
      if (value.tag !== 0x04) throw new DerError("an extension's value is not an OCTET STRING");
      if (extensions.has(oid)) throw new DerError(`extension ${oid} appears twice`);
      extensions.set(oid, value.value);
    }
  }
  const f = children(tbs);
  const at = f[0]?.tag === 0xa0 ? 1 : 0; // [0] version, then serial, signature, issuer, validity, subject
  const serial = f[at], subject = f[at + 4];
  if (!serial || !subject || subject.tag !== 0x30) throw new DerError("a certificate without its serial or subject");
  return { signatureAlgorithm: oidOf(algOid), extensions, serial: intHexOf(serial), subject: subject.der };
}

/** An INTEGER's value as lowercase hex without leading zero bytes (a certificate's or a CRL entry's serial number). */
export function intHexOf(t: Tlv): string {
  if (t.tag !== 0x02 || t.value.length === 0) throw new DerError("not an INTEGER");
  let i = 0;
  while (i < t.value.length - 1 && t.value[i] === 0) i++;
  return Buffer.from(t.value.subarray(i)).toString("hex");
}

/** A UTCTime or GeneralizedTime (RFC 5280 4.1.2.5: Z, seconds, no fraction) as a Date. */
export function timeOf(t: Tlv): Date {
  const s = Buffer.from(t.value).toString("latin1");
  const m = t.tag === 0x17 ? /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(s) : t.tag === 0x18 ? /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(s) : null;
  if (!m) throw new DerError("not a UTCTime or GeneralizedTime in RFC 5280's form");
  const y = t.tag === 0x17 ? (Number(m[1]) < 50 ? 2000 : 1900) + Number(m[1]) : Number(m[1]);
  return new Date(Date.UTC(y, Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])));
}

/** A certificate revocation list's parts (RFC 5280 section 5.1): what it signs, by whom, when, and the serials it lists. */
export interface CrlParts {
  /** The DER of tbsCertList: what the signature covers. */
  tbs: Uint8Array;
  signatureAlgorithm: string;
  /** The BIT STRING's contents (a DER ECDSA-Sig-Value for ecdsa-with-SHA256). */
  signature: Uint8Array;
  /** The issuer Name's DER, compared byte for byte with the issuing certificate's subject. */
  issuer: Uint8Array;
  thisUpdate: Date;
  nextUpdate: Date | null;
  /** Revoked serial numbers, lowercase hex as intHexOf writes them. */
  revoked: string[];
  /** The list's own extensions, and those of its entries: what it covers is in them (./crlScope.ts). */
  extensions: DerExtension[];
  entryExtensions: DerExtension[];
}

/** One extension as a list carries it (RFC 5280 section 4.1): value is extnValue's contents. */
export interface DerExtension { oid: string; critical: boolean; value: Uint8Array }

function extensionList(seq: Tlv): DerExtension[] {
  if (seq.tag !== 0x30) throw new DerError("bad extensions");
  return children(seq).map((e) => {
    const p = children(e);
    const value = p[p.length - 1];
    if (p.length < 2 || p.length > 3 || value?.tag !== 0x04 || (p.length === 3 && (p[1]!.tag !== 0x01 || p[1]!.value.length !== 1))) throw new DerError("a malformed extension");
    return { oid: oidOf(p[0]!), critical: p.length === 3 && p[1]!.value[0] !== 0, value: value.value };
  });
}

/** Reads a DER CRL (v2). Reads only: the caller checks the signature, the issuer and the dates. */
export function crlParts(der: Uint8Array): CrlParts {
  const crl = parseDer(der);
  const [tbs, sigAlg, sig] = crl.tag === 0x30 ? children(crl) : [];
  if (!tbs || !sigAlg || !sig || tbs.tag !== 0x30 || sigAlg.tag !== 0x30 || sig.tag !== 0x03) throw new DerError("not a CRL");
  if (sig.value[0] !== 0) throw new DerError("a CRL signature with unused bits");
  const f = children(tbs);
  let i = 0;
  if (f[i]?.tag === 0x02) i++; // version v2
  const alg = f[i++], issuer = f[i++], thisUpdate = f[i++];
  if (!alg || alg.tag !== 0x30 || !issuer || issuer.tag !== 0x30 || !thisUpdate) throw new DerError("a CRL without its algorithm, issuer or thisUpdate");
  let nextUpdate: Date | null = null;
  if (f[i] && (f[i]!.tag === 0x17 || f[i]!.tag === 0x18)) nextUpdate = timeOf(f[i++]!);
  const revoked: string[] = [];
  const entryExtensions: DerExtension[] = [];
  if (f[i]?.tag === 0x30) {
    for (const entry of children(f[i++]!)) {
      const e = children(entry);
      revoked.push(intHexOf(firstOf(entry, "a CRL entry")));
      if (e[2]) entryExtensions.push(...extensionList(e[2]));
    }
  }
  let extensions: DerExtension[] = [];
  if (f[i]?.tag === 0xa0) extensions = extensionList(firstOf(f[i++]!, "a CRL's extensions"));
  if (f[i]) throw new DerError("a CRL with a field this reader does not know");
  if (new Set(extensions.map((e) => e.oid)).size !== extensions.length) throw new DerError("a CRL extension appears twice");
  const outerAlg = oidOf(firstOf(sigAlg, "a CRL's signature algorithm"));
  if (oidOf(firstOf(alg, "a CRL's signature algorithm")) !== outerAlg) throw new DerError("the CRL names two signature algorithms");
  return { tbs: tbs.der, signatureAlgorithm: outerAlg, signature: sig.value.subarray(1), issuer: issuer.der, thisUpdate: timeOf(thisUpdate), nextUpdate, revoked, extensions, entryExtensions };
}
