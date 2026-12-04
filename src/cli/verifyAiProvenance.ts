// npm run verify-ai-provenance -- <proposal id>                       (the runner's ledger: KIT11_DB, or the default)
// npm run verify-ai-provenance -- --bundle purser-proof.json [--document invoice.pdf] [--tenant <company id>]
// Checks a payment's full AI provenance (docs/security/ai-provenance.md): every AI step that shaped it (the Reader's
// reading, the Checker's decision, the Payer's proposal) has a record signed by that agent's hybrid key (Ed25519 and
// ML-DSA, both checked) of this company, naming the pinned model and template, the stored document's hash as input, in
// the company's provenance chain and the audit chain. From a proof bundle, what the file cannot hold (the document,
// unless given; the whole chain; the audit rows) is printed NOT CHECKED, never as a pass; the bundle's own signature is
// npm run verify-bundle's. Provenance proves what ran, not that the output was right: code's checks decided.
// Exit 0 when every check passes and all were made, 1 otherwise.

import { readFileSync } from "node:fs";
import { openDb } from "../db/open.js";
import type { AiProvenanceBundle } from "../provenance/aiRecords.js";
import { verifyBundleAiProvenance, verifyPaymentAiProvenance, type ProvenanceVerdict } from "../provenance/aiVerify.js";

const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] ?? "" : null; };
const bundleFile = opt("--bundle"), documentFile = opt("--document"), tenant = opt("--tenant");
const proposal = args.find((a, i) => !a.startsWith("--") && !["--bundle", "--document", "--tenant"].includes(args[i - 1] ?? ""));
const usage = "usage: npm run verify-ai-provenance -- <proposal id> | --bundle <proof bundle> [--document <file>] [--tenant <company id>]";

let verdict: ProvenanceVerdict, what: string;
if (bundleFile) {
  let b: { ai_provenance?: AiProvenanceBundle };
  try { b = JSON.parse(readFileSync(bundleFile, "utf8")) as { ai_provenance?: AiProvenanceBundle }; } catch (e) { console.error(`cannot read ${bundleFile} as JSON: ${(e as Error).message}`); process.exit(1); }
  if (!b.ai_provenance) { console.error(`${bundleFile} carries no AI provenance (ai_provenance): its payment paid no inbox invoice, or it was made before 4 Dec 2026`); process.exit(1); }
  verdict = verifyBundleAiProvenance(b.ai_provenance, { ...(documentFile ? { document: new Uint8Array(readFileSync(documentFile)) } : {}), ...(tenant ? { tenant } : {}) });
  what = bundleFile;
} else if (proposal) {
  verdict = verifyPaymentAiProvenance(openDb(), proposal);
  what = proposal;
} else { console.error(usage); process.exit(1); }

for (const c of verdict.checks) console.log(`${c.unchecked ? "NOT CHECKED" : c.ok ? "pass" : "FAIL"}  ${c.step.padEnd(12)} ${c.code ? `${c.code}: ` : ""}${c.detail}`);
console.log(verdict.ok && verdict.complete ? `\nVALID: the AI provenance of ${what}. It proves which agent, model, template and input produced each step; it does not make an output right: code's checks decided.`
  : verdict.ok ? `\nNOT FULLY CHECKED: ${what}` : `\nNOT VALID: ${what} (${[...new Set(verdict.checks.filter((c) => !c.ok).map((c) => c.code))].join(", ")})`);
process.exit(verdict.ok && verdict.complete ? 0 : 1);
