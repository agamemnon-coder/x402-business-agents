// npm run dispute-evidence -- <proposal, invoice, transfer or card transaction id> [--out <file>] [--reveal]
// A payment's dispute evidence pack (src/evidence/disputePack.ts, docs/evidence-for-disputes.md), read from the ledger in
// KIT11_DB and signed with the audit checkpoint key (PURSER_CHECKPOINT_KEY_FILE). It carries each agent run's intent
// commitment, never the prompt; --reveal adds the salt and the prompt as sent, for the company's owner to hand over when
// they choose. Check it with npm run verify-evidence -- <file> --trust <public key>. Test money only.
// Exit 0 when written, 1 when the payment is not found or nothing can be revealed, 2 on a usage or configuration error.

import { writeFileSync } from "node:fs";
import { CheckpointConfigError } from "../audit/checkpointer.js";
import { openDb } from "../db/open.js";
import { buildDisputePack, EvidenceRefusal, revealIntent, type DisputePack } from "../evidence/disputePack.js";

const args = process.argv.slice(2);
const at = args.indexOf("--out");
const id = args.find((a, i) => !a.startsWith("--") && (at < 0 || i !== at + 1));
if (!id || (at >= 0 && !args[at + 1])) { console.error("usage: npm run dispute-evidence -- <proposal, invoice, transfer or card transaction id> [--out <file>] [--reveal]"); process.exit(2); }
const db = openDb();
let pack: DisputePack | null = null;
try {
  pack = buildDisputePack(db, id);
  if (pack && args.includes("--reveal")) pack = revealIntent(db, pack);
} catch (e) {
  if (!(e instanceof EvidenceRefusal || e instanceof CheckpointConfigError)) throw e;
  console.error(`REFUSED  ${e.message}`);
  process.exit(/no audit checkpoint key|checkpoint key/.test(e.message) ? 2 : 1);
}
if (!pack) { console.error(`no payment ${id} in the ledger: give a proposal (P-…), an invoice (AP-…), a transfer id or a card transaction id`); process.exit(1); }
const out = args[at + 1] && at >= 0 ? args[at + 1]! : `purser-evidence-${id.replace(/[^\w-]+/g, "_").slice(0, 60)}${pack.reveal ? "-revealed" : ""}.json`;
writeFileSync(out, `${JSON.stringify(pack, null, 1)}\n`);
console.log(out);
console.log(`${pack.body.payment.payee}: ${pack.body.payment.currency} ${pack.body.payment.amount}, mandate ${pack.body.mandate.kind}, ${pack.body.checks.length} checks, ${pack.body.intent.length} intent commitment(s)${pack.reveal ? `, ${pack.reveal.length} revealed` : ""}`);
console.log(`check it: npm run verify-evidence -- ${out} --trust ${pack.body.signer.public_key}`);
