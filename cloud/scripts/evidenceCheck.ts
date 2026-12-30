// Checks one proof of a payment that a company took with it from Purser (GET /v1/evidence-ledger/{id}/proof), on anybody's own
// computer and without asking Purser anything. infra/azure/services/evidence.md says whom it finds and whom it does not.
//
//   PURSER_EVIDENCE_TOKEN=... npx tsx cloud/scripts/evidenceCheck.ts <proof.json> --fingerprint <hex> --company <t_...> --payment <P-...> --dossier <dossier.json>
//
//   --fingerprint   the ledger's certificate as you noted it EARLIER, where Purser cannot reach it (certificate_sha256 in GET
//                   /v1/evidence-ledger). A ledger can be deleted and another made under its name: this tells them apart
//   --company       your company's id and
//   --payment       the payment's id, both as you noted them and not as the file or the dossier gives them. Compared letter by letter.
//                   For a day's proof --payment takes its ref (log-...)
//   --dossier       the payment's dossier as JSON (GET /v1/engine/proposals/{id}/dossier). Its exact terms, its signatures, the ids, amount,
//                   currency and status of its payout and its invoice files are compared, and nothing else in it. npm run dossier
//                   checks the dossier itself. A day's proof has none, so it is never more than not known here
//   the token       of somebody with the role Reader in the ledger, to read its list: whether this entry is the first about that payment.
//                   az account get-access-token --resource https://confidential-ledger.azure.com --query accessToken -o tsv
//
// "Verified" takes all of them. With one missing the answer is "not known", and each line says what was compared and what was not.
// Ends with 0 for verified, 1 for not verified, 2 for not known.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import type { PaymentDossier } from "../../src/dossier/dossier.js";
import { nameOf, NotYet, paymentFacts, readEntry, refOf, type Facts } from "../node-host/azure/evidenceEntry.js";
import { certificateOf, Ledger, LedgerAway, LedgerRefused, oneCertificateFetch, type LedgerFetch } from "../node-host/azure/evidenceLedger.js";
import { booksStep, factsStep, firstStep, namedStep, readProof, receiptStep, signedStep, verdictOf, verifiedSays, type Proof, type Step } from "../node-host/azure/evidenceProof.js";
import { fingerprint } from "../node-host/azure/evidenceReceipt.js";

export interface CheckDeps { fetch: LedgerFetch; read: (file: string) => string; say: (line: string) => void; env: Record<string, string | undefined> }
const EXIT = { verified: 0, not_verified: 1, not_known: 2 } as const, FLAGS = ["--fingerprint", "--company", "--payment", "--dossier"];

/** The dossier as the API gives it or as a file of its own, as far as it is read here. */
function dossierIn(text: string): PaymentDossier {
  const raw = JSON.parse(text) as { dossier?: unknown };
  const p = z.looseObject({ payment: z.looseObject({ proposal_id: z.string() }), terms: z.looseObject({ terms: z.record(z.string(), z.unknown()), sha256: z.string() }), approvals: z.array(z.looseObject({ passkeys: z.array(z.looseObject({})) })), signature: z.looseObject({ verifies: z.boolean() }), checks: z.looseObject({ invoices: z.array(z.looseObject({ doc_sha256: z.string() })) }), rail: z.looseObject({ transfers: z.array(z.looseObject({ request_id: z.string(), amount: z.string(), currency: z.string(), status: z.string() })) }) }).parse(raw.dossier ?? raw);
  return p as unknown as PaymentDossier;
}

/** The facts beside a dossier. */
function dossierStep(f: Facts, read: (() => string) | null): Step {
  const open = (says: string): Step => ({ what: "books", ok: null, says });
  if (f.schema !== "purser.evidence-payment/v1") return open("a day's proof is not compared with Purser's logs here");
  if (!read) return open("Purser's books were not compared: no dossier was given (--dossier)");
  try {
    const doc = dossierIn(read());
    // What was signed elsewhere (a batch, a limit) is in that one's dossier, which this file does not hold.
    if (doc.signature.signed_in) return open(`the dossier says it was signed in ${doc.signature.signed_in}: that one's signature is not in it`);
    return booksStep(f, paymentFacts(f.company, doc, null, f.payout.request_id), "the dossier says");
  } catch (e) { return e instanceof NotYet ? { what: "books", ok: false, says: `the dossier does not bear it out: ${e.message}` } : open("the dossier cannot be read"); }
}

/** The ledger's own list, read from the ledger with the certificate in the file, which is the noted one. */
async function listStep(p: Proof, noted: string, d: CheckDeps): Promise<Step> {
  const open = (why: string): Step => ({ what: "ledger_now", ok: null, says: `whether another entry about it came earlier is not known: ${why}` });
  const token = d.env.PURSER_EVIDENCE_TOKEN?.trim(), heard = (e: unknown): string => (e instanceof LedgerAway || e instanceof LedgerRefused ? e.message : "the ledger could not be asked");
  if (!token) return open("PURSER_EVIDENCE_TOKEN is not set, so the ledger was not asked");
  try {
    const list = await new Ledger({ name: p.ledger, token: { get: async () => token, forget: () => undefined }, fetch: d.fetch }, p.certificate).list(null);
    const first = list?.find((e) => readEntry(e.contents)?.id === p.entry.id);
    return firstStep(p, p.receipt.transactionId, first ? { sha256: readEntry(first.contents)!.sha256, tx: first.transaction } : null);
  } catch (e) {
    // It answered, and said no. Without an answer, Microsoft is asked whether it is still the ledger that was noted.
    if (!(e instanceof LedgerAway) || e.status) return open(heard(e));
    try {
      const today = fingerprint(await certificateOf(p.ledger, d.fetch));
      return open(today === noted ? heard(e) : `the ledger ${p.ledger} has another certificate today (${today ?? ""}) than the one you noted. Microsoft built it up again after a disaster, or another ledger was put in its place`);
    } catch (x) { return open(`${heard(e)}, and ${heard(x)}`); }
  }
}

export async function main(args: string[], d: CheckDeps): Promise<number> {
  // The file may come from anybody: nothing in it moves the cursor or begins a line of its own.
  const say = (line: string): void => { d.say(line.replace(/[^\x20-\x7e]/g, "?")); };
  const flag = (n: string): string | null => { const i = args.indexOf(n); return i < 0 ? null : args[i + 1] ?? null; };
  const stop = (why: string): number => { say(why); return EXIT.not_known; };
  // One that is misspelled, or there twice, is said before anything is compared.
  const wrong = args.find((a, i) => a.startsWith("--") && (!FLAGS.includes(a) || (args[i + 1] ?? "--").startsWith("--")));
  if (wrong !== undefined) return stop(FLAGS.includes(wrong) ? `${wrong} has nothing behind it` : `${wrong} is not known here`);
  const twice = FLAGS.find((n) => args.indexOf(n) !== args.lastIndexOf(n));
  if (twice !== undefined) return stop(`${twice} is there twice: only one of the two would be compared`);
  const files = args.filter((a, i) => !a.startsWith("--") && !FLAGS.includes(args[i - 1] ?? "")), [file] = files;
  if (file === undefined || files.length > 1) return stop("give the file of one proof: evidenceCheck.ts <proof.json> --fingerprint ... --company ... --payment ... --dossier ...");
  const noted = flag("--fingerprint")?.replaceAll(":", "").toLowerCase() ?? null, dossier = flag("--dossier");
  if (noted !== null && !/^[0-9a-f]{64}$/.test(noted)) return stop("--fingerprint is no SHA-256 of a certificate: 64 letters and digits");
  let text: string;
  try { text = d.read(file); } catch { return stop(`${file} cannot be read`); }
  const p = readProof(text);
  if (!p) { say("NOT VERIFIED: this is no proof of Purser's: it has another form, or was changed"); return EXIT.not_verified; }

  say(`This file is about ${nameOf(p.facts)}.`);
  const its = fingerprint(p.certificate)!, steps: Step[] = [
    namedStep("company", flag("--company"), p.facts.company, "--company"), namedStep("payment", flag("--payment"), refOf(p.facts), "--payment"),
    factsStep(p), dossierStep(p.facts, dossier === null ? null : () => d.read(dossier)), receiptStep(p),
  ];
  if (noted === null) steps.push({ what: "ledger_certificate", ok: null, says: `whose ledger it is is not known: you gave no certificate that you noted earlier (--fingerprint), and anybody can make a ledger. The file's own is ${its}` });
  else if (its !== noted) steps.push({ what: "ledger_certificate", ok: false, says: `the file's certificate is ${its}, not the one you noted: it is from another ledger, or from this one after Microsoft built it up again in a disaster` });
  else steps.push(signedStep(p.receipt, p.certificate, "you noted"), await listStep(p, noted, d));
  for (const s of steps) say(`  ${s.ok === null ? "?" : s.ok ? "+" : "-"} ${s.says}`);
  const v = verdictOf(steps);
  say(v === "verified" ? verifiedSays(p.facts, { ledger: p.ledger, certificate: p.certificate, books: "the dossier has", noted: "you noted" }) : v === "not_verified" ? "NOT VERIFIED" : "NOT KNOWN: something could not be asked or was not given");
  return EXIT[v];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(await main(process.argv.slice(2), { fetch: oneCertificateFetch(), read: (f) => readFileSync(f, "utf8"), say: (s) => { process.stdout.write(`${s}\n`); }, env: process.env }));
}
