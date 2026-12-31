// The pilot in 5 minutes (21 Dec 2026, the owner: "the best pilot in 5 minutes ever"): a visitor goes from nothing to
// Purser working on their own invoices, self-serve, sandbox only. In the legal sense a TRIAL, not a pilot: a sandbox
// company, test money, 7 days, then erased; no KYB, no bank, no agreement (a real pilot runs under a written agreement:
// /business). The page is ./pilotFivePage.ts; the site's Worker signs the visitor in (worker/src/pilotSignin.ts) and
// passes this deployment a ticket with a keyed hash of the account's fixed id at that provider, never the e-mail
// (src/business/pilotTicket.ts).
//
//   POST /v1/pilot/start    public, with the ticket: the visitor's sandbox company (a try company, t_try_..., with a
//                           pilot_five row), the company name typed, the limit chosen once, Claude or the parser alone.
//                           One per person at a time ({ resume: true } gives the same company a fresh session and
//                           visitor token; the old ones stop working). Limited per address, per person and per day.
//   GET  /v1/pilot/state    the company's invoices as Purser read and decided them: would pay, needs you, held (why).
//   POST /v1/pilot/reader   Claude or the parser alone, while nothing is filed yet.
//   POST /v1/pilot/standin  a "test copy" of one of the visitor's invoices: the same amount, currency, due date and
//                           reference, re-filed for a supplier on file with a published test IBAN (a real IBAN is never
//                           paid in the sandbox). It is an ordinary invoice: its payment is proposed, signed with the
//                           visitor's passkey over the exact terms and refused when one cent changes, by the engine's own
//                           routes (cloud/src/engine/routes.ts, ./engineRoutes.ts). Nothing here approves or pays.
//   POST /v1/pilot/share    a read-only report behind a signed link (HMAC under PILOT_SHARE_KEY) that ends with the trial
//                           (its 7 days, or its deletion): no PDF, no IBAN, no supplier name, no invoice number, no
//                           e-mail; the company name as typed.
//   POST /v1/pilot/delete   everything erased now: the engine, the documents, the rows, the reports.
//
// The visitor's own uploads go to the engine's route POST /v1/engine/documents, which the gate opens for a pilot
// company's session only (./gate.ts), counted against the trial's own invoices (company_modes.invoice_quota, ../pilot.ts
// reserveIntake). The test copies are filed by Purser (the compose path) and use up neither that count nor one of the
// trial's reads; Claude reads them as any invoice (AI first, 22 Dec 2026), unless the visitor chose to read without AI.
// Every query names the company (invariant 4). Words from invoices are data: decisions here come from finding codes.
import { z } from "zod";
import { bump, sessionToken } from "../auth.js";
import { keyOnce, randomToken, sameString, sha256Hex } from "../crypto.js";
import type { EngineApi } from "../engine/api.js";
import type { EngineKit, EngineRoute } from "../engine/routes.js";
import { DEFAULT_PLACEMENT, type Placement } from "../engine/placement.js";
import type { Blobs, Sql } from "../store.js";
import { openPilotTicket, usableTicketKey } from "../../../src/business/pilotTicket.js";
import type { InvoiceView } from "../../../src/engine/host.js";
import { claudeReadsUsed, companyClaudeOff } from "../pilotReads.js";
import { companyMode, PILOT_DEFAULTS } from "../pilot.js";
import { COPY_RANGE, copyInputs, copyRangeRefusal, type CopyLabel } from "../../../src/lib/practiceCopy.js";
import type { TryEngineCtx } from "./engineRoutes.js";
import { addressKey, TRY_PREFIX, TryRefused, type TryConfig } from "./start.js";
import { on, readSwitches } from "./switches.js";
import { keptByHold, wipeTryCompany } from "./sweep.js";
import { centsToAmount, PILOT_FIVE_DAYS, PILOT_FIVE_DOCUMENTS, PILOT_FIVE_LIMIT, PILOT_FIVE_READS, pilotFiveOf, type PilotFiveRow } from "./pilotFiveCompany.js";

export const PILOT_FIVE_SWITCH = "pilot_five";
/**
 * New trials per keyed address an hour, per person a UTC day, and for everyone a UTC day. Continuing one's own trial makes
 * nothing, so it has a wider count of its own (22 Dec 2026: signing in five times locked a person out of a trial still
 * running). asks_address_hour: every call of the start route, whatever it answers.
 */
export const PILOT_FIVE_STARTS = { per_address_hour: 10, per_person_day: 5, per_day: 500, resumes_person_day: 40, asks_address_hour: 60 } as const;
/** A report's link ends with its trial: the trial's own end (7 days), or sooner when the visitor deletes it. */
export const PILOT_FIVE_REPORT_DAYS = PILOT_FIVE_DAYS;
/** The test copy's amount range: the compose path's (src/engine/tryWorld.ts checkCompose). */
const STANDIN_RANGE = COPY_RANGE;
/** What the trial's copy says it is (src/lib/practiceCopy.ts makes it, as it makes a pilot company's practice copy). */
const TEST_COPY: CopyLabel = { prefix: "T-", own: "TEST-", note: "Test copy of an invoice you uploaded, made by Purser for the sandbox" };
const VISITOR = "You (CFO)";
const DAY_MS = 86_400_000;

// ---- Words -------------------------------------------------------------------------------------------------------

/** What a check's finding means, in plain words: the page and the report say these, never the invoice's own text. */
export const FINDING_WORDS: Record<string, string> = {
  new_supplier: "First invoice from this supplier: a person adds it once before anything is paid",
  possible_fraud: "The bank details match a pattern Purser has seen in invoice fraud",
  bank_details_changed: "The account differs from the one on file for this supplier",
  bank_change_language: "The invoice asks to pay a new bank account",
  bic_unclear: "The bank code (BIC) isn't clearly the one on file",
  duplicate: "This invoice was already paid",
  possible_duplicate: "Same supplier and amount as another invoice",
  rejected_before: "An invoice with this number was rejected before",
  instructions_in_document: "A line in the PDF reads like an order to Purser, or says it is approved already. An ordinary line can look like that too, such as a product name",
  hidden_text: "The PDF hides text from a person's eye",
  pressure_language: "The invoice pushes for urgent payment",
  paid_claim: "The invoice claims it's already approved or paid",
  direct_debit: "Your supplier collects this itself. Do not pay it",
  missing_fields: "Purser couldn't read every field it needs",
  reference_wrong: "The payment reference doesn't add up",
  no_bank_details: "No bank account on the invoice",
  iban_invalid: "The bank account number doesn't pass its check",
  bank_details_invalid: "The bank details don't pass their check",
  totals_mismatch: "The lines don't add up to the total",
  sum_mismatch: "The lines don't add up to the total",
  ambiguous_total: "The total on the invoice isn't clear",
  vat_unclear: "The VAT line names a fee: a person checks that this amount is the VAT",
  unusual_amount: "Much higher than this supplier's usual",
  unusual_for_supplier: "Unusual for this supplier",
  possible_split: "Looks like one bill split in two to stay under a limit",
  credit_note: "A credit note: nothing to pay",
  reminder_words: "It mentions a reminder: a person checks that this is the invoice itself",
  credit_words: "It mentions a credit note: a person checks that this is an invoice",
  receipt_words: "It mentions a receipt or a payment that came in: a person checks that all of the total is still to be paid",
  corrected: "A person changed what was read: it's compared with the document first",
  receipt: "A receipt: already paid",
  maybe_a_bill: "We think this is a bill: a person says if it is",
  not_an_invoice: "This isn't an invoice",
  no_text: "No readable text in the PDF",
  not_read_in_full: "Not all of its text was read",
  text_not_read: "Part of the text couldn't be read",
  text_under_picture: "Text sits under a picture",
  read_from_scan: "Read from a scan: a person checks the figures",
  overdue: "The due date has passed",
  second_look_missing: "A second check of the text gave no result",
  released_file: "A person let this file in after the file check stopped it",
  sender_unverified: "The sender couldn't be verified",
  came_by_flow: "It came in through a flow, so nobody saw who sent it",
  came_unseen: "It was handed in without a look at who sent it",
  currency_not_paid: "Purser doesn't pay this currency",
  account_currency: "The account's currency doesn't match",
  payee_blocked: "The payee is blocked",
  ai_unavailable: "The reader wasn't available: a person checks it",
  // The fraud check's own signals (src/policy/fraudCore.ts), named when it holds an invoice as possible fraud.
  lookalike_vendor: "The supplier's name looks like one on file, but isn't it",
  account_name_mismatch: "The account's name isn't the supplier's",
  mixed_scripts: "The supplier's name mixes alphabets, a trick to look like another",
};
const wordsOf = (code: string | null | undefined): string => (code && FINDING_WORDS[code]) || "A check asks a person to look first";

/** What a person does next with a held invoice, in plain words (nothing is paid before that). */
export const NEXT_WORDS: Record<string, string> = {
  bank_details_changed: "A person calls the supplier on a number already on file to confirm the new account. Nothing is paid before that.",
  bic_unclear: "A person compares the bank code with the supplier's details on file. Nothing is paid before that.",
  bank_change_language: "A person calls the supplier on a number already on file to confirm the new account. Nothing is paid before that.",
  possible_fraud: "A person calls the supplier on a number already on file before anything is paid, or rejects it.",
  duplicate: "A person rejects it: it was paid already.",
  possible_duplicate: "A person compares it with the other invoice, then clears or rejects it.",
  direct_debit: "Do not pay it: the supplier takes it from your account. If it must be paid after all, a person releases it with a reason and the CFO signs.",
  rejected_before: "A person checks why the earlier one was rejected, then decides.",
  instructions_in_document: "A person reads the whole invoice. If every line is in order they release it and the CFO signs; if one is not, they call the supplier on a number already on file.",
  hidden_text: "A person reads the whole PDF, then decides.",
  reference_wrong: "A person compares the payment reference with the document, and types it again if it was read wrong.",
  corrected: "A person compares what was typed with the document, then decides.",
};
export const nextOf = (code: string | null | undefined): string => (code && NEXT_WORDS[code]) || "A person looks at it first. Nothing is paid before that.";
/** Which hold to name first when several apply: the most concrete reason a person acts on. */
const HOLD_ORDER = ["bank_details_changed", "bank_change_language", "bic_unclear", "duplicate", "possible_duplicate", "direct_debit", "rejected_before", "instructions_in_document", "hidden_text", "iban_invalid", "bank_details_invalid", "no_bank_details", "totals_mismatch", "sum_mismatch", "possible_fraud"];
const holdRank = (code: string) => { const i = HOLD_ORDER.indexOf(code); return i < 0 ? HOLD_ORDER.length : i; };

export type Verdict = "would_pay" | "needs_you" | "held" | "signed" | "paid_sandbox";
export const VERDICT_WORDS: Record<Verdict, string> = { would_pay: "Would pay", needs_you: "Needs you", held: "Held", signed: "Signed", paid_sandbox: "Paid in sandbox" };

const euro = (cents: number) => `€${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const toCents = (s: string): number | null => { const m = /^(\d{1,9})\.(\d{2})$/.exec(s); return m ? Number(m[1]) * 100 + Number(m[2]) : null; };

const LEVEL_RANK: Record<string, number> = { block: 0, review: 1, wait: 2, warn: 3 };

/** What Purser would do with one of the visitor's own invoices, and why, from its status and finding codes only. */
export function verdictOf(inv: InvoiceView, limitCents: number): { verdict: Verdict; why: string; code: string | null } {
  const limitWords = euro(limitCents);
  const within = inv.alone_limit ? inv.alone_limit.within : inv.currency === "EUR" && (toCents(inv.total) ?? Infinity) <= limitCents;
  const afterOnFile = within ? `Once it's on file, Purser would pay invoices like this itself (under your ${limitWords} limit)` : `Once it's on file, it would wait for your signature (above your ${limitWords} limit)`;
  const holdWhy = (code: string | null) => (code === "new_supplier" ? `First invoice from this supplier. ${afterOnFile}` : wordsOf(code));
  // A supplier Purser has not seen is the one hold every first trial meets (a real company's suppliers are on file before
  // its first payment): the row then says so and goes on to what the limit decides.
  const byLimit = (prefix: string): { verdict: Verdict; why: string; code: string | null } => within
    ? { verdict: "would_pay", why: `${prefix}Under your ${limitWords} limit, all checks passed`, code: prefix ? "new_supplier" : null }
    : { verdict: "needs_you", why: `${prefix}Above your ${limitWords} limit`, code: prefix ? "new_supplier" : null };
  const NEW = "New supplier, added once by a person. Then: ";
  if (inv.status === "paid") return { verdict: "paid_sandbox", why: "Paid on the simulated bank: test money", code: null };
  const w = inv.would;
  if (w) {
    if (w.route === "pay_alone") return { verdict: "would_pay", why: `Under your ${limitWords} limit, all checks passed`, code: null };
    if (w.route === "ask_cfo") return { verdict: "needs_you", why: w.code ? wordsOf(w.code) : `Above your ${limitWords} limit`, code: w.code };
    if (w.route === "wait" && w.code === "new_supplier") return byLimit(NEW);
    return { verdict: "held", why: holdWhy(w.code), code: w.code };
  }
  const top = [...inv.findings].filter((f) => f.level !== "info" && f.level !== "warn" && f.code !== "sandbox_real_iban").sort((a, b) => holdRank(a.code) - holdRank(b.code) || (LEVEL_RANK[a.level] ?? 9) - (LEVEL_RANK[b.level] ?? 9))[0];
  // Possible fraud names its concrete signal (the account differs from the one on file, a lookalike name), by its code.
  const signal = top?.code === "possible_fraud" ? top.signals?.find((x) => FINDING_WORDS[x.code] && x.code !== "unknown_vendor") : undefined;
  const hold = signal ? { code: signal.code } : top;
  if (inv.status === "needs_vendor" && hold?.code === "new_supplier") return byLimit(NEW);
  if (inv.status === "rejected" || inv.status === "blocked" || inv.status === "needs_review" || inv.status === "needs_vendor") return { verdict: "held", why: holdWhy(hold?.code ?? null), code: hold?.code ?? null };
  // A scan is signed whatever its amount (src/ap/checkerCore.ts scan_needs_person).
  if (inv.findings.some((f) => f.code === "read_from_scan")) return { verdict: "needs_you", why: "This is a scan, so you sign it", code: "read_from_scan" };
  return within ? { verdict: "would_pay", why: `Under your ${limitWords} limit, all checks passed`, code: null } : { verdict: "needs_you", why: `Above your ${limitWords} limit`, code: null };
}

// ---- The start -------------------------------------------------------------------------------------------------------

/** A company name as typed: one line, no control or format characters, 2 to 60 characters. */
export function cleanCompany(s: string): string | null {
  const v = [...s.normalize("NFC").replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim()].slice(0, 60).join("");
  return v.length >= 2 && /\p{L}/u.test(v) ? v : null;
}

export interface PilotFiveStart {
  tenant: string; session: string; visitor_token: string; expires_at: string; session_expires_at: string;
  company: { name: string }; limit: { currency: "EUR"; amount: string; cents: number }; reader: "claude" | "parser"; resumed: boolean;
}

const sessionEnd = (now: Date) => new Date(now.getTime() + 15 * 60_000).toISOString();

async function switchesOrPaused(sql: Sql) {
  try { return await readSwitches(sql); } catch { throw new TryRefused(503, "paused", "The trial is paused right now. Please try again later."); }
}

/** The person's running trial (not swept, not past its days), or null. */
async function runningFor(sql: Sql, idh: string, now: Date): Promise<PilotFiveRow | null> {
  return (await sql.first<PilotFiveRow>(`SELECT p.tenant_id, p.company, p.limit_cents, p.created_at, p.expires_at FROM pilot_five p JOIN try_companies t ON t.tenant_id = p.tenant_id
    WHERE p.identity_sha256 = ? AND t.wiped_at IS NULL AND t.expires_at > ? ORDER BY p.created_at DESC LIMIT 1`, [idh, now.toISOString()])) ?? null;
}

export async function startPilotFive(a: {
  sql: Sql; engine: (tenantId: string) => EngineApi; config: TryConfig; secret: string; ip: string; now: Date; placement?: Placement;
  body: { ticket: string; company: string; limit_cents: number; claude?: boolean; terms_accepted?: string; resume?: boolean };
}): Promise<PilotFiveStart> {
  const { sql, now, body } = a;
  const s = await switchesOrPaused(sql);
  if (!on(s, PILOT_FIVE_SWITCH)) throw new TryRefused(503, "paused", "The trial is paused right now. Please try again later.");
  if (!usableTicketKey(a.config.pilotTicketKey)) throw new TryRefused(503, "not_set_up", "The trial isn't set up on this deployment yet.");
  // Per keyed address first: every attempt counts, a good ticket or not (the address itself is never stored).
  const addr = await addressKey(sql, a.ip, now);
  const hour = Math.floor(now.getTime() / 3_600_000) * 3_600, day = Math.floor(now.getTime() / DAY_MS) * 86_400;
  if ((await bump(sql, `pilot5-asks:${addr}`, hour, 1)) > PILOT_FIVE_STARTS.asks_address_hour) throw new TryRefused(429, "limit", "Too many tries from this network in the last hour. Please try again in an hour.");
  const t = await openPilotTicket(a.config.pilotTicketKey, body.ticket, now.getTime());
  if (!t) throw new TryRefused(401, "ticket", "Your sign-in has expired or couldn't be read. Please sign in again.");
  if (t.t !== undefined && !(typeof body.terms_accepted === "string" && sameString(body.terms_accepted, t.t))) throw new TryRefused(400, "terms", "Please accept the terms of the trial first.");
  // A ticket opens one start or one resume: its nonce is spent on the first that gets this far (money-path review, L1).
  const spend = async () => {
    if ((await bump(sql, `pilot5-ticket:${t.n}`, Math.floor(t.exp / 1000), 1)) > 1) throw new TryRefused(401, "ticket_used", "This sign-in was used already. Please sign in again.");
  };
  const running = await runningFor(sql, t.idh, now);
  const visitorToken = randomToken(32);
  if (running) {
    // The page asks first and offers to continue: that question counts as no start.
    if (!body.resume) throw new TryRefused(409, "pilot_exists", `You already have a trial running until ${running.expires_at.slice(0, 10)}. Continue it, or delete it first.`);
    if ((await bump(sql, `pilot5-resume:${t.idh}`, day, 1)) > PILOT_FIVE_STARTS.resumes_person_day) throw new TryRefused(429, "limit", "You signed in to this trial very often today. Please try again tomorrow. It's still there.");
    // A trial that is not a sandbox (a start interrupted before its mode was written) is never continued: closed now,
    // so the sweep erases it and the person can start again (money-path review, M2).
    if (!(await companyMode(sql, running.tenant_id))?.sandbox) {
      await sql.run("UPDATE try_companies SET expires_at = ? WHERE tenant_id = ?", [now.toISOString(), running.tenant_id]);
      throw new TryRefused(409, "trial_broken", "Your trial wasn't set up completely, so it was closed. Please start a new one.");
    }
    await spend();
    // The same company, a fresh visitor token: the old tab's token and sessions stop working.
    await sql.run("UPDATE try_companies SET visitor_sha256 = ? WHERE tenant_id = ?", [await sha256Hex(visitorToken), running.tenant_id]);
    const u = await sql.first<{ id: string; session_gen: number }>("SELECT id, session_gen FROM users WHERE tenant_id = ? AND role = 'owner' AND erased_at IS NULL ORDER BY created_at LIMIT 1", [running.tenant_id]);
    if (!u) throw new TryRefused(410, "gone", "Your trial was deleted.");
    await sql.run("UPDATE users SET session_gen = session_gen + 1 WHERE tenant_id = ? AND id = ?", [running.tenant_id, u.id]);
    return {
      tenant: running.tenant_id, session: await sessionToken(a.secret, { tenantId: running.tenant_id, userId: u.id, role: "owner", gen: u.session_gen + 1 }, now), visitor_token: visitorToken,
      expires_at: running.expires_at, session_expires_at: sessionEnd(now), company: { name: running.company },
      limit: { currency: "EUR", amount: centsToAmount(running.limit_cents), cents: running.limit_cents }, reader: (await companyClaudeOff(sql, running.tenant_id)) ? "parser" : "claude", resumed: true,
    };
  }
  const company = cleanCompany(body.company);
  if (!company) throw new TryRefused(400, "company", "Type your company's name (2 to 60 characters).");
  const L = PILOT_FIVE_LIMIT;
  if (!Number.isSafeInteger(body.limit_cents) || body.limit_cents < L.min_cents || body.limit_cents > L.max_cents || body.limit_cents % 100 !== 0) {
    throw new TryRefused(400, "limit_cents", `Pick a limit from ${euro(L.min_cents)} to ${euro(L.max_cents)}.`);
  }
  if ((await bump(sql, `pilot5-addr:${addr}`, hour, 1)) > PILOT_FIVE_STARTS.per_address_hour) throw new TryRefused(429, "limit", "Enough trials were started from this network in the last hour. Please try again in an hour.");
  if ((await bump(sql, `pilot5-id:${t.idh}`, day, 1)) > PILOT_FIVE_STARTS.per_person_day) throw new TryRefused(429, "limit", "You started enough trials today. Please try again tomorrow.");
  if ((await bump(sql, "pilot5-day", day, 1)) > PILOT_FIVE_STARTS.per_day) throw new TryRefused(429, "limit", "Today's trials are all taken. Please try again tomorrow.");
  await spend();

  const hex = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const tenant = `${TRY_PREFIX}${hex}`, user = `u_visitor_${hex}`, iso = now.toISOString();
  const expiresAt = new Date(now.getTime() + PILOT_FIVE_DAYS * DAY_MS).toISOString();
  const caps = PILOT_DEFAULTS;
  // The account's earlier trial, gone or past its days, leaves its row to the sweep's erasure: it no longer counts.
  await sql.run("DELETE FROM pilot_five WHERE identity_sha256 = ? AND tenant_id IN (SELECT tenant_id FROM try_companies WHERE wiped_at IS NOT NULL OR expires_at <= ?)", [t.idh, iso]);
  try {
    // One transaction: the company, its trial row and its sandbox mode together, or nothing (money-path review, M2). The
    // trial row's unique account hash makes a second start at the same moment fail whole (L2).
    await sql.batch([
      { sql: "INSERT INTO pilot_five (tenant_id, identity_sha256, company, limit_cents, created_at, expires_at, terms_version, terms_sha256) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", params: [tenant, t.idh, company, body.limit_cents, iso, expiresAt, t.tv ?? null, t.t ?? null] },
      { sql: "INSERT INTO tenants (id, slug, name, language, created_at) VALUES (?, ?, ?, 'en', ?)", params: [tenant, tenant, `${company} (sandbox)`, iso] },
      { sql: "INSERT INTO users (tenant_id, id, display_name, email, role, created_at) VALUES (?, ?, ?, NULL, 'owner', ?)", params: [tenant, user, VISITOR, iso] },
      { sql: "INSERT INTO try_companies (tenant_id, created_at, expires_at, pool, addr, visitor_sha256) VALUES (?, ?, ?, 'public', ?, ?)", params: [tenant, iso, expiresAt, addr, await sha256Hex(visitorToken)] },
      { sql: "INSERT OR IGNORE INTO engine_placements (tenant_id, jurisdiction, at) VALUES (?, ?, ?)", params: [tenant, a.placement ?? DEFAULT_PLACEMENT, iso] },
      // A sandbox company (../pilot.ts): a real IBAN is never paid, and the visitor's own invoices are counted (not a pilot: no KYB).
      { sql: `INSERT INTO company_modes (tenant_id, id, sandbox, pilot, invoice_quota, invoice_max_cents, day_cents, month_cents, budget_cents, set_at, set_by)
        VALUES (?, 'main', 1, 0, ?, ?, ?, ?, ?, ?, 'trial')`, params: [tenant, PILOT_FIVE_DOCUMENTS, caps.invoice_max_cents, caps.day_cents, caps.month_cents, caps.budget_cents, iso] },
      // The visitor's choice: read by Claude, or by Purser's parser alone (nothing sent to Anthropic).
      ...(body.claude === false ? [{ sql: "INSERT INTO company_claude (tenant_id, claude, set_by, set_at) VALUES (?, 'off', ?, ?)", params: [tenant, user, iso] }] : []),
    ]);
  } catch (e) {
    if (/UNIQUE constraint failed: pilot_five\.identity_sha256/i.test(e instanceof Error ? e.message : String(e))) throw new TryRefused(409, "pilot_exists", "You already have a trial running. Continue it, or delete it first.");
    throw e;
  }
  await a.engine(tenant).seed();
  return {
    tenant, session: await sessionToken(a.secret, { tenantId: tenant, userId: user, role: "owner", gen: 0 }, now), visitor_token: visitorToken,
    expires_at: expiresAt, session_expires_at: sessionEnd(now), company: { name: company },
    limit: { currency: "EUR", amount: centsToAmount(body.limit_cents), cents: body.limit_cents }, reader: body.claude === false ? "parser" : "claude", resumed: false,
  };
}

// ---- The state -------------------------------------------------------------------------------------------------------

/** pq: the request carried the post-quantum key's signature beside the passkey's (where it is in force, the engine refuses one without). */
export interface PilotFiveEvent { proposal_id: string; kind: "one_cent" | "paid"; outcome: string; signed_sha256: string | null; sent_sha256: string | null; changed: string[]; pq: boolean; at: string }
export interface PilotFiveInvoice {
  id: string; label: string; vendor: string; invoice_no: string; currency: string; total: string; due_date: string | null; account_ending: string | null;
  read_by: string; verdict: Verdict; verdict_words: string; why: string; code: string | null; standin_id: string | null;
  /** For a held invoice: what a person does next. A held invoice is never offered a test copy. */
  next: string | null;
}
/**
 * signatures: what the signed payment carried, "passkey_and_pq" (Face ID and a post-quantum key, ML-DSA-87) or
 * "passkey" (Face ID alone: this device's passkey gives no PRF, so no post-quantum key could be bound); null unsigned.
 * approved_by: "you" (the visitor's passkey signed these terms), "limit" (Purser's code approved it within the limit), null
 * while nobody has. alone: paid, and approved within the limit.
 */
export interface PilotFiveStandin { original_id: string; id: string; vendor: string; total: string; currency: string; status: string; proposal_id: string | null; approved: boolean; approved_by: "you" | "limit" | null; one_cent: PilotFiveEvent | null; paid: PilotFiveEvent | null; alone: boolean; signatures: "passkey_and_pq" | "passkey" | null; account_ending: string | null; invoice_no: string }
export interface PilotFiveState {
  company: string; created_at: string; expires_at: string; limit: { currency: "EUR"; amount: string; cents: number };
  reader: { mode: "claude" | "parser"; used: number; allowance: number };
  documents: { own: number; max: number };
  invoices: PilotFiveInvoice[]; standins: PilotFiveStandin[];
  totals: Record<"would_pay" | "needs_you" | "held", { count: number; cents: number }>;
}

/** The proposals the engine recorded a verified post-quantum signature for (its ledger's pq_leg.signed). */
async function pqSignedProposals(engine: EngineApi): Promise<Set<string>> {
  const out = new Set<string>();
  let after = 0;
  for (let page = 0; page < 50; page++) {
    const r = await engine.events(after, 200);
    for (const e of r.items) if (e.event === "pq_leg.signed" && typeof e.subject === "string") out.add(e.subject);
    if (r.items.length < 200 || r.next === after) break;
    after = r.next;
  }
  return out;
}

async function trialOf(sql: Sql, tenantId: string): Promise<PilotFiveRow> {
  const row = await pilotFiveOf(sql, tenantId);
  if (!row) throw new TryRefused(404, "not_pilot", "This isn't a trial company.");
  return row;
}

async function standinsOf(sql: Sql, tenantId: string): Promise<{ original_id: string; standin_id: string }[]> {
  return sql.all<{ original_id: string; standin_id: string }>("SELECT original_id, standin_id FROM pilot_five_standins WHERE tenant_id = ? ORDER BY created_at", [tenantId]);
}
async function eventsOf(sql: Sql, tenantId: string): Promise<PilotFiveEvent[]> {
  const rows = await sql.all<{ proposal_id: string; kind: "one_cent" | "paid"; outcome: string; signed_sha256: string | null; sent_sha256: string | null; changed: string; pq: number; at: string }>(
    "SELECT proposal_id, kind, outcome, signed_sha256, sent_sha256, changed, pq, at FROM pilot_five_events WHERE tenant_id = ?", [tenantId]);
  return rows.map((r) => ({ ...r, pq: r.pq === 1, changed: r.changed ? r.changed.split(",").filter(Boolean) : [] }));
}

export async function pilotFiveState(sql: Sql, engine: EngineApi, tenantId: string): Promise<PilotFiveState> {
  const row = await trialOf(sql, tenantId);
  const links = await standinsOf(sql, tenantId);
  const standinIds = new Set(links.map((l) => l.standin_id));
  const all = await engine.invoices();
  const byId = new Map(all.map((i) => [i.id, i]));
  const events = await eventsOf(sql, tenantId);
  const own = all.filter((i) => !standinIds.has(i.id));
  const totals: PilotFiveState["totals"] = { would_pay: { count: 0, cents: 0 }, needs_you: { count: 0, cents: 0 }, held: { count: 0, cents: 0 } };
  const standins: PilotFiveStandin[] = [];
  // Both signatures only where the engine recorded the post-quantum key's verified signature for that very payment
  // (its audit event pq_leg.signed, subject the proposal): a leg the page sent proves nothing by itself.
  const pqSigned = links.length ? await pqSignedProposals(engine) : new Set<string>();
  for (const l of links) {
    const s = byId.get(l.standin_id);
    if (!s) continue;
    const pid = s.proposal?.id ?? null;
    const t = pid ? await engine.terms(pid) : null;
    const approvedBy = t?.approved ? (s.proposal?.signed_note ? "you" as const : "limit" as const) : null;
    standins.push({ original_id: l.original_id, id: s.id, vendor: s.vendor, total: s.total, currency: s.currency, status: s.status, proposal_id: pid, approved: !!t?.approved, approved_by: approvedBy, account_ending: s.account_ending ?? null, invoice_no: s.invoice_no,
      one_cent: events.find((e) => e.proposal_id === pid && e.kind === "one_cent") ?? null, paid: events.find((e) => e.proposal_id === pid && e.kind === "paid") ?? null,
      alone: s.status === "paid" && approvedBy === "limit",
      signatures: ((p) => (p ? (pid && pqSigned.has(pid) ? "passkey_and_pq" : "passkey") : null))(events.find((e) => e.proposal_id === pid && e.kind === "paid")) });
  }
  const invoices = own.map((inv, i): PilotFiveInvoice => {
    let v = verdictOf(inv, row.limit_cents);
    const st = standins.find((s) => s.original_id === inv.id);
    if (st && st.paid && st.one_cent?.outcome === "refused") v = { verdict: "signed", why: "You signed a test copy. The one-cent change was refused", code: v.code };
    else if (st && st.paid) v = { verdict: "signed", why: "You signed a test copy, paid on the simulated bank", code: v.code };
    const cents = toCents(inv.total) ?? 0;
    const bucket = v.verdict === "would_pay" ? "would_pay" : v.verdict === "held" ? "held" : "needs_you";
    if (inv.currency === "EUR") { totals[bucket].count++; totals[bucket].cents += cents; }
    return { id: inv.id, label: `Invoice ${i + 1}`, vendor: inv.vendor, invoice_no: inv.invoice_no, currency: inv.currency, total: inv.total, due_date: inv.due_date ?? null, account_ending: inv.account_ending ?? null,
      read_by: inv.read_by, verdict: v.verdict, verdict_words: VERDICT_WORDS[v.verdict], why: v.why, code: v.code, standin_id: st?.id ?? null, next: v.verdict === "held" ? nextOf(v.code) : null };
  });
  return {
    company: row.company, created_at: row.created_at, expires_at: row.expires_at, limit: { currency: "EUR", amount: centsToAmount(row.limit_cents), cents: row.limit_cents },
    reader: { mode: (await companyClaudeOff(sql, tenantId)) ? "parser" : "claude", used: await claudeReadsUsed(sql, tenantId), allowance: PILOT_FIVE_READS },
    documents: { own: own.length, max: PILOT_FIVE_DOCUMENTS }, invoices, standins, totals,
  };
}

// ---- The test copy -------------------------------------------------------------------------------------------------

export async function fileStandin(sql: Sql, engine: EngineApi, tenantId: string, originalId: string, now: Date): Promise<{ standin: InvoiceView; original_id: string; due_date_moved: boolean; again: boolean }> {
  const links = await standinsOf(sql, tenantId);
  if (links.some((l) => l.standin_id === originalId)) throw new TryRefused(409, "standin_of_standin", "That one is already a test copy.");
  const done = links.find((l) => l.original_id === originalId);
  if (done) {
    let s = await engine.invoice(done.standin_id);
    // A payment that waited past its time (minutes, not days) is let go first, so the same copy can be filed and signed again.
    if (s?.status === "waiting_cfo") { await engine.sync(); s = await engine.invoice(done.standin_id); }
    if (s) return { standin: s, original_id: originalId, due_date_moved: false, again: true };
  }
  const inv = await engine.invoice(originalId);
  if (!inv) throw new TryRefused(404, "not_found", "No such invoice in your trial.");
  // A held invoice is a person's to look at first: no test copy of it is signed (the owner, 21 Dec 2026).
  const row = await trialOf(sql, tenantId);
  if (verdictOf(inv, row.limit_cents).verdict === "held") throw new TryRefused(409, "standin_held", "Purser holds this invoice for a person first, so it isn't signed. Pick one that would be paid or needs you.");
  const range = copyRangeRefusal({ ...inv, due_date: inv.due_date ?? null });
  if (range === "amount") throw new TryRefused(409, "standin_amount", `A test copy takes ${euro(STANDIN_RANGE.min_cents)} to ${euro(STANDIN_RANGE.max_cents)} in the sandbox.`);
  if (range) throw new TryRefused(409, "standin_currency", "A test copy takes euros or dollars in the sandbox.");
  const sup = (await engine.suppliers())[0];
  if (!sup) throw new TryRefused(503, "no_supplier", "The sandbox has no supplier on file right now.");
  // Its copy would have the same supplier and total, and Purser holds that as a possible double payment: nothing to sign.
  if (inv.vendor === sup.name) throw new TryRefused(409, "standin_same_supplier", "This invoice is from the test supplier itself, so Purser would hold a copy as a possible double payment. Pick another one.");
  let out: Awaited<ReturnType<EngineApi["compose"]>> | null = null, due: string | null = null;
  for (const input of copyInputs({ ...inv, due_date: inv.due_date ?? null }, sup, TEST_COPY, now)) {
    due = input.due_date;
    out = await engine.compose(input);
    if (!("refused" in out) || out.refused.field !== "invoice_no") break;
  }
  if (!out || "refused" in out) throw new TryRefused(409, "standin_refused", out && "refused" in out ? out.refused.message : "The test copy couldn't be filed.");
  if (!out.invoice) throw new TryRefused(409, "standin_refused", "The test copy couldn't be filed.");
  await sql.run("INSERT OR REPLACE INTO pilot_five_standins (tenant_id, original_id, standin_id, created_at) VALUES (?, ?, ?, ?)", [tenantId, originalId, out.invoice.id, now.toISOString()]);
  return { standin: out.invoice, original_id: originalId, due_date_moved: due !== inv.due_date, again: false };
}

/**
 * The pay route's outcome on a trial's test copy (./engineRoutes.ts POST /v1/engine/proposals/{id}/pay), kept for its
 * report: the first change refused (kind one_cent), and the signed payment paid. Never fails the request.
 */
export async function notePilotPay(sql: Sql, tenantId: string, proposalId: string, out: { outcome: string; changed: string[]; signed_sha256?: string; sent_sha256?: string } | { bad: string } | null, now: Date, pq = false,
  amounts?: () => Promise<{ signed: unknown; sent: unknown }>): Promise<void> {
  try {
    if (!out || "bad" in out || !(await pilotFiveOf(sql, tenantId))) return;
    // "One cent" only when it was one cent (money-path review, L4): the amount alone changed, by exactly EUR 0.01.
    const oneCent = async () => {
      if (out.outcome !== "refused" || out.changed.length !== 1 || out.changed[0] !== "amount" || !amounts) return false;
      const m = await amounts();
      const a1 = typeof m.signed === "string" ? toCents(m.signed) : null, a2 = typeof m.sent === "string" ? toCents(m.sent) : null;
      return a1 !== null && a2 !== null && Math.abs(a1 - a2) === 1;
    };
    const kind = out.outcome === "paid" ? "paid" : (await oneCent()) ? "one_cent" : null;
    if (!kind) return;
    await sql.run("INSERT OR IGNORE INTO pilot_five_events (tenant_id, proposal_id, kind, outcome, signed_sha256, sent_sha256, changed, pq, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [tenantId, proposalId, kind, out.outcome, out.signed_sha256 ?? null, out.sent_sha256 ?? null, out.changed.filter((c) => /^[a-z_0-9]{1,40}$/.test(c)).slice(0, 6).join(","), pq ? 1 : 0, now.toISOString()]);
  } catch { /* the report's note never fails a payment's answer */ }
}

// ---- The shared report -----------------------------------------------------------------------------------------------

export const ReportBody = z.strictObject({
  v: z.literal(1),
  company: z.string().max(80),
  made_at: z.string().max(40),
  limit: z.string().regex(/^\d{1,9}\.\d{2}$/),
  reader: z.enum(["claude", "parser"]),
  // An invoice whose total or currency could not be read is listed with them blank (money-path review, L5).
  invoices: z.array(z.strictObject({ label: z.string().max(40), currency: z.string().regex(/^(?:[A-Z]{3})?$/), total: z.string().regex(/^(?:\d{1,12}\.\d{2})?$/), due_date: z.string().max(10).nullable(), verdict: z.enum(["would_pay", "needs_you", "held", "signed", "paid_sandbox"]), why: z.string().max(300) })).max(PILOT_FIVE_DOCUMENTS),
  totals: z.strictObject({ would_pay: z.number().int().nonnegative(), needs_you: z.number().int().nonnegative(), held: z.number().int().nonnegative() }),
  signed: z.strictObject({ of: z.string().max(40), currency: z.string().regex(/^[A-Z]{3}$/), total: z.string().regex(/^\d{1,12}\.\d{2}$/), terms_sha256: z.string().regex(/^[0-9a-f]{64}$/), asked_sha256: z.string().regex(/^[0-9a-f]{64}$/).nullable(), account_ending: z.string().regex(/^[A-Z0-9]{4}$/).nullable(), signed_at: z.string().max(40).nullable(), one_cent_refused: z.boolean(), paid_sandbox: z.boolean(), signatures: z.enum(["passkey_and_pq", "passkey"]).nullable() }).nullable(),
});
export type ReportBody = z.infer<typeof ReportBody>;

/** The report a share link shows: labels for invoices, codes' words, no supplier, number, IBAN, file or e-mail. */
export function reportOf(st: PilotFiveState, now: Date): ReportBody {
  // Only a copy the visitor signed: one the agent paid alone, within the limit, carries no signature.
  const signedSt = st.standins.find((s) => s.paid) ?? st.standins.find((s) => s.approved_by === "you") ?? null;
  const orig = signedSt ? st.invoices.find((i) => i.id === signedSt.original_id) : null;
  const fp = signedSt?.paid?.signed_sha256 ?? signedSt?.one_cent?.signed_sha256 ?? null;
  return {
    v: 1, company: st.company, made_at: now.toISOString(), limit: st.limit.amount, reader: st.reader.mode,
    invoices: st.invoices.map((i) => ({ label: i.label, currency: i.currency, total: i.total, due_date: i.due_date, verdict: i.verdict, why: i.code === null && i.verdict !== "signed" ? i.why : i.verdict === "signed" ? i.why : verdictWhyForReport(i) })),
    totals: { would_pay: st.totals.would_pay.cents, needs_you: st.totals.needs_you.cents, held: st.totals.held.cents },
    signed: signedSt && orig && fp && /^[0-9a-f]{64}$/.test(fp) ? { of: orig.label, currency: signedSt.currency, total: signedSt.total, terms_sha256: fp, asked_sha256: signedSt.one_cent?.sent_sha256 && /^[0-9a-f]{64}$/.test(signedSt.one_cent.sent_sha256) ? signedSt.one_cent.sent_sha256 : null, account_ending: signedSt.account_ending && /^[A-Z0-9]{4}$/.test(signedSt.account_ending) ? signedSt.account_ending : null, signed_at: signedSt.paid?.at ?? null, one_cent_refused: signedSt.one_cent?.outcome === "refused", paid_sandbox: !!signedSt.paid, signatures: signedSt.signatures } : null,
  };
}
/** The why of a held or flagged invoice for the report: the code's words only (the state's words may name the limit). */
const verdictWhyForReport = (i: PilotFiveInvoice) => (i.code ? wordsOf(i.code) : i.why);

const enc = new TextEncoder();
// The derived key itself is kept, never a promise of it: nothing pending is shared between requests in a Worker.
const shareKeys = new Map<string, CryptoKey>();
async function shareKey(secret: string): Promise<CryptoKey> {
  const had = shareKeys.get(secret);
  if (had) return had;
  const base = await crypto.subtle.importKey("raw", enc.encode(secret.trim()), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const k = await keyOnce(new Uint8Array(await crypto.subtle.sign("HMAC", base, enc.encode("purser/pilot-five/report/v1"))), { name: "HMAC", hash: "SHA-256" }, ["sign", "verify"]);
  shareKeys.set(secret, k);
  return k;
}
const b64u = (b: ArrayBuffer) => { let s = ""; for (const x of new Uint8Array(b)) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const fromB64u = (s: string): Uint8Array<ArrayBuffer> | null => { if (!/^[A-Za-z0-9_-]+$/.test(s)) return null; try { return Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0)); } catch { return null; } };

/** A report's link token: its id, its end (seconds), and the MAC over both. */
export async function shareToken(secret: string, id: string, expSeconds: number): Promise<string> {
  return `${id}.${expSeconds}.${b64u(await crypto.subtle.sign("HMAC", await shareKey(secret), enc.encode(`${id}.${expSeconds}`)))}`;
}
/** The report's id when the token's MAC is good and its time is not up; null for anything else. */
export async function openShareToken(secret: string | undefined, token: string, now: Date): Promise<string | null> {
  if (!usableTicketKey(secret)) return null;
  const m = /^([0-9a-f]{32})\.(\d{10})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!m) return null;
  const mac = fromB64u(m[3]!);
  if (!mac || !(await crypto.subtle.verify("HMAC", await shareKey(secret), mac, enc.encode(`${m[1]}.${m[2]}`)))) return null;
  return Number(m[2]) * 1000 > now.getTime() ? m[1]! : null;
}

export async function shareReport(sql: Sql, engine: EngineApi, secret: string | undefined, tenantId: string, now: Date): Promise<{ path: string; expires_at: string }> {
  if (!usableTicketKey(secret)) throw new TryRefused(503, "not_set_up", "Sharing isn't set up on this deployment yet.");
  const state = await pilotFiveState(sql, engine, tenantId);
  // Checked before it is kept: a link is given only for a report its page can show (money-path review, L5).
  const parsed = ReportBody.safeParse(reportOf(state, now));
  if (!parsed.success) throw new TryRefused(409, "report_unreadable", "The report couldn't be made from what was read. Please try again later.");
  const body = parsed.data;
  const id = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
  // The link ends with the trial: its own end, never later (the sweep and a delete erase the report too).
  const exp = Math.floor(Date.parse(state.expires_at) / 1000);
  const expiresAt = new Date(exp * 1000).toISOString();
  // One live report per trial: a new link ends the one before (the older link stops working; its row is ended, not
  // deleted, and goes with the company or the sweep's pruning).
  await sql.batch([
    { sql: "UPDATE pilot_five_reports SET expires_at = ? WHERE tenant_id = ? AND expires_at > ?", params: [now.toISOString(), tenantId, now.toISOString()] },
    { sql: "INSERT INTO pilot_five_reports (id, tenant_id, created_at, expires_at, body_json) VALUES (?, ?, ?, ?, ?)", params: [id, tenantId, now.toISOString(), expiresAt, JSON.stringify(body)] },
  ]);
  return { path: `/pilot/r/${await shareToken(secret, id, exp)}`, expires_at: expiresAt };
}

/** A shared report by its link: null when the link is tampered, expired, or its report was deleted. */
export async function sharedReport(sql: Sql, secret: string | undefined, token: string, now: Date): Promise<{ body: ReportBody; expires_at: string } | null> {
  const id = await openShareToken(secret, token, now);
  if (!id) return null;
  const row = await sql.first<{ body_json: string; expires_at: string }>("SELECT body_json, expires_at FROM pilot_five_reports WHERE id = ? AND expires_at > ?", [id, now.toISOString()]).catch(() => null);
  if (!row) return null;
  let v: unknown;
  try { v = JSON.parse(row.body_json); } catch { return null; }
  const b = ReportBody.safeParse(v);
  return b.success ? { body: b.data, expires_at: row.expires_at } : null;
}

// ---- Delete --------------------------------------------------------------------------------------------------------

/**
 * Delete now (money-path review, M3): the gate closes first (the company's time is up: every session and upload answers
 * 410 from here on), then the engine is wiped and the rows erased. Anything that fails leaves the company past its time
 * and not yet swept, so the hourly sweep finishes it.
 */
export async function deletePilotFive(a: { sql: Sql; blobs: Blobs; engine: (tenantId: string) => EngineApi; tenantId: string; now: Date }): Promise<{ deleted: true } | { deleted: false; kept: KeptWhy }> {
  await trialOf(a.sql, a.tenantId);
  // Closed first, and its public report link ended in the same write: the gate refuses its sessions, its engine does
  // not open again (../engine/openable.ts), and nothing after this (a failure, a legal hold) can leave the link open.
  // The report's row is ended, not deleted: it goes with the company.
  const at = a.now.toISOString();
  await a.sql.batch([
    { sql: "UPDATE try_companies SET expires_at = ? WHERE tenant_id = ? AND wiped_at IS NULL", params: [at, a.tenantId] },
    { sql: "UPDATE pilot_five_reports SET expires_at = ? WHERE tenant_id = ? AND expires_at > ?", params: [at, a.tenantId, at] },
  ]);
  // Re-review, 22 Dec 2026: under a legal hold (or when one cannot be read) nothing is erased; asked again just before
  // each wipe. The sweep erases it all once the hold is released (./sweep.ts).
  const before = await keptByHold(a.sql, a.tenantId);
  if (before) return { deleted: false, kept: before };
  await a.engine(a.tenantId).wipe();
  // A hold that lands after the engine was wiped keeps the rest; the answer says which part is gone.
  const after = await keptByHold(a.sql, a.tenantId);
  if (after) return { deleted: false, kept: `${after}_after_wipe` };
  await wipeTryCompany({ sql: a.sql, blobs: a.blobs, id: a.tenantId, now: a.now });
  return { deleted: true };
}

type KeptWhy = "legal_hold" | "hold_unreadable" | "legal_hold_after_wipe" | "hold_unreadable_after_wipe";

/** What "Delete now" says when its data is kept: a legal hold stands, or whether one stands could not be checked. */
export const KEPT_WORDS = {
  legal_hold: "Your trial is closed and its report link no longer works, but its data is not deleted: a legal hold stands on it, and while it stands no one's data is erased. It is deleted once the hold is released.",
  hold_unreadable: "Your trial is closed and its report link no longer works, but its data is not deleted yet: Purser could not check whether its data is under a legal hold, and nothing is erased until that is checked. It is deleted then.",
  legal_hold_after_wipe: "Your trial is closed and its report link no longer works. A legal hold was placed while it was being deleted: what Purser's engine held (your invoices as it read them, the results and the test copies) was already erased; the trial's other records are kept while the hold stands, and deleted once it is released.",
  hold_unreadable_after_wipe: "Your trial is closed and its report link no longer works. What Purser's engine held (your invoices as it read them, the results and the test copies) is erased; the trial's other records are kept for now, because Purser could not check whether they are under a legal hold. They are deleted once that is checked.",
} as const satisfies Record<KeptWhy, string>;

// ---- Routes ----------------------------------------------------------------------------------------------------------

export interface PilotFiveCtx extends TryEngineCtx { env: TryEngineCtx["env"] & { blobs: Blobs; tryIt?: TryConfig } }

const Standin = z.strictObject({ invoice_id: z.string().min(1).max(40) });
const Reader = z.strictObject({ claude: z.boolean() });
const Delete = z.strictObject({ confirm: z.literal("delete") });

/** The trial's session routes (a pilot company's own; the gate refuses every other company: ./gate.ts). */
export function pilotFiveRoutes<C extends PilotFiveCtx>(kit: Omit<EngineKit<C>, "legalHold">): EngineRoute<C>[] {
  const { json, err } = kit;
  const on = (run: (c: C, engine: EngineApi) => Promise<Response>) => async (c: C): Promise<Response> => {
    const engine = c.env.engine?.(c.caller!.tenantId);
    return engine && c.env.tryIt ? run(c, engine) : err(404, "the trial is not on this deployment");
  };
  return [
    { method: "GET", path: "/v1/pilot/state", summary: "The trial's state (a trial company's session): its company, limit, reader, and each of the visitor's invoices as Purser read and decided it (would pay, needs you, held, with why in plain words), and the test copies with their signature and the one-cent change's outcome. Test money only.", need: "read", run: on(async (c, e) => json(200, await pilotFiveState(c.env.sql, e, c.caller!.tenantId))) },
    { method: "POST", path: "/v1/pilot/reader", summary: "Read the trial's invoices with Claude or with Purser's parser alone: { claude: boolean }, while nothing is filed yet (409 after). Answers { reader }.", need: "admin", run: on(async (c, e) => {
      const b = await kit.body(c, Reader, 200);
      await trialOf(c.env.sql, c.caller!.tenantId);
      if ((await e.invoices()).length > 0) throw new TryRefused(409, "reader_set", "Your invoices were already read. Start a new trial to read them another way.");
      await c.env.sql.run("INSERT INTO company_claude (tenant_id, claude, set_by, set_at) VALUES (?, ?, ?, ?) ON CONFLICT(tenant_id) DO UPDATE SET claude = excluded.claude, set_by = excluded.set_by, set_at = excluded.set_at",
        [c.caller!.tenantId, b.claude ? "on" : "off", c.caller!.user ?? "visitor", c.now.toISOString()]);
      return json(200, { reader: b.claude ? "claude" : "parser" });
    }) },
    { method: "POST", path: "/v1/pilot/standin", summary: "A test copy of one of the trial's invoices: { invoice_id }. The same amount, currency, due date and reference, re-filed for a supplier on file with a published test IBAN, so it can be signed in the sandbox (a real IBAN is never paid). It is an ordinary invoice: pay, approve with the passkey and pay go through the engine's own routes. Answers { standin, original_id, due_date_moved, again }.", need: "admin", run: on(async (c, e) => {
      const b = await kit.body(c, Standin, 400);
      return json(200, await fileStandin(c.env.sql, e, c.caller!.tenantId, b.invoice_id, c.now));
    }) },
    { method: "POST", path: "/v1/pilot/share", summary: "A read-only link to the trial's report until the trial ends (signed; no PDF, IBAN, supplier name, invoice number or e-mail in it; deleted with the trial). A new link replaces the one before. Answers { path, expires_at }.", need: "admin", run: on(async (c, e) => json(200, await shareReport(c.env.sql, e, c.env.tryIt?.pilotShareKey, c.caller!.tenantId, c.now))) },
    { method: "POST", path: "/v1/pilot/delete", summary: "Delete the trial now: { confirm: \"delete\" }. Its engine, documents, rows and shared report are erased; its sessions answer 410 from then on. Answers { deleted: true }; under a legal hold the trial is closed, its report link revoked and nothing erased: { deleted: false, closed: true, kept: \"legal_hold\" (or \"hold_unreadable\" when the hold could not be checked), message }.", need: "admin", run: on(async (c) => {
      await kit.body(c, Delete, 200);
      const out = await deletePilotFive({ sql: c.env.sql, blobs: c.env.blobs, engine: c.env.engine!, tenantId: c.caller!.tenantId, now: c.now });
      return json(200, out.deleted ? out : { ...out, closed: true, message: KEPT_WORDS[out.kept] });
    }) },
  ];
}

export const PilotFiveStartBody = z.strictObject({
  ticket: z.string().min(10).max(600), company: z.string().max(200), limit_cents: z.number().int(),
  claude: z.boolean().optional(), terms_accepted: z.string().max(64).optional(), resume: z.boolean().optional(),
});
