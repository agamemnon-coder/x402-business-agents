// A FIDO Metadata Service BLOB made in the test (src/passkey/mds.ts verifies it): a JWS (ES256) whose header carries the
// signer's certificate, chained to a root the test pins, over {legalHeader, no, nextUpdate, entries}. Every key exists
// only for the test's run.
import { sign } from "node:crypto";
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
