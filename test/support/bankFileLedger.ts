// A ledger with one bank file payout FILED, for the camt.053 tests (test/camt053.test.ts, and the cloud route's
// test/cloud-bank-statements.test.ts on a company's engine ledger): the company's own account for bank files, the
// supplier on file, its invoice as read, the CFO's passkey, and the payout proposed, signed over its exact terms and
// executed as a pain.001 file (src/payouts/bankFile.ts). Documentation IBANs only, test money.
import type { OutsidePayouts } from "../../src/payouts/outside.js";
import { ibanSha } from "../../src/agents/invoice.js";
import type { DB } from "../../src/db/open.js";
import type { PayeeCheck } from "../../src/lib/terms.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../../src/passkey/ledger.js";
import { processAssertion, processRegistration, type InboxItem } from "../../src/passkey/process.js";
import { challengeFor } from "../../src/passkey/webauthn.js";
import { bankFileIds, executeBankFile, proposeBankFilePayment } from "../../src/payouts/bankFile.js";
import { FakeAuthenticator } from "../../src/redteam/authenticator.js";

// ISO 13616 / ECBS documentation examples, valid by mod-97, belonging to no account of anyone's here.
export const SUPPLIER_IBAN = "DE89370400440532013000";
export const COMPANY_IBAN = "NL91ABNA0417164300";
export const OTHER_COMPANY_IBAN = "BE68539007547034";
export const STRANGER_IBAN = "GB29NWBK60161331926819";

const RP = "purser.example";
const ORIGIN = `https://${RP}`;
let tickets = 0;
let counter = 0;
/** A payee check made half an hour before `now`, as the person planning it would have made it. */
const check = (now: Date): PayeeCheck => ({ result: "match", checked_at: new Date(now.getTime() - 30 * 60_000).toISOString().replace(/\.\d{3}Z$/, "Z"), provider_ref: "vop-test-0001" });

/** The company's own account for bank files, the supplier on file and its invoice as read; the CFO's passkey. */
export async function bankFileCompany(db: DB, now: Date, ownIban = COMPANY_IBAN): Promise<FakeAuthenticator> {
  const item = (kind: InboxItem["kind"], body: unknown): InboxItem => ({ ticket: `t-${++tickets}`, kind, proposal_id: null, body: JSON.stringify(body), received_at: now.toISOString() });
  const set = (k: string, v: string) => db.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)").run(k, v, now.toISOString());
  set("bank_file.debtor_name", "Northwind Outdoor B.V.");
  set("bank_file.debtor_iban", ownIban);
  set("bank_file.debtor_bic", "ABNANL2A");
  set("approval.confirmation", "opted_out");
  db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben-bf-1', 'Bergtex Textil GmbH', '3000', ?, 'COBADEFFXXX', 'EUR', 'LOCAL')").run(ibanSha(SUPPLIER_IBAN));
  const inv = { invoice_no: "BTX-2026-12", vendor: "Bergtex Textil GmbH", amount: "1850.00", currency: "EUR", due_date: "2026-12-10", iban: SUPPLIER_IBAN, bic: "COBADEFFXXX", reference: "RF18 BTX 2026 12" };
  db.prepare("INSERT INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, beneficiary_id, doc_sha256, extracted_json, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'ben-bf-1', 'd', ?, 'RECEIVED')")
    .run(inv.invoice_no, inv.vendor, inv.amount, inv.currency, inv.due_date, ibanSha(SUPPLIER_IBAN), inv.bic, JSON.stringify(inv));
  const phone = new FakeAuthenticator();
  const { window, code } = openEnrolment(db, { rpId: RP, origin: ORIGIN }, now);
  const r = await processRegistration(db, item("registration", { code, credential: phone.register({ challenge: window.challenge, origin: ORIGIN, rpId: RP }) }), { label: "max" }, now);
  if (r.status !== "pending") throw new Error(`passkey: ${JSON.stringify(r)}`);
  confirmPasskey(db, fingerprintOf(phone.spkiSha256), now);
  return phone;
}

/** The invoice's bank file payment proposed, signed with the CFO's passkey over its exact terms and executed: FILED. `outside`: what the host keeps outside the ledger. */
export async function filedBankPayout(db: DB, phone: FakeAuthenticator, now: Date, outside: OutsidePayouts | null = null): Promise<{ e2e: string; requestId: string; proposalId: string }> {
  const out = proposeBankFilePayment(db, { invoiceNo: "BTX-2026-12", payeeCheck: check(now) }, now);
  if (out.kind !== "proposed") throw new Error(out.reason);
  const { proposal_id: id, terms_sha256: hash } = out.proposal;
  const item: InboxItem = { ticket: `t-${++tickets}`, kind: "assertion", proposal_id: id, received_at: now.toISOString(),
    body: JSON.stringify({ proposal_id: id, terms_sha256: hash, credential: phone.sign({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: ++counter }) }) };
  const a = await processAssertion(db, item, now);
  if (a.status !== "approved") throw new Error(`approval: ${JSON.stringify(a)}`);
  const f = await executeBankFile(db, id, now, outside);
  return { e2e: bankFileIds(f.terms_sha256, f.request_id).endToEndId, requestId: f.request_id, proposalId: id };
}

/** A statement template filled in: {{NAME}} placeholders of test/fixtures/camt053/*.xml. */
export type Fill = { MSG_ID?: string; ACCOUNT?: string; CCY?: string; AMOUNT?: string; STATUS?: string; REF?: string; E2E: string; CREDITOR_IBAN?: string; DAY?: string };
/** Today, as a bank's statement gives a day: for a ledger whose file is made by the real clock (Purser Cloud's engine). */
export const bankDay = (addDays = 0): string => new Date(Date.now() + addDays * 86_400_000).toISOString().slice(0, 10);
export const fill = (template: string, f: Fill): string => {
  const v: Required<Fill> = { MSG_ID: "STMT-MSG-0001", ACCOUNT: COMPANY_IBAN, CCY: "EUR", AMOUNT: "1850.00", STATUS: "BOOK", REF: "BANKREF-OUT-0001", CREDITOR_IBAN: SUPPLIER_IBAN, DAY: "2026-12-03", ...f };
  return template.replace(/\{\{([A-Z_0-9]+)\}\}/g, (whole, k: string) => (k in v ? v[k as keyof Fill] : whole));
};
