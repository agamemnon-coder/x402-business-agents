// Headless Purser (docs/headless.md): what an AI, a chat or an e-mail may ASK for, as exact terms. Pure: no database,
// no network, so Purser Cloud's Worker, the local MCP server and the tests share one definition.
//
// An ask is a proposal and nothing more. Its terms are parsed strictly with zod (invoice text, memos and chat messages
// are data, never instructions: invariant 6), written as canonical JSON and hashed (terms_sha256). Nothing here
// approves, pays or changes a limit: an ask is filed into the company's engine by the signed-in CFO, and the CFO's
// passkey over the engine proposal's exact terms is the only yes (invariant 1).

import { createHash } from "node:crypto";
import { z } from "zod";
import { canonicalJson } from "../lib/canonicalJson.js";

export const ASK_SCHEMA = "purser.headless-ask/v1" as const;
export const ASK_KINDS = ["payment", "supplier", "limit_change", "rule", "pause_agent"] as const;
export type AskKind = (typeof ASK_KINDS)[number];
/** Where an ask came from: the channel, never a person's word that it is approved. */
export const ASK_SOURCES = ["mcp", "api", "email", "slack", "teams", "talk", "acp"] as const;
export type AskSource = (typeof ASK_SOURCES)[number];

const INVOICE_ID = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,40}$/, "an invoice id like AP-0004");
const CENTS = z.number().int().positive().max(100_000_000_00);
const CURRENCY = z.enum(["EUR", "GBP", "USD"]);
const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** Free text a supplier, a chat or a model wrote: kept as data, bounded, control characters refused. */
// eslint-disable-next-line no-control-regex -- refusing control characters is the point
export const UntrustedText = (max: number) => z.string().max(max).refine((s) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202A-\u202E\u2066-\u2069]/.test(s), "no control or direction-changing characters");
const NAME = UntrustedText(120).pipe(z.string().min(1));
const IBAN = z.string().transform((s) => s.replace(/\s+/g, "").toUpperCase()).pipe(z.string().regex(/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/, "an IBAN"));

/** The policy limits an ask may propose a new value for: amounts in EUR the engine's Security settings already know. */
export const LIMIT_KEYS = ["ap.alone_eur", "approval.four_eyes_eur", "approval.anomaly_first_eur", "approval.anomaly_new_payee_eur"] as const;
export const EUR_AMOUNT = z.string().regex(/^\d{1,9}\.\d{2}$/, "an amount in EUR with two decimals, like 500.00");

export const PaymentTerms = z.union([
  z.strictObject({ invoice_id: INVOICE_ID }),
  z.strictObject({
    extracted: z.strictObject({
      supplier_name: NAME, iban: IBAN, amount_cents: CENTS, currency: CURRENCY, invoice_no: UntrustedText(40).pipe(z.string().min(1)),
      due_date: DAY.optional(), memo: UntrustedText(500).optional(),
    }),
  }),
  // An Agentic Commerce Protocol checkout a merchant returned to an agent (src/headless/acp.ts): a proposal source only.
  z.strictObject({
    acp: z.strictObject({
      checkout_session_id: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/), merchant: NAME, total_cents: CENTS, currency: CURRENCY,
      items: z.array(z.strictObject({ id: z.string().regex(/^[A-Za-z0-9_.:-]{1,80}$/), quantity: z.number().int().positive().max(10_000) })).min(1).max(50),
    }),
  }),
]);
export const SupplierTerms = z.strictObject({ name: NAME, iban: IBAN, country: z.string().regex(/^[A-Z]{2}$/), vat_id: z.string().regex(/^[A-Z]{2}[A-Z0-9]{2,14}$/).optional(), reason: UntrustedText(300).pipe(z.string().min(1)) });
export const LimitTerms = z.strictObject({ key: z.enum(LIMIT_KEYS), to: EUR_AMOUNT, reason: UntrustedText(300).pipe(z.string().min(1)) });
export const RuleDraft = z.strictObject({ kind: z.literal("limit"), key: z.enum(LIMIT_KEYS), to: EUR_AMOUNT })
  .or(z.strictObject({ kind: z.literal("unmapped"), why: z.string().max(200) }));
// The draft is always worked out here from the text (the money-path review, 13 Dec 2026): a draft a caller sends is
// ignored, so what the CFO reads (the text) and what is filed (the draft) can never differ.
export const RuleTerms = z.strictObject({ text: UntrustedText(500).pipe(z.string().min(3)), draft: z.unknown().optional() })
  .transform((t) => ({ text: t.text, draft: ruleDraftOf(t.text) }));
export const PauseTerms = z.strictObject({ agent: z.union([z.literal("all"), z.enum(["reader", "checker", "coder", "payer"])]), reason: UntrustedText(300).pipe(z.string().min(1)) });

export const TERMS_OF: Record<AskKind, z.ZodType> = { payment: PaymentTerms, supplier: SupplierTerms, limit_change: LimitTerms, rule: RuleTerms, pause_agent: PauseTerms };


export class AskTermsRefused extends Error {
  constructor(readonly issues: string) { super(`the ask's terms do not fit: ${issues}; nothing was proposed`); }
}

/** An ask's terms parsed strictly for its kind (zod), or AskTermsRefused naming the first problems. */
export function parseTerms(kind: AskKind, terms: unknown): Record<string, unknown> {
  const r = TERMS_OF[kind].safeParse(terms);
  if (!r.success) throw new AskTermsRefused(r.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "terms"}: ${i.message}`).join("; "));
  return r.data as Record<string, unknown>;
}

/** The canonical bytes an ask is hashed over: its schema, kind and terms, and nothing else (no time, no proposer). */
export const askCanonical = (kind: AskKind, terms: Record<string, unknown>): string => canonicalJson({ schema: ASK_SCHEMA, kind, terms });
export const askTermsSha256 = (kind: AskKind, terms: Record<string, unknown>): string => createHash("sha256").update(askCanonical(kind, terms)).digest("hex");

// ---- Plain-language rules: a fixed grammar, never a model's say-so ---------------------------------------------------

const LIMIT_WORDS: { re: RegExp; key: (typeof LIMIT_KEYS)[number] }[] = [
  { re: /\b(?:pay alone|without (?:me|my face id|approval)|agents? (?:may|can) pay)\b/, key: "ap.alone_eur" },
  { re: /\b(?:two people|four eyes|second (?:person|approver))\b/, key: "approval.four_eyes_eur" },
  { re: /\b(?:new (?:supplier|payee))\b/, key: "approval.anomaly_new_payee_eur" },
  { re: /\b(?:first payment)\b/, key: "approval.anomaly_first_eur" },
];

/** Digits in groups of three, or digits without groups; then two decimals or none. Never a part of a longer number. */
const RULE_AMOUNT = "(?<![\\d.,])((?:\\d{1,3}(?:[.,\\s]\\d{3})+|\\d+)(?:[.,]\\d{2})?)(?![.,'\u2019]?\\d|\\s\\d{3}|\\s*(?:k|m|mln|mio|bn|mrd|million|billion|thousand|miljoen|miljard|duizend)\\b)";
const RULE_EUR = new RegExp(`(?:€|\\beur(?:os?)?)\\s*${RULE_AMOUNT}(?!\\p{L})|${RULE_AMOUNT}\\s*(?:€|eur(?:os?)?\\b)`, "giu");
/** A number beside the euro's mark or name, however it is written: one RULE_EUR does not read makes the whole rule unclear. */
const NEAR_EUR = /(?:€|\beur(?:os?)?)\s*\d|\d\p{L}?\s*(?:€|eur(?:os?)?\b)/giu;
/** An amount written in a rule, as EUR with two decimals: "€500", "€1500", "500 euro", "1,250.00", "1.250,00"; null otherwise. */
export function eurAmountOf(text: string): string | null {
  const read = [...text.matchAll(RULE_EUR)], m = read[0];
  if (read.length !== [...text.matchAll(NEAR_EUR)].length) return null;
  const raw = m?.[1] ?? m?.[2];
  if (!raw) return null;
  const dec = /[.,](\d{2})$/.exec(raw);
  // "12.345.67": the same mark for the thousands and the cents is no amount anyone can be sure of.
  if (dec && raw.slice(0, -3).includes(raw.at(-3)!)) return null;
  const whole = (dec ? raw.slice(0, -3) : raw).replace(/[.,\s]/g, "");
  if (!/^\d{1,9}$/.test(whole)) return null;
  return `${Number(whole)}.${dec ? dec[1] : "00"}`;
}

/**
 * A plain-language rule as a structured draft: "agents may pay alone up to €500" becomes { kind: limit, key:
 * ap.alone_eur, to: "500.00" }. Anything the grammar does not know is a draft marked unmapped, with why; never guessed.
 * The draft is a proposal the CFO files and signs; the text itself is data.
 */
export function ruleDraftOf(text: string): z.infer<typeof RuleDraft> {
  const t = text.toLowerCase();
  const hit = LIMIT_WORDS.find((w) => w.re.test(t));
  if (!hit) return { kind: "unmapped", why: "the rule names no limit Purser knows (pay alone, four eyes, new supplier, first payment)" };
  const to = eurAmountOf(text);
  if (!to) return { kind: "unmapped", why: "the rule names no amount in EUR" };
  return { kind: "limit", key: hit.key, to };
}

// ---- Talk: natural language to an intent, by a fixed grammar --------------------------------------------------------

export const Intent = z.discriminatedUnion("intent", [
  z.strictObject({ intent: z.literal("pay_invoice"), invoice_id: INVOICE_ID }),
  z.strictObject({ intent: z.literal("what_is_waiting") }),
  z.strictObject({ intent: z.literal("stop_all_agents") }),
  z.strictObject({ intent: z.literal("rule"), text: UntrustedText(500) }),
  z.strictObject({ intent: z.literal("help") }),
  // 13 Dec 2026: "would EUR 1,250 to a new supplier pass?": the dry run (src/lib/policySimulator.ts), nothing asked or paid.
  z.strictObject({ intent: z.literal("simulate"), amount_eur: z.string().regex(/^\d{1,12}(\.\d{1,2})?$/), payee: z.enum(["known", "new", "changed_account"]) }),
  // 13 Dec 2026: the day in a few sentences, from the company's records (cloud/src/headless/stats.ts briefOf). Read only.
  z.strictObject({ intent: z.literal("brief") }),
]);
export type Intent = z.infer<typeof Intent>;

/**
 * What a message asks, by Purser's own grammar: "pay invoice AP-0004", "what is waiting", "stop all agents", "rule:
 * agents may pay alone up to €200". Anything else is help. An optional model may be asked when the grammar finds
 * nothing, but its answer is parsed with Intent (zod) like any untrusted text, and no intent approves anything.
 */
/** A Dutch amount, "1.250,50" or "1250": thousands with dots, cents after a comma; as "1250.50". */
const dutchAmount = (w: string, f: string | undefined) => { const whole = w.replace(/\./g, ""); return whole.length <= 12 ? (f ? `${whole}.${f}` : whole) : null; };
/** 13 Dec 2026 (the owner is Dutch): the same few sentences in Dutch, by the same fixed grammar. */
function dutchIntentOf(m: string): Intent | null {
  const pay = /^(?:graag\s+)?betaal\s+(?:factuur\s+)?([A-Za-z]{1,6}-\d{1,8})\b/i.exec(m);
  if (pay) return { intent: "pay_invoice", invoice_id: pay[1]!.toUpperCase() };
  if (/^(?:wat\s+(?:staat er|wacht er|ligt er)\s*(?:klaar|open|op mij)?|wat moet ik (?:nog )?(?:tekenen|goedkeuren))\??$/i.test(m)) return { intent: "what_is_waiting" };
  if (/^(?:stop|pauzeer)\s+(?:alle\s+)?(?:de\s+)?agents?(?:\s+nu)?!?$/i.test(m)) return { intent: "stop_all_agents" };
  if (/^(?:hoe staan we ervoor|hoe gaat het|dagoverzicht|samenvatting|overzicht)(?:\s+van vandaag)?\??$/i.test(m)) return { intent: "brief" };
  if (/^(?:zou|gaat|kan|moet|wordt)\b/i.test(m) && /\b(?:door|goedgekeurd|nodig|tekenen|langs)/i.test(m)) {
    const x = /(?:€|eur\s*)\s*(\d{1,3}(?:\.\d{3})+|\d{1,12})(?:,(\d{1,2}))?|(\d{1,3}(?:\.\d{3})+|\d{1,12})(?:,(\d{1,2}))?\s*(?:eur|euro)\b/i.exec(m);
    const amount = x ? dutchAmount((x[1] ?? x[3])!, x[2] ?? x[4]) : null;
    if (amount) return { intent: "simulate", amount_eur: amount, payee: /\b(?:gewijzigde?|nieuwe?)\s+(?:bankrekening|rekening|iban)/i.test(m) ? "changed_account" : /\bnieuwe?\s+(?:leverancier|begunstigde)/i.test(m) ? "new" : "known" };
  }
  return null;
}

export function intentOf(message: string): Intent {
  const m = message.trim().slice(0, 500);
  const pay = /^(?:please\s+)?pay\s+(?:invoice\s+)?([A-Za-z]{1,6}-\d{1,8})\b/i.exec(m);
  if (pay) return { intent: "pay_invoice", invoice_id: pay[1]!.toUpperCase() };
  if (/^(?:what(?:'s| is)\s+(?:waiting|pending)|waiting|pending|what needs (?:me|my face id))\??$/i.test(m)) return { intent: "what_is_waiting" };
  if (/^(?:stop|pause|halt|freeze)\s+(?:all\s+)?(?:the\s+)?agents?(?:\s+now)?!?$/i.test(m)) return { intent: "stop_all_agents" };
  if (/^(?:(?:the\s+)?(?:daily\s+)?brief(?:ing)?|how are we doing|how(?:'s| is) (?:it|today|business) (?:going|looking)|status|today|summary|what (?:was|got) paid today)\??$/i.test(m)) return { intent: "brief" };
  const nl = dutchIntentOf(m);
  if (nl) return nl;
  // "would / will / does / can ... EUR 1,250.00 / €1250 / 1250 euro ... pass / need the CFO / need Face ID": a dry run.
  if (/^(?:would|will|does|do|can|is)\b/i.test(m) && /\b(?:pass|go through|need|needs|approv)/i.test(m)) {
    const x = /(?:€|eur\s*)\s*(\d{1,3}(?:,\d{3})+|\d{1,12})(?:\.(\d{1,2}))?|(\d{1,3}(?:,\d{3})+|\d{1,12})(?:\.(\d{1,2}))?\s*(?:eur|euro)s?\b/i.exec(m);
    if (x) {
      const whole = (x[1] ?? x[3])!.replace(/,/g, ""), frac = x[2] ?? x[4];
      if (whole.length <= 12) return { intent: "simulate", amount_eur: frac ? `${whole}.${frac}` : whole, payee: /\b(?:changed|new)\s+(?:bank|account|iban)/i.test(m) ? "changed_account" : /\bnew\s+(?:supplier|payee|vendor)/i.test(m) ? "new" : "known" };
    }
  }
  const rule = /^rule:\s*(.{3,})$/i.exec(m);
  if (rule) return { intent: "rule", text: rule[1]! };
  return { intent: "help" };
}

export const TALK_HELP = "Say: \"pay invoice AP-0004\" (a proposal for the CFO's Face ID), \"what is waiting\", \"stop all agents\" (a proposal the CFO signs), \"rule: agents may pay alone up to €200\" (a rule draft to sign), \"would €1,250 to a new supplier pass?\" (a dry run), or \"brief\" (the day in a few sentences). In Dutch too: \"betaal factuur AP-0004\", \"wat staat er klaar\", \"stop alle agents\", \"zou €1.250 naar een nieuwe leverancier doorgaan?\", \"hoe staan we ervoor\". Nothing is approved or paid from a chat: only the CFO's passkey over the exact terms.";
