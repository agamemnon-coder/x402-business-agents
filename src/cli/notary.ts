// npm run notary -- <command>: the company's approval notaries, on the runner (docs/security/approval-notary.md).
//
//   enrol <settings.json>            files the enrolment and notary policy for the CFO's passkey; settings.json:
//                                    { company, version, policy: { currency, max_amount, min_people, payees,
//                                      max_window_hours }, solo_limit, higher, keys: { N1, N2, N3 } } where each
//                                    notary's keys are what its console printed (npm run keys on the notary)
//   bundle <proposal id>             prints the signed bundle (the canonical terms and the CFO's assertions) to carry to
//                                    each notary's console; it holds no secret
//   adopt <bundle.json> <receipt.json>... [--url N1=https://host] ...
//                                    adopts the version with the CFO's assertions in the bundle and the notaries'
//                                    receipts. The FIRST version is adopted only once its terms_sha256 is pinned
//                                    outside the ledger: PURSER_NOTARY_GENESIS=<terms_sha256> in the runner's
//                                    environment (src/notary/policyChain.ts); a later one needs the receipts of the
//                                    online notaries of the version before it too, besides its own online notaries'.
//   url <name> <https://host | off>  where Purser reaches a notary (N3 in a recovery ceremony); not a trust anchor
//   show                             the policy on record, and whether it stands

import { readFileSync } from "node:fs";
import { openDb } from "../db/open.js";
import { defaultQuorum, notaryEnrolmentBundle, proposeNotaryEnrolment, type NotaryPolicy } from "../notary/enrolment.js";
import { adoptNotaryPolicy, notaryRequirement, policyRefusal, setNotaryUrl } from "../notary/guard.js";
import type { PinnedNotary, PolicyReceipt } from "../notary/cosignature.js";

const [cmd, ...rest] = process.argv.slice(2);
const json = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;
const fail = (m: string): never => { console.error(m); process.exit(1); };

const db = openDb();
if (cmd === "enrol" && rest[0]) {
  const s = json<{ company: string; version: string; policy: NotaryPolicy; solo_limit: string; higher: string; keys: Record<"N1" | "N2" | "N3", PinnedNotary> }>(rest[0]);
  const p = proposeNotaryEnrolment(db, { company: s.company, version: s.version, policy: s.policy, quorum: defaultQuorum(s.keys, s.solo_limit, s.higher) });
  console.log(`${p.proposal_id} filed (terms ${p.terms_sha256}): the CFO approves it with the passkey, then npm run notary -- bundle ${p.proposal_id}`);
} else if (cmd === "bundle" && rest[0]) {
  console.log(JSON.stringify(notaryEnrolmentBundle(db, rest[0])));
} else if (cmd === "adopt" && rest.length >= 2) {
  const files = rest.filter((a, i) => a !== "--url" && rest[i - 1] !== "--url");
  const urls: Record<string, string> = {};
  rest.forEach((a, i) => { if (rest[i - 1] === "--url") { const [name, url] = a.split("=", 2); if (!name || !url) fail(`--url takes NAME=https://host, not ${a}`); urls[name!] = url!; } });
  const bundle = json<{ terms: string; assertions: unknown[] }>(files[0]!);
  const receipts = files.slice(1).map((f) => json<PolicyReceipt>(f));
  try { adoptNotaryPolicy(db, { terms: bundle.terms, assertions: bundle.assertions, receipts, urls }, "cli"); } catch (e) { fail((e as Error).message); }
  console.log("the notary policy is adopted");
} else if (cmd === "url" && rest[0] && rest[1]) {
  setNotaryUrl(db, rest[0], rest[1] === "off" ? null : rest[1], "cli");
  console.log(`${rest[0]}: ${rest[1]}`);
} else if (cmd === "show") {
  const s = notaryRequirement(db);
  if (!s) { console.log("no notary policy: payments need the CFO's passkey only, as before"); process.exit(0); }
  const why = policyRefusal(s);
  console.log(JSON.stringify({ company: s.company, policy_sha256: s.policySha256, version: s.doc.version, notaries: s.doc.quorum.notaries.map((n) => ({ name: n.name, key_id: n.key_id, online: n.online, url: s.urls[n.name] ?? null })), tiers: s.doc.quorum.tiers, stands: why ?? "yes" }, null, 2));
} else {
  fail("usage: npm run notary -- enrol <settings.json> | bundle <proposal id> | adopt <bundle.json> <receipt.json>... [--url N1=https://host] | url <name> <https://host|off> | show");
}
