// npm run sanctions:screen -- --company "Acme B.V." --signatory "Jan Jansen" [-- --threshold 0.88]
//
// The sanctions screening of a pilot customer and its signatory for the business identity check (docs/pilot/kyb.md):
// both names against the committed official list (docs/evidence/sanctions/, npm run sanctions:update), printed as the
// JSON the check takes (POST /v1/admin/tenants/{id}/kyb, or "kyb" when the company is made). It binds the result to
// exactly these two names (their SHA-256 as screening reads them) and to the list's version and SHA-256; Purser Cloud
// refuses it for other names, another list, a list older than seven days when screened, or after 24 hours.
// Nothing is sent anywhere: the names never leave this machine except in what you paste.

import { resolve } from "node:path";
import { installCommittedSanctionsList } from "../src/compliance/sanctions/committed.js";
import { screenName } from "../src/compliance/sanctions/screen.js";
import { KYB_SCREENING_SCHEMA, kybNamesSha256, type KybScreening } from "../src/compliance/kyb.js";

const args = process.argv.slice(2);
const opt = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const company = opt("--company"), signatory = opt("--signatory");
const threshold = Number(opt("--threshold") ?? "0.88");
if (!company || !signatory || !(threshold >= 0.5 && threshold <= 1)) {
  console.error('usage: npm run sanctions:screen -- --company "Acme B.V." --signatory "Jan Jansen" [--threshold 0.88]');
  process.exit(2);
}
const list = installCommittedSanctionsList(resolve(import.meta.dirname, ".."));
if (!list) {
  console.error("refused: the committed sanctions list does not load; run npm run sanctions:update");
  process.exit(1);
}
const now = new Date();
const screened = (["company", "signatory"] as const).map((of) => ({ of, ...screenName(of === "company" ? company : signatory, threshold, now) }));
const unreadable = screened.filter((s) => s.unreadable);
const hits = screened.flatMap(({ of, hits: found }) => found.map((h) => ({ of, kind: h.kind, score: h.score, listed_name: h.listed_name, list: h.list, id: h.id })));
const out: KybScreening = {
  schema: KYB_SCREENING_SCHEMA, names_sha256: kybNamesSha256(company, signatory), list_version: list.dataset.version, list_sha256: list.sha256,
  list_updated_at: list.dataset.built_at, screened_at: now.toISOString(), threshold,
  result: hits.some((h) => h.kind === "exact") ? "exact" : hits.length || unreadable.length ? "potential" : "clear", hits: hits.slice(0, 20),
};
console.log(JSON.stringify(out, null, 2));
if (out.result === "exact") console.error("EXACT HIT: this company or signatory is on the official list; no pilot. Purser Cloud refuses this record.");
for (const u of unreadable) console.error(`NOT COMPARED: the ${u.of}'s name could not be read (${u.unreadable}); a person checks it by hand and says so in potential_hit_review.`);
if (out.result === "potential" && hits.length) console.error("POTENTIAL HIT: check the listed names and ids above; if it is not the listed party, say why in potential_hit_review.");
