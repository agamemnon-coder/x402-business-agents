// A self-signed Ed25519 X.509 certificate for the notary link's TLS server (notary/src/dialout.ts). Who is at the other
// end is proven by the hybrid notary keys signing the TLS session's exporter value (channel binding); since 4 Dec the
// TLS layer is verified too: the hub keeps one certificate (linkCert, made once beside its keys) and N2 pins it
// (HUB_CERT in notary-link.conf: the certificate itself as its trust anchor, and its SHA-256 compared on every
// connection), so certificate validation is never switched off. ephemeralCert is a fresh one, never written to disk,
// for tests and for a hub no notary pins yet. DER by hand (RFC 5280, RFC 8410): no dependency, no openssl command.

import { createHash, generateKeyPairSync, randomBytes, sign, X509Certificate, type KeyObject } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const tlv = (tag: number, body: Buffer): Buffer => {
  const n = body.length;
  const len = n < 0x80 ? Buffer.from([n]) : n < 0x100 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 0xff]);
  if (n > 0xffff) throw new Error("too long for this encoder");
  return Buffer.concat([Buffer.from([tag]), len, body]);
};
const seq = (...parts: Buffer[]) => tlv(0x30, Buffer.concat(parts));
const ED25519_ALG = seq(Buffer.from([0x06, 0x03, 0x2b, 0x65, 0x70])); // 1.3.101.112, parameters absent (RFC 8410)
const name = (cn: string) => seq(tlv(0x31, seq(Buffer.from([0x06, 0x03, 0x55, 0x04, 0x03]), tlv(0x0c, Buffer.from(cn, "utf8")))));
const utcTime = (d: Date) => tlv(0x17, Buffer.from(`${d.toISOString().slice(2, 19).replace(/[-T:]/g, "")}Z`, "ascii"));

export interface EphemeralCert { key: string; cert: string }

/** A fresh Ed25519 key and a self-signed certificate for it, valid from an hour ago for `days` days, as PEM. */
export function ephemeralCert(commonName = "purser-notary-link", now = new Date(), days = 30): EphemeralCert {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const serial = randomBytes(16);
  serial[0] = (serial[0]! & 0x7f) | 0x01; // positive, never zero-led
  const tbs = seq(
    tlv(0xa0, tlv(0x02, Buffer.from([0x02]))), // version v3
    tlv(0x02, serial),
    ED25519_ALG,
    name(commonName),
    seq(utcTime(new Date(now.getTime() - 3_600_000)), utcTime(new Date(now.getTime() + days * 86_400_000))),
    name(commonName),
    publicKey.export({ type: "spki", format: "der" }),
  );
  const signature = sign(null, tbs, privateKey as KeyObject);
  const der = seq(tbs, ED25519_ALG, tlv(0x03, Buffer.concat([Buffer.from([0]), signature])));
  const pem = `-----BEGIN CERTIFICATE-----\n${der.toString("base64").replace(/(.{64})/g, "$1\n").replace(/\n$/, "")}\n-----END CERTIFICATE-----\n`;
  return { key: privateKey.export({ type: "pkcs8", format: "pem" }) as string, cert: pem };
}

/** A certificate's DER bytes from its PEM; of a chain (the hub's certificate, then its CA's), the first one's. */
export const certDer = (pem: string): Buffer => {
  const first = /-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/.exec(pem);
  return Buffer.from((first ? first[1]! : pem).replace(/\s+/g, ""), "base64");
};
/** When a certificate ends (the first of a chain), and whether that is soon: a sixth of its life is left, or less. */
export function certEnds(pem: string, now: Date): { at: string; soon: boolean } {
  const c = new X509Certificate(certPem(certDer(pem)));
  const from = Date.parse(c.validFrom), to = Date.parse(c.validTo);
  return { at: new Date(to).toISOString(), soon: now.getTime() >= to - (to - from) / 6 };
}
/** A certificate as PEM from its DER bytes. */
export const certPem = (der: Buffer): string => `-----BEGIN CERTIFICATE-----\n${der.toString("base64").replace(/(.{64})/g, "$1\n").replace(/\n$/, "")}\n-----END CERTIFICATE-----\n`;
/** SHA-256 of a certificate's DER bytes (hex): what N2 compares with the certificate the hub presents. */
export const certSha256 = (der: Buffer): string => createHash("sha256").update(der).digest("hex");

export const LINK_CERT_FILE = "link-tls-cert.pem";
export const LINK_KEY_FILE = "link-tls-key.pem";
/** The private CA's revocation lists for it (npm run pq-ca writes them beside the pair); absent without a CA. */
export const LINK_CRL_FILE = "link-tls-crl.pem";
/** The pair and its lists as they are on disk now (the hub reads them again while it runs). */
export function linkTls(dir: string): { cert: string; key: string; crls?: string } {
  const crl = join(dir, LINK_CRL_FILE);
  return { cert: readFileSync(join(dir, LINK_CERT_FILE), "utf8"), key: readFileSync(join(dir, LINK_KEY_FILE), "utf8"), ...(existsSync(crl) ? { crls: readFileSync(crl, "utf8") } : {}) };
}
/**
 * The hub's link certificate, kept in `dir` (the notary's key folder): made once (the key file mode 0600, valid ten
 * years; a new one means re-pinning it in each N2's notary-link.conf), read at every later start.
 */
export function linkCert(dir: string, now = new Date()): EphemeralCert {
  const certFile = join(dir, LINK_CERT_FILE), keyFile = join(dir, LINK_KEY_FILE);
  if (existsSync(certFile) && existsSync(keyFile)) return { cert: readFileSync(certFile, "utf8"), key: readFileSync(keyFile, "utf8") };
  if (existsSync(certFile) || existsSync(keyFile)) throw new Error(`only one of ${LINK_CERT_FILE} and ${LINK_KEY_FILE} is in ${dir}: restore both, or remove both to make a new pair (and re-pin it)`);
  const made = ephemeralCert("purser-notary-link-hub", now, 3650);
  writeFileSync(keyFile, made.key, { mode: 0o600, flag: "wx" });
  writeFileSync(certFile, made.cert, { mode: 0o644, flag: "wx" });
  return made;
}
