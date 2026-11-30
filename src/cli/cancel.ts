// npm run cancel -- <proposal> <first 8 hex of its hash> [--by name]
// 30 Nov (layer 4): the CFO cancels an approved payment before it runs, on the runner, after the confirmation on
// another channel showed terms they did not mean (src/policy/cooldown.ts). Only a payment that is still approved (in its
// cancel window, or not begun for another reason); a signed batch with its lines. Closed for good and audited as
// proposal.cancelled; nothing is paid on those terms. Like a rejection, it is for the person at the runner.

import { openDb } from "../db/open.js";
import { cancelApproved } from "../policy/approvals.js";
import { prefixMatches } from "../lib/terms.js";

const args = process.argv.slice(2);
const [proposalId, prefix] = args.filter((a) => !a.startsWith("--"));
const byAt = args.indexOf("--by");
if (!proposalId || !prefix) {
  console.error("usage: npm run cancel -- <proposal id> <first 8 hex of its sha256> [--by name]");
  process.exit(2);
}
const db = openDb();
const p = db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_sha256: string } | undefined;
if (!p) {
  console.error(`no proposal ${proposalId}`);
  process.exit(1);
}
if (!prefixMatches(p.terms_sha256, prefix)) {
  console.error("typed prefix does not match the terms hash; nothing changed");
  process.exit(1);
}
const by = (byAt >= 0 ? args[byAt + 1] : undefined) ?? process.env.KIT11_APPROVER ?? "max";
const out = cancelApproved(db, proposalId, { by, how: "on the runner (npm run cancel), with the terms hash typed" });
if (!out.ok) {
  console.error(out.reason);
  process.exit(1);
}
console.log(`cancelled ${out.cancelled.join(", ")}: nothing is paid on these terms; a new proposal and a new signature are needed`);
