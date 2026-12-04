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
      const oid = oidOf(parts[0]!);
      const value = parts[parts.length - 1]!;
      if (value.tag !== 0x04) throw new DerError("an extension's value is not an OCTET STRING");
      if (extensions.has(oid)) throw new DerError(`extension ${oid} appears twice`);
      extensions.set(oid, value.value);
    }
  }
  return { signatureAlgorithm: oidOf(algOid), extensions };
}
