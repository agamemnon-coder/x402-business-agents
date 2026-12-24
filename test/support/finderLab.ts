// The Finder's measuring stick: a made-up firm (texts, and a separate list of what is truly in them) against what the
// Finder says. The fields come from Purser's own rule-based reader, so a misread invoice counts against the Finder too.
import { parseApFallback } from "../../src/ap/reading.js";
import { creditedInvoiceNo, creditNumbers } from "../../src/ap/creditNo.js";
import { toCents } from "../../src/lib/money.js";
import { skeleton } from "../../src/policy/fraudCore.js";
import { amountsOf, billed, readFacts, supplierName } from "../../src/finder/facts.js";
import { find, type Doc, type Found } from "../../src/finder/find.js";

export interface LabInvoice { id: string; kind: "invoice" | "credit_note" | "other"; received: string; status: string; text: string }
export interface Truth { kind: string; supplier: string; invoices: string[]; cents: number | null; basis: string | null; note: string }
export interface Firm { firm: string; about: string; today: string; invoices: LabInvoice[]; truth: Truth[]; traps: { supplier: string; invoices: string[]; looks_like: string; why_not: string }[] }

export function docOf(i: LabInvoice, own: string): Doc {
  const r = parseApFallback(i.text), c = (s: string) => (/^-?\d+\.\d\d$/.test(s) ? Math.abs(toCents(s)) : 0);
  const issue = r.issue_date || i.received, total = c(r.total), subtotal = c(r.subtotal) || total;
  const facts = readFacts(i.text, { kind: i.kind, issue, total, subtotal }), vendor = supplierName(r.vendor, facts.head, own);
  return { id: i.id, vendor, supplier: skeleton(vendor), no: (i.kind === "credit_note" && creditNumbers(i.text)?.own) || r.invoice_no, kind: i.kind === "credit_note" ? "credit_note" : "invoice", issue, received: i.received, currency: r.currency || "EUR", ...amountsOf(total, c(r.subtotal), facts.sums),
    state: i.status === "paid" && billed(i.kind, facts) ? "paid" : ["rejected", "blocked"].includes(i.status) || !billed(i.kind, facts) ? "out" : "open", credits: i.kind === "credit_note" ? creditedInvoiceNo(i.text) : "", cleared: [], facts };
}

export interface Measured { found: { truth: Truth; got: Found }[]; missed: Truth[]; wrong: Found[]; cents: { truth: Truth; got: Found }[] }
/** Right: the same kind, the same supplier and an invoice in common. `cents`: right, with another amount (over 1% off). */
export function measure(firm: Firm): Measured {
  const docs = firm.invoices.map((i) => docOf(i, firm.firm)), left = [...find(docs, firm.today)], out: Measured = { found: [], missed: [], wrong: [], cents: [] };
  for (const truth of firm.truth) {
    const fits = left.filter((g) => g.kind === truth.kind && [g.vendor, g.other ?? ""].some((v) => v && skeleton(v) === skeleton(truth.supplier)) && g.invoices.some((e) => truth.invoices.includes(e.id)));
    const got = fits.sort((a, b) => Math.abs((a.cents ?? 0) - (truth.cents ?? 0)) - Math.abs((b.cents ?? 0) - (truth.cents ?? 0)))[0];
    if (!got) { out.missed.push(truth); continue; }
    left.splice(left.indexOf(got), 1); out.found.push({ truth, got });
    if (Math.abs((got.cents ?? 0) - (truth.cents ?? 0)) > Math.max(1, (truth.cents ?? 0) * 0.01)) out.cents.push({ truth, got });
  }
  return { ...out, wrong: left };
}
