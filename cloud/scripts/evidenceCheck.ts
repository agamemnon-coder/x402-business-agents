// Checks one proof of a payment that a company took with it from Purser (GET /v1/evidence-ledger/{id}/proof), on anybody's own
// computer and without asking Purser anything. infra/azure/services/evidence.md says what it shows and what it does not.
//
//   npx tsx cloud/scripts/evidenceCheck.ts <proof.json> --ledger <name> [--dossier <dossier.json>] [--certificate <file.pem>] [--read-ledger]
//
//   --ledger        the name of Purser's ledger, from Purser's own page and not from the file: anybody can make a ledger
//   --dossier       the payment's dossier as JSON (GET /v1/engine/proposals/{id}/dossier): its terms, signature, payout and invoice
//                   have to be the ones that were written. npm run dossier checks the dossier itself
//   --certificate   the ledger's certificate, fetched earlier; without it Microsoft's identity service is asked for it now
//   --read-ledger   asks the ledger itself, for whoever was given the role Reader in it: whether it holds the entry today, and nothing
//                   earlier for the same payment. The token, in PURSER_EVIDENCE_TOKEN:
//                   az account get-access-token --resource https://confidential-ledger.azure.com --query accessToken -o tsv
//
// Ends with 0 for verified, 1 for not verified, 2 for not known.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import type { PaymentDossier } from "../../src/dossier/dossier.js";
import { NotYet, paymentFacts, readEntry, type Facts } from "../node-host/azure/evidenceEntry.js";
import { certificateOf, Ledger, oneCertificateFetch, type LedgerFetch } from "../node-host/azure/evidenceLedger.js";
import { booksStep, factsStep, Proof, receiptSteps, verdictOf, type Step } from "../node-host/azure/evidenceProof.js";

export interface CheckDeps { fetch: LedgerFetch; read: (file: string) => string; say: (line: string) => void; env: Record<string, string | undefined> }
const EXIT = { verified: 0, not_verified: 1, not_known: 2 } as const, FLAGS = ["--ledger", "--dossier", "--certificate"];

/** The dossier as the API gives it or as a file of its own, as far as it is read here. */
function dossierIn(text: string): PaymentDossier {
  const raw = JSON.parse(text) as { dossier?: unknown };
  const p = z.looseObject({ payment: z.looseObject({ proposal_id: z.string() }), terms: z.looseObject({ terms: z.record(z.string(), z.unknown()), sha256: z.string() }), approvals: z.array(z.looseObject({ passkeys: z.array(z.looseObject({})) })), signature: z.looseObject({ verifies: z.boolean() }), checks: z.looseObject({ invoices: z.array(z.looseObject({ doc_sha256: z.string() })) }), rail: z.looseObject({ transfers: z.array(z.looseObject({ request_id: z.string() })) }) }).parse(raw.dossier ?? raw);
  return p as unknown as PaymentDossier;
}

export async function main(args: string[], d: CheckDeps): Promise<number> {
  const flag = (n: string): string | null => { const i = args.indexOf(n); return i < 0 ? null : args[i + 1] ?? null; };
  const file = args.find((a, i) => !a.startsWith("--") && !FLAGS.includes(args[i - 1] ?? ""));
  const end = (steps: Step[]): number => {
    const v = verdictOf(steps);
    for (const s of steps) d.say(`  ${s.ok === null ? "?" : s.ok ? "+" : "-"} ${s.says}`);
    d.say(v === "verified" ? "verified" : v === "not_verified" ? "NOT VERIFIED" : "NOT KNOWN: something could not be asked or was not given");
    if (v === "verified") d.say(args.includes("--read-ledger") ? "It does not show that the payment was right, that a bank moved money, or when it was." : "It does not show that the payment was right, that a bank moved money, when it was, or that the ledger holds no other entry about it that came earlier (--read-ledger does).");
    return EXIT[v];
  };
  if (!file) { d.say("give the file of a proof: evidenceCheck.ts <proof.json> --ledger <name>"); return 2; }
  let text: string;
  try { text = d.read(file); } catch { d.say(`${file} cannot be read`); return 2; }
  let raw: unknown = null;
  try { raw = JSON.parse(text); } catch { /* no proof, below */ }
  const parsed = Proof.safeParse(raw);
  if (!parsed.success) return end([{ what: "receipt", ok: false, says: "this is no proof of Purser's: it has another form, or was changed" }]);
  const p = parsed.data, ledger = flag("--ledger"), steps: Step[] = [factsStep(p)];
  if (ledger === null) steps.push({ what: "ledger_certificate", ok: null, says: `whose ledger it is was not said: the file names ${p.ledger}, and anybody can make one (--ledger)` });
  else if (ledger !== p.ledger) steps.push({ what: "ledger_certificate", ok: false, says: `it is from the ledger ${p.ledger}, not from ${ledger}` });

  const dossier = flag("--dossier");
  if (dossier !== null) {
    let now: Facts | null = null, why = "";
    try {
      const doc = dossierIn(d.read(dossier));
      // What was signed elsewhere (a batch, a limit) is in that one's dossier, which this file does not hold.
      if (doc.signature.signed_in) why = `the dossier says it was signed in ${doc.signature.signed_in}: that one's signature is not in it`;
      else now = paymentFacts(p.facts.company, doc, null, p.facts.schema === "purser.evidence-payment/v1" ? p.facts.payout.request_id : undefined);
    } catch (e) { if (e instanceof NotYet) steps.push({ what: "books", ok: false, says: `the dossier does not hold together: ${e.message}` }); else why = "the dossier cannot be read"; }
    if (now || why) steps.push(booksStep(p.facts, now, why));
  }

  let certificate: string | null = null;
  const pem = flag("--certificate");
  try { certificate = pem !== null ? d.read(pem) : await certificateOf(p.ledger, d.fetch); } catch { /* not known, below */ }
  steps.push(...receiptSteps(p, certificate, "the ledger's certificate could not be read or asked of Microsoft"));

  if (args.includes("--read-ledger")) {
    const token = d.env.PURSER_EVIDENCE_TOKEN?.trim();
    let step: Step = { what: "ledger_now", ok: null, says: token ? "the ledger did not answer, or does not let this person read" : "PURSER_EVIDENCE_TOKEN is not set, so the ledger was not asked" };
    if (token && certificate !== null) {
      try {
        const list = await new Ledger({ name: p.ledger, token: { get: async () => token, forget: () => undefined }, fetch: d.fetch }, certificate).list(null);
        const first = list?.find((e) => readEntry(e.contents)?.id === p.entry.id), ok = first?.transaction === p.receipt.transactionId && readEntry(first.contents)?.sha256 === p.entry.sha256;
        step = { what: "ledger_now", ok, says: ok ? "the ledger holds it today, and nothing earlier for the same one" : first ? `the ledger's first entry for this one is another (transaction ${first.transaction})` : "the ledger does not hold it" };
      } catch { /* not known */ }
    }
    steps.push(step);
  }
  return end(steps);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(await main(process.argv.slice(2), { fetch: oneCertificateFetch(), read: (f) => readFileSync(f, "utf8"), say: (s) => { process.stdout.write(`${s}\n`); }, env: process.env }));
}
