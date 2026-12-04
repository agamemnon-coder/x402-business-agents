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
//   url <name> <https://host | off>  where Purser reaches a notary (N3 in a recovery ceremony, a partner); not a trust anchor
//   show                             the policy on record, and whether it stands
//
// Partner notaries (docs/security/partner-notaries.md):
//   partner-enrol <partner.json>     files a partner's minimal enrolment for the CFO's passkey; partner.json:
//                                    { name, key_id, version, tenant? (kept from version 1), currency, thresholds,
//                                      min_people, max_window_hours }
//   partner-bundle <proposal id>     prints the signed minimal bundle to hand the partner (no secret, no payee, no amount)
//   enrol <settings.json>            with "partners": { cooling_off_hours, tiers, notaries: [{ bundle, operator, keys,
//                                    status? }] } registers (or, status "revoked", revokes) partners in a new version;
//                                    adopt it with the owner notaries' receipts and each active partner's receipt
//   keylog [key id]                  the notary-key log (RFC 9162) of the chain: its root and entries, or one key's
//                                    inclusion proof (hand it to that key's operator)
//   link-keys                        Purser's public link keys from PURSER_NOTARY_LINK_SEED (each notary's
//                                    NOTARY_LINK_PURSER_KEYS) and the notaries PURSER_NOTARY_LINK_PINS pins
//                                    (src/notary/linkSetup.ts); no secret is printed

import { readFileSync } from "node:fs";
import { openDb } from "../db/open.js";
import { defaultQuorum, notaryEnrolmentBundle, partnerEnrolmentBundle, partnerEntryOf, proposeNotaryEnrolment, proposePartnerEnrolment, type NotaryPolicy, type Quorum } from "../notary/enrolment.js";
import { adoptNotaryPolicy, notaryRequirement, PARTNER_LIVENESS, policyRefusal, setNotaryUrl } from "../notary/guard.js";
import { notaryKeyProof, type PartnerReceipt, type PartnerTier } from "../notary/partners.js";
import type { PinnedNotary, PolicyReceipt } from "../notary/cosignature.js";

type PartnerSettings = { cooling_off_hours: string; tiers: PartnerTier[]; notaries: { bundle: string; operator: string; keys: PinnedNotary; status?: "active" | "revoked" }[] };

const [cmd, ...rest] = process.argv.slice(2);
const json = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;
const fail = (m: string): never => { console.error(m); process.exit(1); };

const db = openDb();
if (cmd === "enrol" && rest[0]) {
  const s = json<{ company: string; version: string; policy: NotaryPolicy; solo_limit: string; higher: string; keys: Record<"N1" | "N2" | "N3", PinnedNotary>; partners?: PartnerSettings }>(rest[0]);
  const quorum: Quorum = defaultQuorum(s.keys, s.solo_limit, s.higher);
  if (s.partners) {
    quorum.partners = {
      cooling_off_hours: s.partners.cooling_off_hours,
      tiers: s.partners.tiers,
      notaries: s.partners.notaries.map((n) => ({ ...partnerEntryOf(json<{ terms: string; terms_sha256: string }>(n.bundle), { operator: n.operator, ...n.keys }), status: n.status ?? "active" })),
    };
  }
  const p = proposeNotaryEnrolment(db, { company: s.company, version: s.version, policy: s.policy, quorum });
  console.log(`${p.proposal_id} filed (terms ${p.terms_sha256}): the CFO approves it with the passkey, then npm run notary -- bundle ${p.proposal_id}`);
} else if (cmd === "bundle" && rest[0]) {
  console.log(JSON.stringify(notaryEnrolmentBundle(db, rest[0])));
} else if (cmd === "adopt" && rest.length >= 2) {
  const files = rest.filter((a, i) => a !== "--url" && rest[i - 1] !== "--url");
  const urls: Record<string, string> = {};
  rest.forEach((a, i) => { if (rest[i - 1] === "--url") { const [name, url] = a.split("=", 2); if (!name || !url) fail(`--url takes NAME=https://host, not ${a}`); urls[name!] = url!; } });
  const bundle = json<{ terms: string; assertions: unknown[] }>(files[0]!);
  const receipts = files.slice(1).map((f) => json<PolicyReceipt | PartnerReceipt>(f));
  try { adoptNotaryPolicy(db, { terms: bundle.terms, assertions: bundle.assertions, receipts, urls }, "cli"); } catch (e) { fail((e as Error).message); }
  console.log("the notary policy is adopted");
} else if (cmd === "url" && rest[0] && rest[1]) {
  setNotaryUrl(db, rest[0], rest[1] === "off" ? null : rest[1], "cli");
  console.log(`${rest[0]}: ${rest[1]}`);
} else if (cmd === "show") {
  const s = notaryRequirement(db);
  if (!s) { console.log("no notary policy: payments need the CFO's passkey only, as before"); process.exit(0); }
  const why = policyRefusal(s);
  const partners = s.doc.quorum.partners;
  console.log(JSON.stringify({
    company: s.company, policy_sha256: s.policySha256, version: s.doc.version,
    notaries: s.doc.quorum.notaries.map((n) => ({ name: n.name, key_id: n.key_id, online: n.online, url: s.urls[n.name] ?? null })), tiers: s.doc.quorum.tiers,
    ...(partners ? {
      partners: partners.notaries.map((n) => ({ name: n.name, operator: n.operator, key_id: n.key_id, status: n.status, counts_from: s.partners.find((x) => x.key_id === n.key_id)?.counts_from ?? null, url: s.urls[n.name] ?? null })),
      partner_tiers: partners.tiers.map((t) => `above ${s.doc.policy.currency} ${t.above}: ${t.k} distinct operators of ${t.from.join(", ")}`),
      partners_down: PARTNER_LIVENESS,
    } : {}),
    notary_key_log: s.keyLog ? { log: s.keyLog.log, size: s.keyLog.size, root: s.keyLog.root } : null,
    stands: why ?? "yes",
  }, null, 2));
} else if (cmd === "partner-enrol" && rest[0]) {
  const s = json<{ name: string; key_id: string; version: string; tenant?: string; currency: string; thresholds: string[]; min_people: "1" | "2"; max_window_hours: string }>(rest[0]);
  const p = proposePartnerEnrolment(db, { partner: { name: s.name, key_id: s.key_id }, version: s.version, currency: s.currency, thresholds: s.thresholds, min_people: s.min_people, max_window_hours: s.max_window_hours, ...(s.tenant ? { tenant: s.tenant } : {}) });
  console.log(`${p.proposal_id} filed (terms ${p.terms_sha256}): the CFO approves it with the passkey, then npm run notary -- partner-bundle ${p.proposal_id}`);
} else if (cmd === "partner-bundle" && rest[0]) {
  console.log(JSON.stringify(partnerEnrolmentBundle(db, rest[0])));
} else if (cmd === "keylog") {
  const s = notaryRequirement(db);
  if (!s?.keyLog) fail(`no notary policy stands: ${s?.problem ?? "none is in force"}`);
  const log = s!.keyLog!;
  if (rest[0]) {
    const proof = notaryKeyProof(log, rest[0]);
    if (!proof) fail(`${rest[0]} is not registered in the notary-key log`);
    console.log(JSON.stringify({ log: log.log, ...proof }, null, 2));
  } else console.log(JSON.stringify(log, null, 2));
} else if (cmd === "link-keys") {
  const { notaryLinkFromEnv } = await import("../notary/linkSetup.js");
  const link = notaryLinkFromEnv();
  if (!link) fail("no notary link is configured: set PURSER_NOTARY_LINK_SEED (a 0600 file of 64 hex characters) and PURSER_NOTARY_LINK_PINS");
  console.log(JSON.stringify({ NOTARY_LINK_PURSER_KEYS: link!.purser, pinned: link!.bases }, null, 2));
} else {
  fail("usage: npm run notary -- enrol <settings.json> | bundle <proposal id> | adopt <bundle.json> <receipt.json>... [--url N1=https://host] | url <name> <https://host|off> | show | partner-enrol <partner.json> | partner-bundle <proposal id> | keylog [key id] | link-keys");
}
