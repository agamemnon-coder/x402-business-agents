// A FIDO Metadata Service BLOB made in the test (src/passkey/mds.ts verifies it): a JWS (ES256) whose header carries the
// signer's certificate, chained to a root the test pins, over {legalHeader, no, nextUpdate, entries}. Every key exists
// only for the test's run.
import { sign } from "node:crypto";
import { certParts } from "../../src/attest/der.js";
import { der } from "../fakes/sevSnp.js";
import { ecKey, makeCert, type Made } from "./x509.js";

export interface MdsSigner { root: Made; signer: Made }

export function mdsSigner(): MdsSigner {
  const root = makeCert({ subject: { C: "US", O: "Test Metadata Root", CN: "Test MDS Root" }, key: ecKey("P-256"), ca: true });
  const signer = makeCert({ subject: { C: "US", O: "Test Metadata Service", CN: "mds.test.example" }, key: ecKey("P-256"), issuer: root });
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

/**
 * A CRL (v2, ecdsa-with-SHA256) issued by `issuer` (a P-256 CA made by ./x509.ts): its issuer Name is the CA's subject
 * byte for byte, it lists `revoked` (certificates, by their serial). `signer` signs it in the issuer's name instead (a
 * forgery); `nextUpdate: null` leaves it out.
 */
export function mdsCrl(issuer: Made, o: { revoked?: Made[]; thisUpdate?: Date; nextUpdate?: Date | null; signer?: Made } = {}): Uint8Array {
  const { seq, int, oid, time, bits } = der;
  const at = o.thisUpdate ?? new Date("2026-11-01T00:00:00Z");
  const next = o.nextUpdate === undefined ? new Date("2027-06-01T00:00:00Z") : o.nextUpdate;
  const alg = seq(oid("1.2.840.10045.4.3.2"));
  const serial = (m: Made) => int(BigInt(`0x${certParts(new Uint8Array(m.der)).serial}`));
  const entries = o.revoked?.length ? [seq(...o.revoked.map((m) => seq(serial(m), time(at))))] : [];
  const tbs = seq(int(1), alg, certParts(new Uint8Array(issuer.der)).subject, time(at), ...(next ? [time(next)] : []), ...entries);
  return seq(tbs, alg, bits(new Uint8Array(sign("sha256", tbs, (o.signer ?? issuer).key))));
}
