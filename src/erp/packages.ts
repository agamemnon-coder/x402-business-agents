// What the connectors to bookkeeping packages share (24 December 2026): a stable key that finds what Purser wrote, money
// read back as whole cents, one JSON answer checked by zod, and a package's open bills as a source for "the ERP is the
// master" (src/erp/master.ts).
//
// The rule for everything read here: it is data. A supplier's name, invoice number or bank account from a package never
// makes a payee: an open bill goes through proposeInvoicePayment, where the supplier and the bank account must be on
// Purser's own allowlist, or it goes to a person (test/erp-packages-payee.test.ts).

import type { z } from "zod";
import { sha256Hex } from "../lib/terms.js";
import { ErpError, redactUrl, type ConnectorName } from "./connector.js";
import type { ErpBill, ErpBillSource } from "./master.js";

/**
 * The key Purser puts on what it writes, made from what it is and its id in Purser: the same object always gets the
 * same key, so a lost answer or a second run finds it again. A digest, because packages cap these fields (25 to 50
 * characters) and an id cut short could match another one. 96 bits of SHA-256.
 */
export function stableKey(what: "bill" | "credit" | "payment" | "journal" | "supplier", id: string, prefix = "Purser"): string {
  return `${prefix} ${sha256Hex(`purser/books/v1/${what}/${id}`).slice(0, 24)}`;
}

/** The same key without spaces and in at most `max` characters (never under 16 hex digits), for a field that is short. */
export function shortKey(what: Parameters<typeof stableKey>[0], id: string, prefix: string, max: number): string {
  if (max - prefix.length < 16) throw new Error(`a key of ${max} characters is too short to be sure of`);
  return `${prefix}${stableKey(what, id, "").trim()}`.slice(0, max);
}

/** The id a payment is known by in every package: the bank transfer's, or Purser's own when there is none. */
export const paymentKeyId = (p: { id: string; airwallexTransferId?: string }) => p.airwallexTransferId ?? `purser-${p.id}`;

/** Whole cents from a JSON number a package wrote (121.6); null when it is not an amount in whole cents. */
export function centsOf(n: number | null | undefined): number | null {
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  const c = Math.round(n * 100);
  return Number.isSafeInteger(c) && Math.abs(n * 100 - c) < 0.001 ? (c === 0 ? 0 : c) : null;
}

/** A package's answer, checked before anything reads it; an answer in another shape is refused, never guessed at. */
export function parsed<S extends z.ZodType>(schema: S, data: unknown, where: string): z.output<S> {
  const r = schema.safeParse(data);
  if (r.success) return r.data;
  // Only where it went wrong: the answer itself (names, bank accounts) stays out of the error and the log.
  const at = r.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "answer"} (${i.code})`).join(", ");
  throw new ErpError("unexpected", `${where}: the answer is not in the documented shape: ${at}`);
}

/** An IBAN or BIC as a package wrote it, without spaces, in capitals. */
export const compact = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, "").toUpperCase();

/** A date this many days after `date` (YYYY-MM-DD); "" when the date cannot be read. */
export function addDays(date: string, days: number): string {
  const t = Date.parse(`${date}T00:00:00Z`);
  return Number.isNaN(t) || !Number.isInteger(days) ? "" : new Date(t + days * 86_400_000).toISOString().slice(0, 10);
}

/** A package's own error text, short, and with any bank account in it masked: it is kept in the log. */
export const errorText = (parts: readonly (string | number | null | undefined)[]) =>
  parts.filter(Boolean).join(" ").replace(/\b[A-Z]{2}\d{2}(?:[A-Z0-9]{10,30}|(?: [A-Z0-9]{4}){2,7}(?: [A-Z0-9]{1,3})?)\b/g, (iban) => `${iban.slice(0, 4)}…${compact(iban).slice(-4)}`).slice(0, 400);

/** The sum of amounts in cents, or null when one of them is not whole cents. */
export const sumCents = (xs: (number | null)[]) => xs.reduce<number | null>((s, x) => (s === null || x === null ? null : s + x), 0);

/** Refuses a request that would leave the package's own address, or that is not on the connector's list. */
export function onlyListed(name: string, base: string, list: readonly { method: string; path: RegExp }[], method: string, url: string): void {
  let ok = false;
  try {
    const u = new URL(url);
    const b = new URL(base);
    const prefix = b.pathname.replace(/\/+$/, "");
    ok = u.origin === b.origin && u.pathname.startsWith(prefix) && list.some((x) => x.method === method && x.path.test(u.pathname.slice(prefix.length)));
  } catch { /* refused below */ }
  if (!ok) throw new ErpError("unexpected", `${method} ${redactUrl(url)} is not a request Purser's ${name} connector makes; nothing was sent`);
}

/**
 * Checks a write by reading it back. The write went through, so whatever goes wrong here, also a read that fails, goes
 * to a person and never sends it again.
 */
export async function mustMatch(name: string, id: string, difference: () => Promise<string | null>): Promise<void> {
  let why: string | null;
  try { why = await difference(); } catch (e) { why = `it could not be read back (${(e as Error).message})`; }
  if (why) throw new ErpError("needs_review", `${name} took ${id}, but ${why}: a person checks it there`, { externalId: id });
}

/** An unpaid bill as a bookkeeping package holds it. */
export interface PackageBill {
  id: string;
  number: string;
  supplierId: string;
  supplier: string;
  iban: string;
  bic: string;
  dueDate: string;
  currency: string;
  /** Including VAT; null when the package wrote no amount in whole cents. */
  totalCents: number | null;
  openCents: number | null;
  /** The package holds it as booked: a draft or a bill still to be approved is not. */
  booked: boolean;
  /** The package's own word for its state. */
  state: string;
}

/** What a connector must offer for its open bills to feed Purser. */
export interface ReadsOpenBills {
  readonly name: ConnectorName;
  openBills(): Promise<PackageBill[]>;
  openBill(id: string): Promise<PackageBill | null>;
  recordBillPayment(id: string, p: { transactionId: string; date: string; amountCents: number; currency: string }): Promise<string>;
}

/** Booked and wholly unpaid is approved. Anything paid on it, in part or whole, is left to a person. */
export function packageBillStatus(b: PackageBill): ErpBill["status"] {
  if (b.totalCents === null || b.openCents === null || b.totalCents <= 0) return "unknown";
  if (!b.booked) return "unapproved";
  if (b.openCents === b.totalCents) return "approved";
  return b.openCents >= 0 && b.openCents < b.totalCents ? "paid" : "unknown";
}

/** A package's open bills as a source for "the ERP is the master". */
export function packageBills(c: ReadsOpenBills): ErpBillSource {
  const of = (b: PackageBill): ErpBill => ({
    erpId: b.id, number: b.number || b.id, vendor: b.supplier, accountName: b.supplier, iban: b.iban, bic: b.bic,
    amountCents: b.totalCents ?? -1, currency: b.currency, dueDate: b.dueDate, reference: b.number || b.id, status: packageBillStatus(b), erpState: b.state,
  });
  return {
    name: c.name,
    approvedBills: async () => (await c.openBills()).map(of),
    bill: async (id) => { const b = await c.openBill(id); return b ? of(b) : null; },
    recordPayment: (id, p) => c.recordBillPayment(id, p),
  };
}
