// A held call's arguments as the Purser terms the CFO signs: amount, currency, payee and reference (docs/mcp-firewall.md).
// The arguments come from an AI client, so they are data: read by name, never interpreted. Anything that cannot be read
// for certain is refused, and the call is blocked, never filed on a guess: no amount, more than one different amount
// or currency, an amount with more than two decimals (or a float that is not exactly one), no payee, a value too long
// to show, an argument key at any depth that neither a default name below nor the owner's map covers (a
// `destination_override` or an `fx.sell_amount` the terms would not name, the BLOCKING finding of 2 Dec), and
// arguments nested deeper than the terms can show. The full arguments are signed into the terms as well, in canonical
// form, and shown to the CFO line by line (src/mcpFirewall/firewall.ts, src/approve/client.ts).

import type { ArgMap, FirewallConfig, ToolClass } from "./classify.js";

export interface CallFields {
  /** A two-decimal string ("1250.50"); null for a payee change. */
  amount: string | null;
  currency: string | null;
  /** Every payee field the call names, "path: value" sorted by path. */
  payee: string;
  reference: string | null;
}

export type CallTermsResult = { ok: true; fields: CallFields } | { ok: false; reason: string };

const AMOUNT_KEYS = new Set(["amount", "transfer_amount", "source_amount", "payment_amount", "payout_amount", "sum", "total", "amount_major"]);
const MINOR_KEYS = new Set(["amount_minor", "amount_cents", "amount_in_cents", "minor_units", "amount_minor_units", "cents"]);
const CURRENCY_KEYS = new Set(["currency", "currency_code", "ccy", "transfer_currency", "source_currency", "payment_currency", "target_currency", "payout_currency"]);
const PAYEE_KEYS = new Set(["payee", "payee_id", "beneficiary", "beneficiary_id", "recipient", "recipient_id", "counterparty", "counterparty_id",
  "creditor", "creditor_name", "creditor_account", "to", "to_account", "destination", "destination_account", "iban", "account_number"]);
const REFERENCE_KEYS = new Set(["reference", "memo", "description", "note", "remittance_information", "remittance_info", "purpose", "reason", "message"]);
/** What may describe a payee inside a payee argument (`beneficiary: {name, iban}`), or as a payee change's arguments. */
const PAYEE_DETAIL_KEYS = new Set(["id", "name", "first_name", "last_name", "full_name", "company_name", "business_name", "legal_name", "nickname",
  "display_name", "email", "phone", "type", "entity_type", "bic", "swift", "swift_code", "bank_code", "branch_code", "routing_number", "sort_code",
  "account_name", "account_holder", "account_holder_name", "account_type", "account_currency", "bank_name", "bank_country", "bank_country_code",
  "bank_details", "bank_account", "country", "country_code", "address", "address_line1", "address_line2", "street", "street_address", "city",
  "state", "region", "postcode", "postal_code", "zip", "zip_code"]);
const MAX_TEXT = 500;
const DEPTH = 4;

type Leaf = { path: string; value: unknown };
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const keyOf = (k: string) => k.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();

/** Every scalar under `v`, with its dotted path. */
function leaves(v: unknown, path: string, depth = 0): Leaf[] {
  if (depth > DEPTH) return [];
  if (Array.isArray(v)) return v.flatMap((x, i) => leaves(x, `${path}[${i}]`, depth + 1));
  if (isObj(v)) return Object.keys(v).sort().flatMap((k) => leaves(v[k], path ? `${path}.${k}` : k, depth + 1));
  return v === undefined ? [] : [{ path, value: v }];
}

/** The arguments' fields by the default names, at any depth (an `amount` object's `value` and `currency` included). */
function byNames(args: Record<string, unknown>) {
  const out = { amount: [] as Leaf[], minor: [] as Leaf[], currency: [] as Leaf[], payee: [] as Leaf[], reference: [] as Leaf[] };
  const walk = (o: Record<string, unknown>, path: string, depth: number, inAmount: boolean) => {
    if (depth > DEPTH) return;
    for (const k of Object.keys(o).sort()) {
      const v = o[k], p = path ? `${path}.${k}` : k, key = keyOf(k);
      if (PAYEE_KEYS.has(key)) { out.payee.push(...leaves(v, p)); continue; }
      if (REFERENCE_KEYS.has(key) && !isObj(v)) { out.reference.push(...leaves(v, p)); continue; }
      if (CURRENCY_KEYS.has(key) && !isObj(v)) { out.currency.push({ path: p, value: v }); continue; }
      if (MINOR_KEYS.has(key) && !isObj(v)) { out.minor.push({ path: p, value: v }); continue; }
      if ((AMOUNT_KEYS.has(key) || (inAmount && key === "value")) && !isObj(v)) { out.amount.push({ path: p, value: v }); continue; }
      if (isObj(v)) walk(v, p, depth + 1, AMOUNT_KEYS.has(key));
      else if (Array.isArray(v)) v.forEach((x, i) => { if (isObj(x)) walk(x, `${p}[${i}]`, depth + 1, false); });
    }
  };
  walk(args, "", 0, false);
  return out;
}

/** What a common argument name says a value is, or null: an amount, a currency, a payee or a reference. */
const commonName = (key: string) => AMOUNT_KEYS.has(key) || MINOR_KEYS.has(key) ? "amount" : CURRENCY_KEYS.has(key) ? "currency" : PAYEE_KEYS.has(key) ? "payee" : REFERENCE_KEYS.has(key) ? "reference" : null;

/**
 * Why the arguments cannot all be shown for certain, or null: the first key, at any depth, that no default name and no
 * path in the owner's map covers (inside a payee also a payee detail, inside an amount object its `value`), or a nesting
 * deeper than the terms show. With a map only the mapped paths are read, so an amount, currency or payee under a common
 * name the map leaves out is refused as well: the rules would work with the other one. Fail closed: an argument nobody named is never forwarded on a signature that did not name it.
 */
function unrecognised(args: Record<string, unknown>, cls: "money" | "payee", map: ArgMap | undefined): string | null {
  const mapped = map ? [map.amount, map.currency, ...[map.payee ?? []].flat(), map.reference].filter((p): p is string => typeof p === "string" && p !== "") : [];
  const isMapped = (p: string) => mapped.some((m) => p === m || m.startsWith(`${p}.`) || p.startsWith(`${m}.`) || p.startsWith(`${m}[`));
  type Ctx = "top" | "amount" | "payee";
  const visit = (v: unknown, path: string, depth: number, ctx: Ctx): string | null => {
    if (!Array.isArray(v) && !isObj(v)) return null;
    if (depth > DEPTH) return `the arguments nest deeper than ${DEPTH} levels (at ${path.slice(0, 200)}), deeper than the CFO's screen shows`;
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) { const r = visit(v[i], `${path}[${i}]`, depth + 1, ctx); if (r) return r; }
      return null;
    }
    for (const k of Object.keys(v).sort()) {
      const p = path ? `${path}.${k}` : k, key = keyOf(k);
      const says = commonName(key);
      if (map && says && says !== "reference" && !isMapped(p)) return `the argument ${p.slice(0, 200)} names ${says === "amount" ? "an amount" : `a ${says}`} that the firewall's configuration does not map; nothing is filed on a guess`;
      const ok = isMapped(p) || says !== null || (ctx === "payee" && PAYEE_DETAIL_KEYS.has(key)) || (ctx === "amount" && key === "value");
      if (!ok) return `the argument ${p.slice(0, 200)} is not recognised: no default argument name covers it and the firewall's configuration does not map it`;
      const r = visit(v[k], p, depth + 1, ctx === "payee" || PAYEE_KEYS.has(key) ? "payee" : AMOUNT_KEYS.has(key) ? "amount" : "top");
      if (r) return r;
    }
    return null;
  };
  // A payee change without a map describes the payee with all its arguments: each one must be a payee detail.
  return visit(args, "", 0, cls === "payee" && !map ? "payee" : "top");
}

function at(args: Record<string, unknown>, path: string): unknown {
  let v: unknown = args;
  for (const part of path.split(".")) v = isObj(v) ? v[part] : undefined;
  return v;
}

/** A decimal amount as a two-decimal string, or null: a positive decimal string or a number that is exactly one. */
function major(v: unknown): string | null {
  let s: string;
  if (typeof v === "number") { if (!Number.isFinite(v)) return null; s = String(v); } else if (typeof v === "string") s = v.trim(); else return null;
  const m = /^(\d{1,15})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const out = `${BigInt(m[1]!).toString()}.${(m[2] ?? "").padEnd(2, "0")}`;
  return /^0\.00$/.test(out) ? null : out;
}

/** An amount in cents as a two-decimal string, or null. */
function minor(v: unknown): string | null {
  const s = typeof v === "number" ? (Number.isSafeInteger(v) ? String(v) : "") : typeof v === "string" ? v.trim() : "";
  if (!/^\d{1,17}$/.test(s)) return null;
  const n = BigInt(s);
  return n === 0n ? null : `${(n / 100n).toString()}.${(n % 100n).toString().padStart(2, "0")}`;
}

const text = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : v === null ? "null" : "");

export function callTerms(tool: string, cls: Extract<ToolClass, "money" | "payee">, args: Record<string, unknown>, cfg: FirewallConfig): CallTermsResult {
  const map: ArgMap | undefined = cfg.terms?.[tool];
  const unknown = unrecognised(args, cls, map);
  if (unknown) return { ok: false, reason: unknown };
  const amounts: string[] = [];
  let currencies: string[] = [], payee: Leaf[] = [], reference: Leaf[] = [];
  let badAmount: Leaf | null = null;
  if (map) {
    const read = (path: string | undefined, f: (v: unknown) => string | null) => {
      if (!path) return;
      const v = at(args, path);
      if (v === undefined) return;
      const s = f(v);
      if (s === null) badAmount = { path, value: v };
      else amounts.push(s);
    };
    read(map.amount, map.amount_unit === "minor" ? minor : major);
    if (map.currency !== undefined) { const c = at(args, map.currency); if (c !== undefined) currencies.push(text(c)); }
    for (const p of [map.payee ?? []].flat()) payee.push(...leaves(at(args, p), p));
    if (map.reference) reference = leaves(at(args, map.reference), map.reference);
  } else {
    const f = byNames(args);
    for (const l of f.amount) { const s = major(l.value); if (s === null) badAmount = l; else amounts.push(s); }
    for (const l of f.minor) { const s = minor(l.value); if (s === null) badAmount = l; else amounts.push(s); }
    currencies = f.currency.map((l) => text(l.value));
    // A payee change describes the payee with all its arguments; a payment names it under a payee key.
    payee = cls === "payee" ? leaves(args, "").filter((l) => !REFERENCE_KEYS.has(keyOf(l.path.split(".").pop() ?? ""))) : f.payee;
    reference = f.reference;
  }

  if (badAmount) return { ok: false, reason: `the amount at ${(badAmount as Leaf).path} is not a positive amount with at most two decimals` };
  const distinct = [...new Set(amounts)];
  if (distinct.length > 1) return { ok: false, reason: `the call names more than one amount (${distinct.join(", ")}); nothing is filed on a guess` };
  const amount = distinct[0] ?? null;
  const curs = [...new Set(currencies.map((c) => c.trim().toUpperCase()))];
  if (curs.length > 1) return { ok: false, reason: `the call names more than one currency (${curs.join(", ")}); nothing is filed on a guess` };
  const currency = curs[0] ?? null;
  if (currency !== null && !/^[A-Z]{3}$/.test(currency)) return { ok: false, reason: "the currency is not a three-letter code" };
  if (cls === "money") {
    if (amount === null) return { ok: false, reason: "no amount found in the call's arguments" };
    if (currency === null) return { ok: false, reason: "no currency found in the call's arguments" };
  } else if ((amount === null) !== (currency === null)) return { ok: false, reason: "the call names an amount without a currency, or a currency without an amount" };
  const payeeLines = payee.map((l) => `${l.path}: ${text(l.value)}`);
  if (!payeeLines.length) return { ok: false, reason: "no payee found in the call's arguments" };
  const payeeText = payeeLines.join("; ");
  const refs = [...new Set(reference.map((l) => text(l.value)).filter((s) => s !== ""))];
  const referenceText = refs.length ? refs.join("; ") : null;
  if (payeeText.length > MAX_TEXT || (referenceText?.length ?? 0) > MAX_TEXT) return { ok: false, reason: `the payee or reference is too long to show the CFO (over ${MAX_TEXT} characters)` };
  return { ok: true, fields: { amount, currency, payee: payeeText, reference: referenceText } };
}
