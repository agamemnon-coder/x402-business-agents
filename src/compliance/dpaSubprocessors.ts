// The subprocessors the data processing agreement names (docs/compliance/templates/dpa.md, Annex III), by their id in the
// third-party register, and for each whether an invoice, its text or its payer and payee can reach it. The agreement gate
// (cloud/src/pilotAgreement.ts) asks for a recorded agreement with each one that says yes. A list of its own, because the
// Worker reads no files; test/pilot-gate-records.test.ts holds it to the annex both ways, and holds every "no" to the
// record of processing (./gdpr.ts) and to the files that reach the service: a new one has to be read first.
interface Subprocessor { reaches_invoices: boolean; why: string }

export const SUBPROCESSORS = {
  airwallex: { reaches_invoices: true, why: "Suppliers' names, bank details and amounts go to it to be paid." },
  "visa-airi": { reaches_invoices: true, why: "The merchant, the amount and the description of an agent's purchase go to it." },
  alta: { reaches_invoices: true, why: "The payer's and payee's addresses and the amount are written to its public testnet." },
  anthropic: { reaches_invoices: true, why: "Claude reads the invoice and its text." },
  cloudflare: { reaches_invoices: true, why: "Purser Cloud runs and stores the invoices there." },
  github: { reaches_invoices: true, why: "The nightly backup job (.github/workflows/offsite-backup.yml), once switched on, exports the whole database on its machines before it is sealed." },
  t0: { reaches_invoices: true, why: "Each payment is booked there with its invoice and supplier." },
  moneybird: { reaches_invoices: true, why: "Invoices, suppliers and journal entries are booked there." },
  xero: { reaches_invoices: true, why: "Invoices are read from it, and booked there with their suppliers." },
  intuit: { reaches_invoices: true, why: "Invoices, suppliers and journal entries are booked there." },
  exact: { reaches_invoices: true, why: "Invoices, suppliers and journal entries are booked there." },
  odoo: { reaches_invoices: true, why: "Invoices, suppliers and journal entries are booked there." },
  microsoft: { reaches_invoices: true, why: "Invoices are read from its mailbox or folder and booked in Business Central; Teams carries approval alerts." },
  google: { reaches_invoices: true, why: "Invoices are read from its mailbox or folder." },
  apple: { reaches_invoices: false, why: "It is used to sign a person in; a push through its servers is encrypted and names no payee, amount or invoice." },
  mozilla: { reaches_invoices: false, why: "It carries push messages to a person's own Firefox: encrypted, and they name no payee, amount or invoice." },
  slack: { reaches_invoices: true, why: "An approval alert there names the payee and the amount." },
  ntfy: { reaches_invoices: true, why: "An approval alert there names the payee and the amount." },
  telegram: { reaches_invoices: false, why: "It carries only notices to Purser's owner: a pilot request's reference, counts and a link." },
  callmebot: { reaches_invoices: false, why: "It carries only notices to Purser's owner: a pilot request's reference, counts and a link." },
  discord: { reaches_invoices: false, why: "It carries only notices to Purser's owner: a pilot request's reference, counts and a link." },
  resend: { reaches_invoices: true, why: "An approval alert by e-mail names the payee and the amount." },
  twilio: { reaches_invoices: true, why: "An approval alert by WhatsApp names the payee and the amount." },
} as const satisfies Record<string, Subprocessor>;

/** Every subprocessor the annex names, in its order. */
export const DPA_SUBPROCESSORS: readonly string[] = Object.keys(SUBPROCESSORS);
/** The ones the agreement gate asks for: derived, so a yes cannot be left out. */
export const GATE_SUBPROCESSORS: readonly string[] = Object.entries(SUBPROCESSORS).filter(([, s]) => s.reaches_invoices).map(([id]) => id);
