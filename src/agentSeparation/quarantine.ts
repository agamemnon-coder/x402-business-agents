// The quarantined reader (docs/security/agent-separation.md). It is the one place untrusted invoice text is read: by the
// model through src/claude/reader.ts (a structured call with no tools: it cannot call anything, only answer in the
// schema) or by code's own parser (src/ap/reading.ts parseApFallback). What it returns is checked here with zod, field
// by field, and split in two:
//   planner  typed fields only: amounts as integer cents, an ISO currency from the payable list, real dates, the
//            account's kind, country, last four characters and checksum, and counts of what the injection screen found.
//            Every string the supplier wrote (its name, the invoice number, the reference) is an opaque handle. No free
//            text: nothing in it can be an instruction to the model that plans.
//   values   the same fields as tainted values (src/agentSeparation/taint.ts), kept by code. They reach a payout only
//            through a release rule (src/agentSeparation/release.ts).
// Pure: no database, no Node modules.

import { z } from "zod";
import { ibanValid } from "../lib/iban.js";
import { findInjections } from "../policy/injection.js";
import { SWIFT_CURRENCIES } from "../payouts/routes.js";
import { parseApFallback, type ApReading } from "../ap/reading.js";
import { isHandle, Quarantine, untrusted, type Origin, type Tainted } from "./taint.js";

const MONEY = /^(0|[1-9]\d{0,11})\.\d{2}$/;
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** A day that exists (2026-02-30 does not), or null. */
export function realDay(s: string): string | null {
  if (!DAY.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : null;
}

/** Two-decimal money as integer cents, or null. Never a float. */
export function centsOf(s: string): number | null {
  if (!MONEY.test(s)) return null;
  const [w, f] = s.split(".") as [string, string];
  const c = Number(w) * 100 + Number(f);
  return Number.isSafeInteger(c) ? c : null;
}

const handleStr = z.string().refine(isHandle, "a handle");
const last4 = z.string().regex(/^[0-9A-Z]{4}$/);

/** What the planner may see of an invoice: typed fields and handles, nothing else (strict: no extra key). */
export const PlannerInvoiceSchema = z.strictObject({
  vendor: handleStr,
  invoice_no: handleStr,
  reference: handleStr.nullable(),
  currency: z.enum(SWIFT_CURRENCIES).nullable(),
  subtotal_cents: z.number().int().nonnegative().nullable(),
  tax_cents: z.number().int().nonnegative().nullable(),
  total_cents: z.number().int().nonnegative().nullable(),
  issue_date: z.string().regex(DAY).nullable(),
  due_date: z.string().regex(DAY).nullable(),
  account: z.strictObject({
    kind: z.enum(["iban", "account_number", "none"]),
    country: z.string().regex(/^[A-Z]{2}$/).nullable(),
    last4: last4.nullable(),
    checksum_ok: z.boolean().nullable(),
  }),
  screened: z.strictObject({ instructions: z.number().int().nonnegative(), hidden_characters: z.number().int().nonnegative(), approval_claims: z.number().int().nonnegative() }),
});
export type PlannerInvoice = z.infer<typeof PlannerInvoiceSchema>;

/** The reader's answer as it may be taken: each field bounded and shaped; a field that does not fit is dropped, not guessed. */
const FIELD = {
  vendor: z.string().min(1).max(200),
  invoice_no: z.string().min(1).max(80),
  reference: z.string().min(1).max(140),
  currency: z.enum(SWIFT_CURRENCIES),
  money: z.string().regex(MONEY),
  day: z.string().regex(DAY),
  iban: z.string().regex(/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/),
  bic: z.string().regex(/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/),
  account_number: z.string().regex(/^[0-9A-Z]{4,34}$/),
  country: z.string().regex(/^[A-Z]{2}$/),
};
const fit = <T>(s: z.ZodType<T>, v: unknown): T | null => { const r = s.safeParse(v); return r.success ? r.data : null; };

export interface QuarantinedValues {
  vendor: Tainted<string>;
  invoice_no: Tainted<string>;
  reference: Tainted<string> | null;
  currency: Tainted<string> | null;
  total_cents: Tainted<number> | null;
  iban: Tainted<string> | null;
  bic: Tainted<string> | null;
  account_number: Tainted<string> | null;
}

export interface QuarantinedInvoice {
  planner: PlannerInvoice;
  values: QuarantinedValues;
  quarantine: Quarantine;
  /** Which reader's answer was taken: the given reader's, or code's parser when that answer did not fit. */
  source: "reader" | "parser";
}

/**
 * The reading split into the planner's view and code's tainted values. `reading` is whatever the reader answered (a
 * model's structured output or code's parse): unknown here, parsed with zod before anything is taken from it.
 */
export function quarantineReading(reading: unknown, text: string, origin: Origin, source: "reader" | "parser" = "reader"): QuarantinedInvoice {
  const r = (reading !== null && typeof reading === "object" ? reading : {}) as Record<string, unknown>;
  const q = new Quarantine();
  const str = (k: string) => (typeof r[k] === "string" ? (r[k] as string) : "");
  const vendorRaw = fit(FIELD.vendor, str("vendor")) ?? "";
  const noRaw = fit(FIELD.invoice_no, str("invoice_no")) ?? "";
  const refRaw = fit(FIELD.reference, str("reference"));
  const compact = (s: string) => s.replace(/\s+/g, "").toUpperCase();
  const iban = fit(FIELD.iban, compact(str("iban")));
  const acct = iban ? null : fit(FIELD.account_number, compact(str("account_number")));
  const currency = fit(FIELD.currency, str("currency"));
  const money = (k: string) => { const m = fit(FIELD.money, str(k)); return m === null ? null : centsOf(m); };
  const total = money("total");
  const country = iban ? iban.slice(0, 2) : fit(FIELD.country, str("bank_country"));
  const found = findInjections(text);
  const count = (k: string) => found.filter((f) => f.kind === k).length;
  const t = <T>(v: T) => untrusted(v, origin);

  const values: QuarantinedValues = {
    vendor: t(vendorRaw), invoice_no: t(noRaw), reference: refRaw === null ? null : t(refRaw),
    currency: currency === null ? null : t(currency), total_cents: total === null ? null : t(total),
    iban: iban === null ? null : t(iban), bic: (() => { const b = fit(FIELD.bic, compact(str("bic"))); return b === null ? null : t(b); })(),
    account_number: acct === null ? null : t(acct),
  };
  const planner = PlannerInvoiceSchema.parse({
    vendor: q.handle("supplier", values.vendor),
    invoice_no: q.handle("invoice_number", values.invoice_no),
    reference: values.reference ? q.handle("reference", values.reference) : null,
    currency,
    subtotal_cents: money("subtotal"), tax_cents: money("tax"), total_cents: total,
    issue_date: realDay(str("issue_date")), due_date: realDay(str("due_date")),
    account: {
      kind: iban ? "iban" : acct ? "account_number" : "none",
      country,
      last4: iban ? iban.slice(-4) : acct ? acct.slice(-4) : null,
      checksum_ok: iban ? ibanValid(iban) : null,
    },
    screened: { instructions: count("instruction"), hidden_characters: count("hidden_characters"), approval_claims: count("approval_claim") },
  });
  return { planner, values, quarantine: q, source };
}

/**
 * Reads untrusted text in quarantine: `read` is the quarantined reader (a model's structured call with no tools, or
 * code's parser, the default). Its answer is taken only when it fits; when `read` throws or answers nothing usable,
 * code's parser reads instead. Never throws on any text.
 */
export async function readQuarantined(text: string, origin: Origin, read?: (text: string) => Promise<unknown> | unknown): Promise<QuarantinedInvoice> {
  const parsed = (): QuarantinedInvoice => quarantineReading(safeParse(text), text, origin, "parser");
  if (!read) return parsed();
  try {
    const answer = await read(text);
    const r = quarantineReading(answer, text, origin, "reader");
    return r.planner.total_cents === null && r.planner.currency === null ? parsed() : r;
  } catch {
    return parsed();
  }
}

/** Code's parser, which promises not to throw; if it ever did, nothing is read. */
function safeParse(text: string): ApReading | Record<string, never> {
  try { return parseApFallback(typeof text === "string" ? text : ""); } catch { return {}; }
}

/** Every string in a planner view (to check that none carries the supplier's words). */
export function plannerStrings(p: PlannerInvoice): string[] {
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(p);
  return out;
}

