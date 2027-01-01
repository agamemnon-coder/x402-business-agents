// npm run bank-file -- <proposal> [out file]: an approved bank_file_payment as one SEPA credit transfer file
// (pain.001.001.09), made only through the execution guard (the terms hash, the CFO's passkey signature, the window, the
// payee check, no other payout of the bill: src/payouts/bankFile.ts). Asked again, the same file. Ledger: KIT11_DB.
// npm run bank-file -- plan <invoice> <match|close_match|no_match|not_checked> <provider ref>: files the invoice as a
// bank_file_payment for the CFO's passkey, with the payee check you made (Purser has no Verification of Payee provider).
// Test money only: no bank is called; the file is for the company's own bank, which this repository never reaches.
import { writeFileSync } from "node:fs";
import { openDb } from "../db/open.js";
import { batchesFor } from "../executors/index.js";
import { PAYEE_CHECK_RESULTS, type PayeeCheckResult } from "../lib/terms.js";
import { fileReadRefusal, fileWarning } from "../payouts/ownBank.js";
import { loadRunnerSealKey } from "../passkey/sealKeyFile.js";
import { executeBankFile, proposeBankFilePayment } from "../payouts/bankFile.js";

const args = process.argv.slice(2);
const usage = () => {
  console.error("usage: npm run bank-file -- <proposal> [out file]\n       npm run bank-file -- plan <invoice> <match|close_match|no_match|not_checked> <provider ref>");
  process.exit(2);
};
if (args[0] === "plan") {
  const [, invoice, result, ref] = args;
  if (!invoice || !result || !ref || !(PAYEE_CHECK_RESULTS as readonly string[]).includes(result)) usage();
  const now = new Date();
  const out = proposeBankFilePayment(openDb(), { invoiceNo: invoice!, payeeCheck: { result: result as PayeeCheckResult, checked_at: now.toISOString().replace(/\.\d{3}Z$/, "Z"), provider_ref: ref! } }, now);
  if (out.kind === "refused") { console.error(`not planned: ${out.reason}`); process.exit(1); }
  console.log(`${out.proposal.proposal_id}: ${out.terms.vendor} EUR ${out.terms.amount} by bank file, terms_sha256 ${out.proposal.terms_sha256}; waits for the CFO's passkey`);
} else {
  const [proposal, file] = args;
  if (!proposal) usage();
  try {
    loadRunnerSealKey(); // the guard reads the seal of the passkey that signed it, as in npm run relay
    const db = openDb(), f = await executeBankFile(db, proposal!, new Date(), null, () => batchesFor(undefined));
    // Handed out before: not again once the bank's statement shows it, as in Purser Cloud (src/payouts/ownBank.ts).
    const why = f.again ? fileReadRefusal(db, proposal!) : null;
    if (why) throw new Error(why);
    const warning = fileWarning(db, proposal!);
    if (warning) console.error(`warning: ${warning}`);
    if (file) {
      writeFileSync(file, f.xml);
      console.log(`${file}: ${f.msg_id}, sha256 ${f.xml_sha256}${f.again ? " (filed before: the same file)" : ""}`);
    } else process.stdout.write(f.xml);
  } catch (e) {
    console.error(`refused: ${(e as Error).message}`);
    process.exit(1);
  }
}
