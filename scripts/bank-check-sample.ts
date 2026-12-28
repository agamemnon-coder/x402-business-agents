// npm run bank-check:sample: writes the example of the bank's own check (docs/bank-check/), which /bank-check shows and
// `npm run bank-check` reads. The payment is made by Purser's own path in a ledger in memory: proposed, signed by a
// software passkey, and written as a file by the execution guard (src/payouts/bankFile.ts). The passkey's private half is
// thrown away with the process. Published test IBANs only. Run it again only on purpose: every run makes a new key.
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CARD_FORMAT, PROOF_FORMAT, type BankCard, type BankProof, type ProofSignature } from "../src/bankcheck/check.js";
import { openDb } from "../src/db/open.js";
import { ibanSha } from "../src/lib/ibanSha.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../src/passkey/ledger.js";
import { processAssertion, processRegistration, type InboxItem } from "../src/passkey/process.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { executeBankFile, proposeBankFilePayment } from "../src/payouts/bankFile.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";

const RP = "purser.example", ORIGIN = `https://${RP}`;
/** The bank's clock in the example: ten minutes after the request, ten before the signature runs out. */
export const BANK_SAMPLE = { signedAt: "2026-12-02T10:00:00.000Z", now: "2026-12-02T10:10:00.000Z", otherIban: "DE75512108001245126199" };
const NAMES = { company: "Northwind Outdoor B.V.", iban: "NL91ABNA0417164300", bic: "ABNANL2A", payee: "Bergtex Textil GmbH", payeeIban: "DE89370400440532013000", payeeBic: "COBADEFFXXX" };

/** The bill behind the payment (docs/bank-check/invoice.txt): the signed terms name it by the SHA-256 of these bytes. */
export const SAMPLE_INVOICE = `SAMPLE INVOICE, NOT A REAL BILL. TEST MONEY ONLY.

${NAMES.payee}
Invoice BTX-2026-12
Invoice date: 26 November 2026
To be paid by: 10 December 2026

To: ${NAMES.company}

Softshell fabric, 200 m at EUR 9.25          EUR 1850.00
VAT: reverse charge                          EUR    0.00
Total to pay                                 EUR 1850.00

IBAN: ${NAMES.payeeIban}
BIC: ${NAMES.payeeBic}
Reference: BTX-2026-12
`;

/** One passkey signature as the proof carries it: no public key, since the bank has its own copy. */
export function signatureOf(phone: FakeAuthenticator, challenge: string, o: { rpId?: string; origin?: string; userVerified?: boolean } = {}): ProofSignature {
  const { response: r } = phone.sign({ challenge, rpId: o.rpId ?? RP, origin: o.origin ?? ORIGIN, userVerified: o.userVerified, counter: 1 });
  return { credential_id: phone.credentialId, algorithm: "ES256", assertion: { authenticatorData: r.authenticatorData, clientDataJSON: r.clientDataJSON, signature: r.signature } };
}

export async function makeBankSample(): Promise<{ xml: string; proof: BankProof; card: BankCard; phone: FakeAuthenticator; now: string }> {
  const at = new Date(BANK_SAMPLE.signedAt), db = openDb(":memory:"), phone = new FakeAuthenticator();
  const set = (k: string, v: string) => db.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)").run(k, v, BANK_SAMPLE.signedAt);
  set("bank_file.debtor_name", NAMES.company); set("bank_file.debtor_iban", NAMES.iban); set("bank_file.debtor_bic", NAMES.bic);
  set("approval.confirmation", "opted_out");
  db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben-1', ?, ?, ?, ?, 'EUR', 'LOCAL')").run(NAMES.payee, NAMES.payeeIban.slice(-4), ibanSha(NAMES.payeeIban), NAMES.payeeBic);
  const inv = { invoice_no: "BTX-2026-12", vendor: NAMES.payee, amount: "1850.00", currency: "EUR", due_date: "2026-12-10", iban: NAMES.payeeIban, bic: NAMES.payeeBic, reference: "BTX-2026-12" };
  db.prepare("INSERT INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, beneficiary_id, doc_sha256, extracted_json, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'ben-1', ?, ?, 'RECEIVED')")
    .run(inv.invoice_no, inv.vendor, inv.amount, inv.currency, inv.due_date, ibanSha(inv.iban), inv.bic, createHash("sha256").update(SAMPLE_INVOICE).digest("hex"), JSON.stringify(inv));
  let n = 0;
  const item = (kind: InboxItem["kind"], body: unknown, proposal: string | null = null): InboxItem => ({ ticket: `t-${++n}`, kind, proposal_id: proposal, body: JSON.stringify(body), received_at: BANK_SAMPLE.signedAt });
  const { window, code } = openEnrolment(db, { rpId: RP, origin: ORIGIN }, at);
  await processRegistration(db, item("registration", { code, credential: phone.register({ challenge: window.challenge, origin: ORIGIN, rpId: RP }) }), { label: "finance" }, at);
  confirmPasskey(db, fingerprintOf(phone.spkiSha256), at);

  const p = proposeBankFilePayment(db, { invoiceNo: inv.invoice_no, payeeCheck: { result: "match", checked_at: "2026-12-02T09:30:00Z", provider_ref: "vop-test-0001" } }, at);
  if (p.kind !== "proposed") throw new Error(p.reason);
  const { proposal_id: id, terms_sha256: hash } = p.proposal;
  const credential = phone.sign({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: 1 });
  const done = await processAssertion(db, item("assertion", { proposal_id: id, terms_sha256: hash, credential }, id), at);
  if (done.status !== "approved") throw new Error(`the example was not approved: ${JSON.stringify(done)}`);
  const { xml } = await executeBankFile(db, id, at);
  const r = credential.response;
  return {
    xml, phone, now: BANK_SAMPLE.now,
    proof: {
      proof: PROOF_FORMAT, terms: p.terms as unknown as Record<string, unknown>, terms_sha256: hash,
      signatures: [{ credential_id: phone.credentialId, algorithm: "ES256", assertion: { authenticatorData: r.authenticatorData, clientDataJSON: r.clientDataJSON, signature: r.signature } }],
    },
    card: {
      card: CARD_FORMAT, company: NAMES.company, account: NAMES.iban, site: { rp_id: RP, origin: ORIGIN },
      keys: [{ credential_id: phone.credentialId, person: "Finance director", public_key: phone.publicJwk }],
      rule: { up_to: "10000.00", signers: 1, signers_above: 2 },
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const s = await makeBankSample(), dir = new URL("../docs/bank-check/", import.meta.url);
  // The same terms signed by a key the bank never got: what "swap the key" shows.
  const other: BankProof = { ...s.proof, signatures: [signatureOf(new FakeAuthenticator(), challengeFor(s.proof.terms_sha256))] };
  mkdirSync(dir, { recursive: true });
  const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
  for (const [f, text] of [["invoice.txt", SAMPLE_INVOICE], ["payment.xml", s.xml], ["proof.json", json(s.proof)], ["card.json", json(s.card)], ["proof-other-signer.json", json(other)]] as const) writeFileSync(new URL(f, dir), text);
  console.log("wrote docs/bank-check: invoice.txt, payment.xml, proof.json, card.json, proof-other-signer.json");
}
