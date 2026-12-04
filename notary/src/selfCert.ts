// An ephemeral, self-signed Ed25519 X.509 certificate for the notary link's TLS server (notary/src/dialout.ts). Node's TLS
// needs a certificate to serve TLS 1.3, but the link does not trust it: who is at the other end is proven afterwards
// by the hybrid notary keys signing the TLS session's exporter value (channel binding), so this certificate only has to
// be well formed. A new key pair is made at every start and never written to disk. DER by hand (RFC 5280, RFC 8410):
// no dependency, no openssl command.

import { generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";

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
