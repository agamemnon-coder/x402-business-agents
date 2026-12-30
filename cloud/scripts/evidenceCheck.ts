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
//   --dossier       the payment's dossier as JSON (GET /v1/engine/proposals/{id}/dossier): that answer as it came, or the dossier alone. A
//                   file with anything beside it, a second dossier say, is not compared. Its exact terms, the passkey signatures that
//                   approved them (none, where Purser's code approved it within a limit that nobody signed: the answer says so), the ids,
//                   amount, currency and status of the payouts it lists and its invoice files are compared, and the
//                   payment at its head has to be the one in those terms. Nothing else in it is compared: npm run dossier -- --verify
//                   checks the dossier itself, and takes it alone. A day's proof has none, so it is never more than not known here
//   the token       of somebody with the role Reader in the ledger, to read its list: whether this entry is the first about that payment.
//                   az account get-access-token --resource https://confidential-ledger.azure.com --query accessToken -o tsv
//
// "Verified" takes all of them. With one missing the answer is "not known", and each line says what was compared and what was not.
// Ends with 0 for verified, 1 for not verified, 2 for not known.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { DOSSIER_FORMAT, paymentOfTerms, type PaymentDossier } from "../../src/dossier/dossier.js";
import { strictJson } from "../../src/lib/strictJson.js";
import { nameOf, NotYet, PAYMENT_ID, paymentFacts, readEntry, refOf, type Facts } from "../node-host/azure/evidenceEntry.js";
import { certificateOf, Ledger, LedgerAway, LedgerRefused, oneCertificateFetch, type LedgerFetch } from "../node-host/azure/evidenceLedger.js";
import { booksStep, factsStep, firstStep, namedStep, readProof, receiptStep, signedStep, verdictOf, verifiedSays, type Proof, type Step } from "../node-host/azure/evidenceProof.js";
import { fingerprint } from "../node-host/azure/evidenceReceipt.js";

export interface CheckDeps { fetch: LedgerFetch; read: (file: string) => string; say: (line: string) => void; env: Record<string, string | undefined> }
const EXIT = { verified: 0, not_verified: 1, not_known: 2 } as const, FLAGS = ["--fingerprint", "--company", "--payment", "--dossier"];

/** Everything a dossier has at its first level: the compiler holds this to src/dossier/dossier.ts. */
const PARTS: Record<keyof Required<PaymentDossier>, true> = { format: true, note: true, made_at: true, payment: true, terms: true, approvals: true, signature: true, policy: true, checks: true, rail: true, audit: true, verify: true, company_signature: true };

/** The one dossier in the file, as far as it is read here: as the API gives it, or alone. With anything beside it, somebody else could
 *  read another payment in the same file, so it is not read at all. */
function dossierIn(text: string): PaymentDossier {
  const raw = z.record(z.string(), z.unknown()).parse(strictJson(text)), alone = Object.keys(raw).join() === "dossier" ? z.record(z.string(), z.unknown()).parse(raw.dossier) : raw;
  const beside = Object.keys(alone).filter((k) => !Object.hasOwn(PARTS, k)).length;
  if (beside) throw new Error(`the file is no dossier alone: ${beside} of its fields ${beside === 1 ? "is" : "are"} no part of one`);
  const p = z.looseObject({ format: z.literal(DOSSIER_FORMAT), payment: z.looseObject({ proposal_id: z.string() }), terms: z.looseObject({ terms: z.record(z.string(), z.unknown()), sha256: z.string() }), approvals: z.array(z.looseObject({ passkeys: z.array(z.looseObject({})) })), signature: z.looseObject({ verifies: z.boolean() }), checks: z.looseObject({ invoices: z.array(z.looseObject({ doc_sha256: z.string() })) }), rail: z.looseObject({ transfers: z.array(z.looseObject({ transfer_id: z.string().nullable(), request_id: z.string(), amount: z.string(), currency: z.string(), status: z.string() })) }) }).parse(alone);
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
    // Its words are the file's: only an id is said again.
    const at: unknown = doc.signature.signed_in;
    if (at) return open(typeof at === "string" && PAYMENT_ID.test(at) ? `the dossier says it was signed in ${at}: that one's signature is not in it` : "the dossier says it was signed elsewhere, and not where: the place it names is no id of Purser's");
    const now = paymentFacts(f.company, doc, null, true), said = paymentOfTerms(now.kind, doc.terms.terms);
    // What a person reads first, by the derivation that wrote it, as npm run dossier asks too.
    if ((Object.keys(said) as (keyof typeof said)[]).some((k) => doc.payment[k] !== said[k])) return { what: "books", ok: false, says: "the payment at the dossier's head is not the one its terms say" };
    return booksStep(f, now, "the dossier says");
  } catch (e) {
    if (e instanceof NotYet) return { what: "books", ok: false, says: `the dossier does not bear it out: ${e.message}` };
    return open(`the dossier cannot be read${e instanceof z.ZodError || e instanceof SyntaxError || !(e instanceof Error) ? "" : `: ${e.message}`}`);
  }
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
    // Microsoft is asked whether it is still the ledger that was noted: with another certificate no connection to it comes about.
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
