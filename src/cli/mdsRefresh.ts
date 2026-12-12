// npm run mds:refresh -- --blob <blob.jwt> --crl <root.crl> --crl <intermediate.crl>: apply a FIDO Metadata Service
// BLOB the owner fetched (https://mds3.fidoalliance.org/) to this ledger's post-quantum security-key legs (P08-007;
// src/passkey/pqSecurityKeyLeg.ts refreshMds). The CRLs are those of the BLOB's signing chain, from each certificate's
// CRL distribution point (GlobalSign's, for FIDO's chain); without them nothing is applied. A BLOB older than the last
// one applied is refused. Prints the BLOB number and the legs a status change revoked (by id prefix); no secret.
import { readFileSync } from "node:fs";
import { openDb } from "../db/open.js";
import { refreshMds } from "../passkey/pqSecurityKeyLeg.js";

const args = process.argv.slice(2);
const values = (flag: string) => args.flatMap((a, i) => (a === flag && args[i + 1] ? [args[i + 1]!] : []));
const blob = values("--blob")[0];
const crls = values("--crl");
if (!blob || !crls.length) {
  console.error("usage: npm run mds:refresh -- --blob <blob.jwt> --crl <file.crl> [--crl <file.crl> ...]");
  process.exit(1);
}
try {
  const r = refreshMds(openDb(), { jws: readFileSync(blob, "utf8"), crls: crls.map((f) => new Uint8Array(readFileSync(f))), now: new Date() });
  console.log(JSON.stringify({ applied: r.no, previous: r.previous, next_update: r.nextUpdate, legs_revoked: r.revoked.map((c) => c.slice(0, 16)) }));
} catch (e) {
  console.error(`refused: ${(e as Error).message}`);
  process.exit(2);
}
