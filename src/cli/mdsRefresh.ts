// npm run mds:refresh: fetch the FIDO Metadata Service's BLOB and its signing chain's revocation lists now, and apply
// them to this ledger's approval keys (P08-007; src/passkey/mdsFeed.ts, which the runner does daily by itself).
//   -- --blob <blob.jwt> --crl <file.crl> [--crl <file.crl> ...]   from files the owner fetched, for a runner that
//      reaches neither host: the CRLs are those each certificate of the BLOB's chain names (GlobalSign's).
// A BLOB older than the last one applied is refused. Prints the BLOB number and the keys a status change stopped (by id
// prefix); no secret.
import { readFileSync } from "node:fs";
import { openDb } from "../db/open.js";
import { ownerChannels } from "../ops/alarmNotice.js";
import { mdsFeedTick } from "../passkey/mdsFeed.js";
import { refreshMds, type MdsRefresh } from "../passkey/pqSecurityKeyLeg.js";

const args = process.argv.slice(2);
const values = (flag: string) => args.flatMap((a, i) => (a === flag && args[i + 1] ? [args[i + 1]!] : []));
const blob = values("--blob")[0];
const crls = values("--crl");
const print = (r: MdsRefresh) => console.log(JSON.stringify({ applied: r.no, previous: r.previous, next_update: r.nextUpdate, legs_revoked: r.revoked.map((c) => c.slice(0, 16)), models_stopped: r.stopped, keys_stopped: r.keys.map((k) => ({ label: k.label, key: k.credential_id.slice(0, 16), status: k.status })) }));

if (args.length && (!blob || !crls.length)) {
  console.error("usage: npm run mds:refresh   (fetches it), or -- --blob <blob.jwt> --crl <file.crl> [--crl <file.crl> ...]");
  process.exit(1);
}
try {
  if (blob) print(refreshMds(openDb(), { jws: readFileSync(blob, "utf8"), crls: crls.map((f) => new Uint8Array(readFileSync(f))), now: new Date() }));
  else {
    const fetchFn = (url: string, init: RequestInit) => fetch(url, init);
    const r = await mdsFeedTick(openDb(), { fetchFn, now: new Date(), notify: ownerChannels(process.env, fetchFn), force: true });
    if (!r.ran || !r.ok) throw new Error(r.ran ? r.error : "nothing was fetched");
    print(r.applied);
  }
} catch (e) {
  console.error(`refused: ${(e as Error).message} (no key changed)`);
  process.exit(2);
}
