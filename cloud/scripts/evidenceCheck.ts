// Checks one proof of a payment that a company took with it from Purser (GET /v1/evidence-ledger/{id}/proof), on anybody's own
// computer and without asking Purser anything. infra/azure/services/evidence.md says what it shows and what it does not.
//
//   npx tsx cloud/scripts/evidenceCheck.ts <proof.json> --ledger <name> [--fingerprint <hex>] [--company <t_...>] [--payment <P-...>]
//       [--dossier <dossier.json>] [--certificate <file.pem>] [--read-ledger]
//
//   --ledger        the name of Purser's ledger, from Purser's own page and not from the file: anybody can make a ledger
//   --fingerprint   the ledger's certificate as you noted it EARLIER, where Purser cannot reach it (certificate_sha256 in GET
//                   /v1/evidence-ledger). A ledger can be deleted and another made under its name: only this tells them apart.
//                   Without it the answer holds for the ledger that has the name today, and says so
//   --company       your company's id and
//   --payment       the payment's id, both as you noted them and not as the file or the dossier gives them: whoever made the file wrote
//                   those in it. Compared letter by letter. For a day's proof --payment takes its ref (log-...). Without one of the two
//                   the answer says that it was not compared
//   --dossier       the payment's dossier as JSON (GET /v1/engine/proposals/{id}/dossier): its terms, signature, payout and invoice
//                   have to be the ones that were written. npm run dossier checks the dossier itself. Without it nothing is compared
//                   with Purser's books, and the answer says so
//   --certificate   the ledger's certificate itself, kept from earlier; without it Microsoft's identity service is asked for it now
//   --read-ledger   asks the ledger itself, for whoever was given the role Reader in it: whether it holds the entry today, and nothing
//                   earlier for the same payment. The list is searched by the company's id and the payment's, so without --company and
//                   --payment the answer is not known: a second statement under an id a hair different has nothing before it. The token, in PURSER_EVIDENCE_TOKEN:
//                   az account get-access-token --resource https://confidential-ledger.azure.com --query accessToken -o tsv
//
// Ends with 0 for verified, 1 for not verified, 2 for not known.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import type { PaymentDossier } from "../../src/dossier/dossier.js";
import { nameOf, NotYet, paymentFacts, readEntry, refOf, type Facts } from "../node-host/azure/evidenceEntry.js";
import { certificateOf, Ledger, oneCertificateFetch, type LedgerFetch } from "../node-host/azure/evidenceLedger.js";
import { booksStep, factsStep, firstSays, Proof, receiptSteps, verdictOf, type Step } from "../node-host/azure/evidenceProof.js";
import { fingerprint } from "../node-host/azure/evidenceReceipt.js";

export interface CheckDeps { fetch: LedgerFetch; read: (file: string) => string; say: (line: string) => void; env: Record<string, string | undefined> }
const EXIT = { verified: 0, not_verified: 1, not_known: 2 } as const, FLAGS = ["--ledger", "--fingerprint", "--company", "--payment", "--dossier", "--certificate"];

/** The dossier as the API gives it or as a file of its own, as far as it is read here. */
function dossierIn(text: string): PaymentDossier {
  const raw = JSON.parse(text) as { dossier?: unknown };
  const p = z.looseObject({ payment: z.looseObject({ proposal_id: z.string() }), terms: z.looseObject({ terms: z.record(z.string(), z.unknown()), sha256: z.string() }), approvals: z.array(z.looseObject({ passkeys: z.array(z.looseObject({})) })), signature: z.looseObject({ verifies: z.boolean() }), checks: z.looseObject({ invoices: z.array(z.looseObject({ doc_sha256: z.string() })) }), rail: z.looseObject({ transfers: z.array(z.looseObject({ request_id: z.string() })) }) }).parse(raw.dossier ?? raw);
  return p as unknown as PaymentDossier;
}

/** What the file is about, from the facts it is held to. */
const about = (f: Facts): string => nameOf(f) + (f.schema === "purser.evidence-payment/v1" ? `, over the terms with SHA-256 ${f.terms_sha256}` : "");

export async function main(args: string[], d: CheckDeps): Promise<number> {
  // The file may come from anybody: nothing in it moves the cursor or begins a line of its own.
  const say = (line: string): void => { d.say(line.replace(/[^\x20-\x7e]/g, "?")); };
  const flag = (n: string): string | null => { const i = args.indexOf(n); return i < 0 ? null : args[i + 1] ?? null; };
  // One that is misspelled or has nothing behind it would leave a comparison out without a word.
  const wrong = args.find((a, i) => a.startsWith("--") && a !== "--read-ledger" && (!FLAGS.includes(a) || (args[i + 1] ?? "--").startsWith("--")));
  if (wrong !== undefined) { say(FLAGS.includes(wrong) ? `${wrong} has nothing behind it` : `${wrong} is not known here`); return 2; }
  const twice = FLAGS.find((n) => args.indexOf(n) !== args.lastIndexOf(n));
  if (twice !== undefined) { say(`${twice} is there twice: only one of the two would be compared`); return 2; }
  const file = args.find((a, i) => !a.startsWith("--") && !FLAGS.includes(args[i - 1] ?? ""));
  const company = flag("--company"), payment = flag("--payment"), unnamed = [...(company === null ? ["the company (--company)"] : []), ...(payment === null ? ["the payment (--payment)"] : [])];
  let named: string | null = null, another = false;
  const end = (steps: Step[]): number => {
    const v = verdictOf(steps);
    for (const s of steps) say(`  ${s.ok === null ? "?" : s.ok ? "+" : "-"} ${s.says}`);
    say(v === "verified" ? "verified" : v === "not_verified" ? "NOT VERIFIED" : "NOT KNOWN: something could not be asked or was not given");
    if (v !== "verified") return EXIT[v];
    say("It does not show that the payment was right, that a bank moved money, or when it was.");
    if (unnamed.length) say(`It was NOT compared with ${unnamed.join(" and ")} you mean: this holds for the exact ids in the first line, which whoever made the file wrote in it. Compare them letter by letter with the ones you noted.`);
    if (flag("--dossier") === null) say("It was NOT compared with a dossier: what Purser's books say of it today was not looked at (--dossier).");
    if (!args.includes("--read-ledger")) say("The ledger was not asked whether another entry about the same one came earlier (--read-ledger).");
    if (another) say("The ledger that has this name today has another certificate than the one you noted: it was built up again after a disaster, or it is not the same ledger any more.");
    if (named !== null) say(`This is the certificate Microsoft names today, ${named}. A ledger can be deleted and another made under its name: compare it with the one you noted earlier, outside Purser (--fingerprint).`);
    return EXIT[v];
  };
  if (!file) { say("give the file of a proof: evidenceCheck.ts <proof.json> --ledger <name>"); return 2; }
  const noted = flag("--fingerprint")?.replaceAll(":", "").toLowerCase() ?? null;
  if (noted !== null && !/^[0-9a-f]{64}$/.test(noted)) { say("--fingerprint is no SHA-256 of a certificate: 64 letters and digits"); return 2; }
  let text: string;
  try { text = d.read(file); } catch { say(`${file} cannot be read`); return 2; }
  let raw: unknown = null;
  try { raw = JSON.parse(text); } catch { /* no proof, below */ }
  const parsed = Proof.safeParse(raw);
  if (!parsed.success) return end([{ what: "receipt", ok: false, says: "this is no proof of Purser's: it has another form, or was changed" }]);
  const p = parsed.data, ledger = flag("--ledger"), steps: Step[] = [];
  for (const [what, mine, its] of [["company", company, p.facts.company], ["payment", payment, refOf(p.facts)]] as const) {
    // Quoted: a space at an end is a difference too.
    if (mine !== null) steps.push({ what: "named", ok: mine === its, says: mine === its ? `it is about the ${what} you named, "${mine}"` : `it is about the ${what} "${its}", not about "${mine}", which you named` });
  }
  steps.push(factsStep(p));
  say(`This file is about ${about(p.facts)}.`);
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

  let certificate: string | null = null, whose = "whose certificate you gave";
  const pem = flag("--certificate");
  try { certificate = pem !== null ? d.read(pem) : await certificateOf(p.ledger, d.fetch); } catch { /* not known, below */ }
  if (pem === null) { whose = "that Microsoft names now"; if (noted === null && certificate !== null) named = fingerprint(certificate); }
  if (noted !== null) {
    // The one in the file is as good as any, once it is the one that was noted: a proof kept from before a disaster still holds.
    const is = (c: string | null): boolean => c !== null && fingerprint(c) === noted;
    if (is(certificate) || is(p.certificate)) { whose = is(certificate) ? `${whose}, with the certificate you noted` : "whose certificate you noted"; another = certificate !== null && !is(certificate); certificate = is(certificate) ? certificate : p.certificate; }
    else if (certificate !== null) steps.push({ what: "ledger_certificate", ok: false, says: `the ledger's certificate is ${fingerprint(certificate) ?? "none that can be read"}, not the one you noted: it is another ledger under this name, or this one built up again after a disaster` });
  }
  steps.push(...receiptSteps(p, certificate, "the ledger's certificate could not be read or asked of Microsoft", whose));

  if (args.includes("--read-ledger")) {
    const token = d.env.PURSER_EVIDENCE_TOKEN?.trim();
    let step: Step = { what: "ledger_now", ok: null, says: token ? "the ledger did not answer, or does not let this person read" : "PURSER_EVIDENCE_TOKEN is not set, so the ledger was not asked" };
    if (token && certificate !== null) {
      try {
        const list = await new Ledger({ name: p.ledger, token: { get: async () => token, forget: () => undefined }, fetch: d.fetch }, certificate).list(null);
        const first = list?.find((e) => readEntry(e.contents)?.id === p.entry.id), ok = first?.transaction === p.receipt.transactionId && readEntry(first.contents)?.sha256 === p.entry.sha256;
        // The list is searched by the ids in the file. That nothing came before it says something only when they are the ones that are meant.
        if (ok && unnamed.length) step = { what: "ledger_now", ok: null, says: `the ledger holds it today, and whether anything came earlier for ${unnamed.join(" and ")} you mean is not known: the ledger is searched by both ids, and only the file's own were given` };
        else step = { what: "ledger_now", ok, says: ok ? firstSays(p.facts) : first ? `the ledger's first entry for this one is another (transaction ${first.transaction})` : "the ledger does not hold it" };
      } catch { /* not known */ }
    }
    steps.push(step);
  }
  return end(steps);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(await main(process.argv.slice(2), { fetch: oneCertificateFetch(), read: (f) => readFileSync(f, "utf8"), say: (s) => { process.stdout.write(`${s}\n`); }, env: process.env }));
}
