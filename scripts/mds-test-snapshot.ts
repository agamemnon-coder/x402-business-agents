// Writes the committed MDS snapshot the tests read (test/pq-security-key-leg.test.ts, test/fixtures/mds/): a FIDO Metadata Service BLOB in
// the MDS3 format, signed by a test root, and recorded registrations of ML-DSA-65 security keys of the models it lists.
// Every private key is made here and dropped when the script ends: what is committed is public (certificates, the
// signed BLOB, the recorded registrations). Run: npx tsx scripts/mds-test-snapshot.ts
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { PqAuthenticator } from "../test/support/pqAuthenticator.js";
import { mdsBlob, mdsEntryFor, mdsSigner } from "../test/support/mds.js";
import { attestationChain } from "../test/support/x509.js";

const dir = new URL("../test/fixtures/mds/", import.meta.url).pathname;
const AAGUID = { good: "6a5f1c3e-0b7d-4e21-9c48-2f1d7a3b5e90", revoked: "1d2c3b4a-5f6e-4a7b-8c9d-0e1f2a3b4c5d", compromised: "9f8e7d6c-5b4a-4c3d-8e2f-1a0b9c8d7e6f", unknown: "00112233-4455-4677-8899-aabbccddeeff" };
const CHALLENGE = "c25hcHNob3QtY2hhbGxlbmdlLTIwMjYtMTItMDQ"; // base64url of "snapshot-challenge-2026-12-04"
const C = { challenge: CHALLENGE, origin: "https://purser.example", rpId: "purser.example" };

const s = mdsSigner();
const good = attestationChain(AAGUID.good, { org: "Good Keys" });
const other = attestationChain(AAGUID.good, { org: "Not Listed" }); // same AAGUID, a root MDS does not list
const revoked = attestationChain(AAGUID.revoked, { org: "Revoked Keys" });
const compromised = attestationChain(AAGUID.compromised, { org: "Leaky Keys" });
const blob = mdsBlob(s, {
  no: 42, nextUpdate: "2027-01-01",
  entries: [
    mdsEntryFor(AAGUID.good, [good.root]),
    mdsEntryFor(AAGUID.revoked, [revoked.root], [{ status: "FIDO_CERTIFIED_L1", effectiveDate: "2026-06-01" }, { status: "REVOKED", effectiveDate: "2026-11-20" }]),
    mdsEntryFor(AAGUID.compromised, [compromised.root], [{ status: "ATTESTATION_KEY_COMPROMISE", effectiveDate: "2026-11-25", certificate: compromised.leaf.der.toString("base64") }]),
  ],
});
const reg = (aaguid: string, chain: ReturnType<typeof attestationChain> | null) =>
  new PqAuthenticator(-49, { deviceBound: true, aaguid, ...(chain ? { attest: { x5c: chain.x5c, key: chain.leaf.key } } : {}) }).register(C);
const registrations = {
  good: reg(AAGUID.good, good),
  not_in_mds_chain: reg(AAGUID.good, other),
  revoked: reg(AAGUID.revoked, revoked),
  compromised: reg(AAGUID.compromised, compromised),
  no_attestation: reg(AAGUID.good, null),
  unknown_aaguid: reg(AAGUID.unknown, attestationChain(AAGUID.unknown, { org: "Unknown Keys" })),
};
writeFileSync(join(dir, "snapshot.jwt"), `${blob}\n`);
writeFileSync(join(dir, "root.pem"), s.root.pem);
writeFileSync(join(dir, "registrations.json"), `${JSON.stringify({ note: "Recorded registrations of software ML-DSA-65 keys that attest as packed-attestation security keys do; their keys were dropped when the snapshot was made.", challenge: C, aaguids: AAGUID, registrations }, null, 1)}\n`);
console.log("wrote snapshot.jwt, root.pem, registrations.json");
