// P04-010 and P04-012: the private ML-DSA-65 CA's life cycle (src/crypto/pqCa.ts). Renewal: an endpoint certificate is
// renewed with a fresh key once two thirds of its life has gone, never before, never under another CA. Revocation: an
// RFC 5280 CRL signed by the CA lists revoked serials; a revoked certificate, a stale list and a list by another key
// are refused, and OpenSSL reads the list as a CRL. Rollover: a new root beside the old with a cross-certificate each
// way, so peers holding either root accept both generations during the overlap, and only the new one after it.
import { X509Certificate } from "node:crypto";
import { createSecureContext } from "node:tls";
import { describe, expect, it } from "vitest";
import { certDerFromPem, certInfo, chainRefusal, crlRefusal, issueCertificate, issueCrl, issueEndpoint, makeCa, mlDsa65FromSeed, renewalDue, renewEndpoint, rolloverCa } from "../src/crypto/pqCa.js";

const T0 = new Date("2026-12-01T00:00:00Z");
const DAY = 86_400_000;
const at = (d: number) => new Date(T0.getTime() + d * DAY);
const ca = makeCa(new Uint8Array(32).fill(11), { now: T0 });
const leaf = issueEndpoint(ca, { commonName: "n2-notary", use: "client", seed: new Uint8Array(32).fill(12), now: T0, days: 90 });
const der = certDerFromPem(leaf.certPem);

describe("renewal (P04-010)", () => {
  it("reads the certificate back: serial, names, validity", () => {
    const i = certInfo(der);
    expect(i).toMatchObject({ issuer: ca.commonName, subject: "n2-notary" });
    expect(i.notAfter.getTime() - T0.getTime()).toBe(90 * DAY);
    expect(i.serial).toMatch(/^[0-9a-f]{32}$/);
    expect(new X509Certificate(leaf.certPem).serialNumber.toLowerCase()).toBe(i.serial);
  });
  it("is due after two thirds of its life, not before; renewed with a fresh key and the same name", () => {
    expect(renewalDue(der, at(50))).toBe(false);
    expect(renewEndpoint(ca, leaf.certPem, { use: "client", now: at(50) })).toBeNull();
    expect(renewalDue(der, at(61))).toBe(true);
    const next = renewEndpoint(ca, leaf.certPem, { use: "client", now: at(61), days: 90 })!;
    expect(certInfo(certDerFromPem(next.certPem))).toMatchObject({ subject: "n2-notary", issuer: ca.commonName });
    expect(Buffer.from(next.publicKey).equals(Buffer.from(leaf.publicKey))).toBe(false);
  });
  it("refuses to renew a certificate another CA issued", () => {
    const other = makeCa(new Uint8Array(32).fill(13), { now: T0 });
    expect(() => renewEndpoint(other, leaf.certPem, { now: at(61) })).toThrow(/not this CA's/);
  });
});

describe("revocation lists (P04-010)", () => {
  const other = issueEndpoint(ca, { commonName: "n1-hub", use: "server", seed: new Uint8Array(32).fill(14), now: T0 });
  const crl = issueCrl(ca, [{ serial: certInfo(der).serial, at: at(2) }], { now: at(3), number: 1 });
  it("a revoked serial is refused; another certificate under the same fresh list is not", () => {
    expect(crlRefusal(der, crl, ca.key.publicKey, at(4))).toMatch(/was revoked/);
    expect(crlRefusal(certDerFromPem(other.certPem), crl, ca.key.publicKey, at(4))).toBeNull();
    expect(crlRefusal(der, issueCrl(ca, [], { now: at(3), number: 2 }), ca.key.publicKey, at(4))).toBeNull();
  });
  it("OpenSSL takes it as a CRL in a TLS context (where it runs 3.5 or later)", () => {
    const pem = `-----BEGIN X509 CRL-----\n${crl.toString("base64").match(/.{1,64}/g)!.join("\n")}\n-----END X509 CRL-----\n`;
    const [maj, min] = (process.versions.openssl ?? "0.0").split(".").map(Number);
    if (maj! > 3 || (maj === 3 && min! >= 5)) expect(() => createSecureContext({ ca: [ca.certPem], crl: pem })).not.toThrow();
  });
  it("a stale list, a list by another key, a changed list and one dated ahead are refused (fail closed)", () => {
    expect(crlRefusal(certDerFromPem(other.certPem), crl, ca.key.publicKey, at(11))).toMatch(/stale/);
    const imposter = makeCa(new Uint8Array(32).fill(15), { now: T0 });
    expect(crlRefusal(certDerFromPem(other.certPem), issueCrl(imposter, [], { now: at(3), number: 1 }), ca.key.publicKey, at(4))).toMatch(/not signed by this CA/);
    // A list by another CA, signed by its own key, never speaks for this CA's certificates.
    const otherCa = makeCa(new Uint8Array(32).fill(16), { now: T0, commonName: "Another CA" });
    expect(crlRefusal(certDerFromPem(other.certPem), issueCrl(otherCa, [], { now: at(3), number: 1 }), otherCa.key.publicKey, at(4))).toMatch(/another issuer/);
    const changed = Buffer.from(crl); changed[60]! ^= 1;
    expect(crlRefusal(certDerFromPem(other.certPem), changed, ca.key.publicKey, at(4))).not.toBeNull();
    expect(crlRefusal(certDerFromPem(other.certPem), issueCrl(ca, [], { now: at(9), number: 3 }), ca.key.publicKey, at(4))).toMatch(/future/);
    expect(() => issueCrl(ca, [], { now: at(3), number: 1, days: 30 })).toThrow(/a week/);
  });
});

describe("root rollover (P04-012)", () => {
  const r = rolloverCa(ca, new Uint8Array(32).fill(21), { now: at(10), overlapDays: 60 });
  const fresh = issueEndpoint(r.next, { commonName: "n1-hub", seed: new Uint8Array(32).fill(22), now: at(10) });
  const oldKey = ca.key.publicKey, newKey = r.next.key.publicKey;
  const cross = [certDerFromPem(r.newByOld), certDerFromPem(r.oldByNew)];
  it("during the overlap: a peer holding either root accepts both generations through the cross-certificates", () => {
    for (const anchors of [[oldKey], [newKey]]) {
      expect(chainRefusal(der, { anchors, crossCerts: cross, now: at(20) })).toBeNull();
      expect(chainRefusal(certDerFromPem(fresh.certPem), { anchors, crossCerts: cross, now: at(20) })).toBeNull();
    }
  });
  it("the refusal: without the cross-certificate, or after the overlap, the other generation is not trusted", () => {
    expect(chainRefusal(certDerFromPem(fresh.certPem), { anchors: [oldKey], now: at(20) })).toMatch(/does not chain/);
    expect(chainRefusal(certDerFromPem(fresh.certPem), { anchors: [oldKey], crossCerts: cross, now: at(71) })).toMatch(/does not chain/);
    expect(chainRefusal(certDerFromPem(fresh.certPem), { anchors: [newKey], now: at(71) })).toBeNull();
    expect(chainRefusal(der, { anchors: [oldKey], now: at(100) })).toMatch(/outside its validity/);
  });
  it("the refusal: an end-entity certificate passed as a cross-certificate, a CA certificate passed as an endpoint", () => {
    // An endpoint of the old root, holding a key the attacker controls, posing as a CA that signed the attacker's leaf.
    const posing = issueEndpoint(ca, { commonName: r.next.commonName, seed: new Uint8Array(32).fill(31), now: at(10) });
    const forged = issueCertificate({ commonName: "n1-hub", publicKey: fresh.publicKey, issuer: { commonName: r.next.commonName, key: { seed: new Uint8Array(32), publicKey: posing.publicKey, secretKey: mlDsa65FromSeed(new Uint8Array(32).fill(31)).secretKey } }, ca: false, now: at(10), days: 30 });
    expect(chainRefusal(forged, { anchors: [oldKey], crossCerts: [certDerFromPem(posing.certPem)], now: at(20) })).toMatch(/does not chain/);
    expect(certInfo(certDerFromPem(posing.certPem))).toMatchObject({ ca: false, keyCertSign: false, digitalSignature: true });
    // A cross-certificate is a CA, but it is never itself an endpoint.
    expect(chainRefusal(certDerFromPem(r.newByOld), { anchors: [oldKey], now: at(20) })).toMatch(/not an endpoint/);
    expect(certInfo(certDerFromPem(r.newByOld))).toMatchObject({ ca: true, keyCertSign: true });
  });
  it("never rolls over to the same key", () => {
    expect(() => rolloverCa(ca, new Uint8Array(32).fill(11), { now: at(10), overlapDays: 60 })).toThrow(/old one's/);
  });
});
