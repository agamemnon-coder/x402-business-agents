// npm run approve -- <proposal> [<first 8 hex of its hash> --reject] [--note "..."]
// Shows who a proposal pays, how much and on which account, from its exact terms, and rejects it with --reject and the
// first 8 hex of its hash. It never approves (22 December): only a passkey does (Face ID), and the runner (npm run relay)
// runs what it approved. --reject on an approved payment its executor blocked (the dashboard's BLOCKED_NEEDS_REVIEW)
// closes it: nothing is paid.

import { openDb } from "../db/open.js";
import { closeBlocked, decide, type ProposalRow } from "../policy/approvals.js";
import { isBlocked } from "../policy/blocked.js";
import { factsLines } from "../policy/termsFacts.js";
import { PASSKEY_ONLY } from "../policy/typedApproval.js";

const args = process.argv.slice(2);
const noteAt = args.indexOf("--note");
const note = noteAt >= 0 ? args[noteAt + 1] : undefined;
const [proposalId, prefix] = args.filter((a, i) => !a.startsWith("--") && !(noteAt >= 0 && i === noteAt + 1));
if (!proposalId) {
  console.error(`usage: npm run approve -- <proposal id> <first 8 hex of its sha256> --reject [--note text]\nThis command only rejects. ${PASSKEY_ONLY}`);
  process.exit(2);
}
const db = openDb();
const p = db.prepare("SELECT * FROM proposals WHERE proposal_id = ?").get(proposalId) as ProposalRow | undefined;
if (!p) {
  console.error(`no proposal ${proposalId}`);
  process.exit(1);
}
let terms: unknown = null;
try { terms = JSON.parse(p.terms_json); } catch { console.log("           the stored terms cannot be read"); }
console.log(`${p.proposal_id}  ${p.kind}  ${p.status}  sha256 ${p.terms_sha256}`);
for (const line of factsLines(terms)) console.log(`           ${line}`);
if (!args.includes("--reject")) {
  console.error(`Nothing was decided. ${PASSKEY_ONLY}\nTo reject it: npm run approve -- ${p.proposal_id} ${p.terms_sha256.slice(0, 8)} --reject`);
  process.exit(1);
}
if (!prefix) {
  console.error(`Nothing was decided. Type the first 8 hex characters of the sha256 to reject it: npm run approve -- ${p.proposal_id} <first 8 hex> --reject`);
  process.exit(2);
}
const approver = process.env.KIT11_APPROVER ?? "max";
if (isBlocked(db, p.proposal_id)) {
  closeBlocked(db, p.proposal_id, prefix, approver);
  console.log(`${p.proposal_id} closed after it was blocked at execution; nothing was paid`);
} else {
  console.log(`${p.proposal_id} ${decide(db, { proposalId: p.proposal_id, decision: "REJECTED", typedPrefix: prefix, approver, method: "cli", note })}`);
}
