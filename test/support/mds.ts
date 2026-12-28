// A FIDO Metadata Service BLOB made in the test (src/passkey/mds.ts verifies it): a JWS (ES256) whose header carries the
// signer's certificate, chained to a root the test pins, over {legalHeader, no, nextUpdate, entries}. Every key exists
// only for the test's run.
import { sign } from "node:crypto";
import { certParts } from "../../src/attest/der.js";
import { der } from "../fakes/sevSnp.js";
import { ecKey, makeCert, type Made } from "./x509.js";

export interface MdsSigner { root: Made; signer: Made }

/** `crlUri`: the signer's certificate names where its CA's CRL is. */
export function mdsSigner(o: { crlUri?: string; caKeyUsage?: number } = {}): MdsSigner {
  const root = makeCert({ subject: { C: "US", O: "Test Metadata Root", CN: "Test MDS Root" }, key: ecKey("P-256"), ca: true, ...(o.caKeyUsage === undefined ? {} : { keyUsage: o.caKeyUsage }) });
  const signer = makeCert({ subject: { C: "US", O: "Test Metadata Service", CN: "mds.test.example" }, key: ecKey("P-256"), issuer: root, ...(o.crlUri ? { crlUri: o.crlUri } : {}) });
  return { root, signer };
}

export function mdsBlob(s: MdsSigner, payload: { no: number; nextUpdate: string; entries: unknown[] }): string {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const h = enc({ alg: "ES256", typ: "JWT", x5c: [s.signer.der.toString("base64")] });
  const p = enc({ legalHeader: "Test metadata: not the FIDO Alliance's.", ...payload });
  const sig = sign("sha256", Buffer.from(`${h}.${p}`), { key: s.signer.key, dsaEncoding: "ieee-p1363" });
  return `${h}.${p}.${sig.toString("base64url")}`;
}

/** An MDS entry for one model: its AAGUID, its attestation roots (DER), and its status reports. */
export const mdsEntryFor = (aaguid: string, roots: Made[], statuses: { status: string; effectiveDate?: string; certificate?: string }[] = [{ status: "FIDO_CERTIFIED_L1", effectiveDate: "2026-11-01" }], description = "Test PQ Security Key") =>
  ({ aaguid, metadataStatement: { description, aaguid, attestationRootCertificates: roots.map((r) => r.der.toString("base64")), authenticationAlgorithms: ["ml_dsa_65"] }, statusReports: statuses, timeOfLastStatusChange: "2026-11-01" });

export interface CrlExt { oid: string; critical?: boolean; value: Uint8Array }
/** An issuing distribution point (RFC 5280 5.2.5), critical: a URI, and its flags by tag number (1 users, 2 CAs, 4 indirect, 5 attributes; 3 some reasons). */
export function idp(o: { uri?: string; flags?: number[] }): CrlExt {
  const { seq, tlv } = der;
  return { oid: "2.5.29.28", critical: true, value: seq(
    ...(o.uri ? [tlv(0xa0, tlv(0xa0, tlv(0x86, new TextEncoder().encode(o.uri))))] : []),
    ...(o.flags ?? []).map((n) => tlv(0x80 + n, n === 3 ? Uint8Array.of(1, 0x40) : Uint8Array.of(0xff)))) };
}

/**
 * A CRL (v2, ecdsa-with-SHA256) issued by `issuer` (a P-256 CA made by ./x509.ts): its issuer Name is the CA's subject
 * byte for byte, it lists `revoked` (certificates, by their serial). `signer` signs it in the issuer's name instead (a
 * forgery); `nextUpdate: null` leaves it out. `extensions`: the list's own; `entryExtension`: on each entry.
 */
export function mdsCrl(issuer: Made, o: { revoked?: Made[]; thisUpdate?: Date; nextUpdate?: Date | null; signer?: Made; extensions?: CrlExt[]; entryExtension?: CrlExt } = {}): Uint8Array {
  const { seq, int, oid, time, bits, tlv, octets } = der;
  const ext = (e: CrlExt) => seq(oid(e.oid), ...(e.critical ? [tlv(0x01, Uint8Array.of(0xff))] : []), octets(e.value));
  const at = o.thisUpdate ?? new Date("2026-11-01T00:00:00Z");
  const next = o.nextUpdate === undefined ? new Date("2027-06-01T00:00:00Z") : o.nextUpdate;
  const alg = seq(oid("1.2.840.10045.4.3.2"));
  const serial = (m: Made) => int(BigInt(`0x${certParts(new Uint8Array(m.der)).serial}`));
  const entries = o.revoked?.length ? [seq(...o.revoked.map((m) => seq(serial(m), time(at), ...(o.entryExtension ? [seq(ext(o.entryExtension))] : []))))] : [];
  const tbs = seq(int(1), alg, certParts(new Uint8Array(issuer.der)).subject, time(at), ...(next ? [time(next)] : []), ...entries, ...(o.extensions ? [tlv(0xa0, seq(...o.extensions.map(ext)))] : []));
  return seq(tbs, alg, bits(new Uint8Array(sign("sha256", tbs, (o.signer ?? issuer).key))));
}
