// A small X.509 v3 certificate builder for tests (RFC 5280 DER), so attestation chains and an MDS signing chain can be
// made in the test itself with keys that exist only for the test's run: ECDSA P-256 / P-384 or Ed25519 signatures,
// basic constraints, and the FIDO AAGUID extension (id-fido-gen-ce-aaguid). Node's X509Certificate reads what it makes;
// test/pq-security-key-leg.test.ts holds that. Nothing here is a product code path.
import { createPublicKey, generateKeyPairSync, sign, type KeyObject } from "node:crypto";

const len = (n: number): Buffer => (n < 0x80 ? Buffer.from([n]) : n < 0x100 ? Buffer.from([0x81, n]) : n < 0x10000 ? Buffer.from([0x82, n >> 8, n & 0xff]) : Buffer.from([0x83, n >> 16, (n >> 8) & 0xff, n & 0xff]));
const tlv = (tag: number, ...parts: Buffer[]): Buffer => { const body = Buffer.concat(parts); return Buffer.concat([Buffer.from([tag]), len(body.length), body]); };
const seq = (...p: Buffer[]) => tlv(0x30, ...p);
const set = (...p: Buffer[]) => tlv(0x31, ...p);
function oid(s: string): Buffer {
  const n = s.split(".").map(Number);
  const out = [40 * n[0]! + n[1]!];
  for (const v of n.slice(2)) {
    const b: number[] = [];
    let x = v;
    do { b.unshift(x & 0x7f); x = Math.floor(x / 128); } while (x > 0);
    for (let i = 0; i < b.length - 1; i++) b[i]! |= 0x80;
    out.push(...b);
  }
  return tlv(0x06, Buffer.from(out));
}
const int = (b: Buffer) => tlv(0x02, b[0]! & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b);
const utf8 = (s: string) => tlv(0x0c, Buffer.from(s, "utf8"));
const octets = (b: Buffer) => tlv(0x04, b);
const bits = (b: Buffer) => tlv(0x03, Buffer.from([0]), b);
const time = (d: Date) => tlv(0x18, Buffer.from(`${d.toISOString().replace(/[-:T]/g, "").slice(0, 14)}Z`, "ascii"));
const explicit = (n: number, b: Buffer) => tlv(0xa0 + n, b);

export type Name = { C?: string; O?: string; OU?: string; CN: string };
const ATTR: Record<keyof Name, string> = { C: "2.5.4.6", O: "2.5.4.10", OU: "2.5.4.11", CN: "2.5.4.3" };
const name = (n: Name) => seq(...(Object.keys(ATTR) as (keyof Name)[]).filter((k) => n[k] !== undefined).map((k) => set(seq(oid(ATTR[k]), k === "C" ? tlv(0x13, Buffer.from(n[k]!, "ascii")) : utf8(n[k]!)))));

export interface Made { der: Buffer; pem: string; key: KeyObject; name: Name }

function sigAlg(key: KeyObject): { alg: Buffer; hash: string | null } {
  if (key.asymmetricKeyType === "ed25519") return { alg: seq(oid("1.3.101.112")), hash: null };
  const crv = key.asymmetricKeyDetails?.namedCurve;
  if (crv === "secp384r1") return { alg: seq(oid("1.2.840.10045.4.3.3")), hash: "sha384" };
  return { alg: seq(oid("1.2.840.10045.4.3.2")), hash: "sha256" };
}

let serial = 1;

/**
 * A certificate for `subject`'s key, signed by `issuer` (itself for a root). `ca`: basic constraints CA true;
 * `aaguid`: the FIDO AAGUID extension; `crlUri`: a CRL distribution point; `keyUsage`: its BIT STRING's byte; `dns`: its
 * subject alternative names.
 */
export function makeCert(o: { subject: Name; key: KeyObject; issuer?: Made; ca?: boolean; aaguid?: string; crlUri?: string; keyUsage?: number; dns?: string[]; notBefore?: Date; notAfter?: Date }): Made {
  const signer = o.issuer?.key ?? o.key;
  const { alg, hash } = sigAlg(signer);
  const spki = createPublicKey(o.key).export({ type: "spki", format: "der" });
  const exts: Buffer[] = [seq(oid("2.5.29.19"), tlv(0x01, Buffer.from([0xff])), octets(o.ca ? seq(tlv(0x01, Buffer.from([0xff]))) : seq()))];
  if (o.aaguid) exts.push(seq(oid("1.3.6.1.4.1.45724.1.1.4"), octets(octets(Buffer.from(o.aaguid.replace(/-/g, ""), "hex")))));
  if (o.keyUsage !== undefined) exts.push(seq(oid("2.5.29.15"), tlv(0x01, Buffer.from([0xff])), octets(tlv(0x03, Buffer.from([0, o.keyUsage])))));
  if (o.dns) exts.push(seq(oid("2.5.29.17"), octets(seq(...o.dns.map((d) => tlv(0x82, Buffer.from(d, "ascii")))))));
  if (o.crlUri) exts.push(seq(oid("2.5.29.31"), octets(seq(seq(tlv(0xa0, tlv(0xa0, tlv(0x86, Buffer.from(o.crlUri, "ascii")))))))));
  const tbs = seq(
    explicit(0, int(Buffer.from([2]))), int(Buffer.from([0x10, serial++ & 0xff, (serial >> 8) & 0xff])), alg,
    name(o.issuer?.name ?? o.subject), seq(time(o.notBefore ?? new Date("2026-01-01T00:00:00Z")), time(o.notAfter ?? new Date("2036-01-01T00:00:00Z"))),
    name(o.subject), Buffer.from(spki), explicit(3, seq(...exts)),
  );
  const der = seq(tbs, alg, bits(sign(hash, tbs, signer)));
  return { der, pem: `-----BEGIN CERTIFICATE-----\n${der.toString("base64").replace(/.{64}/g, "$&\n")}\n-----END CERTIFICATE-----\n`.replace("\n\n", "\n"), key: o.key, name: o.subject };
}

export const ecKey = (curve: "P-256" | "P-384" = "P-256") => generateKeyPairSync("ec", { namedCurve: curve }).privateKey;
export const edKey = () => generateKeyPairSync("ed25519").privateKey;

/** A root CA, an intermediate and an attestation certificate for one AAGUID, as a security key's maker would have them. */
export function attestationChain(aaguid: string, o: { org?: string; leafSubject?: Partial<Name>; leafCa?: boolean } = {}) {
  const org = o.org ?? "Test Key Maker";
  const root = makeCert({ subject: { C: "SE", O: org, CN: `${org} Attestation Root` }, key: ecKey("P-384"), ca: true });
  const mid = makeCert({ subject: { C: "SE", O: org, CN: `${org} Attestation CA 1` }, key: ecKey("P-384"), issuer: root, ca: true });
  const leaf = makeCert({ subject: { C: "SE", O: org, OU: "Authenticator Attestation", CN: `${org} PQ Key`, ...o.leafSubject }, key: ecKey("P-256"), issuer: mid, aaguid, ca: o.leafCa ?? false });
  return { root, mid, leaf, x5c: [leaf.der, mid.der] };
}
