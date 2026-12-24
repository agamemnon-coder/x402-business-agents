// A company's own ledger as facts for the pattern watch: the runner's, and the one inside Purser Cloud's engine (the same
// tables, one database per company, so another company's payments cannot be among them). It only reads.
//
// Supplier names become keys, accounts the fingerprints the ledger keeps, people a short hash: no free text, no account
// number and no name leaves here. A row that cannot be read is dropped and counted, never guessed.

import { createHash } from "node:crypto";
import type { DB } from "../db/open.js";
import { aloneLimitInForce } from "./aloneLimit.js";
import { supplierPaymentEur } from "./fourEyes.js";
import { guardKeys } from "./guardHold.js";
import { paymentOf, PAYMENT_KINDS } from "./paymentOf.js";
import { withoutIbans } from "./printedContacts.js";
import { payeeProfile } from "./structuring.js";
import { plainCents } from "./withinLimit.js";
import { payeeKey, unnamedPayee } from "../guard/types.js";
import { ledgerParts } from "../lib/invoiceKey.js";
import { refKey, toFact, type Fact } from "../guard/watch/facts.js";

/** How far back it reads: a year and a month for what happens once a year, and as much again for what grows slowly. */
export const FACT_DAYS = 800;
const DAY = 86_400_000;
/** What was decided against, or replaced, teaches nothing about what is usual. */
const NOT_PAID = new Set(["REJECTED", "EXPIRED", "SUPERSEDED", "FAILED", "NEEDS_REAPPROVAL"]);
/** Written by a person at the console: which one, the row does not say. */
const SOMEBODY = new Set(["human", "cli"]);
const EVENTS: Readonly<Record<string, Record<string, string>>> = {
  "payee.added": { t: "payee", what: "added" }, "payee.adopted": { t: "payee", what: "added" }, "payee.changed": { t: "payee", what: "changed" },
  "document.injection_flagged": { t: "flag" }, "invoice.fraud_suspected": { t: "flag" },
  "recovery.completed": { t: "control", what: "recovery" }, "alert.target_removed": { t: "control", what: "alerts_cut" }, "chat_hook.removed": { t: "control", what: "alerts_cut" },
  "approval_key.added": { t: "control", what: "key" }, "approval_key.removed": { t: "control", what: "key" }, "passkey.enrolled": { t: "control", what: "key" }, "role.changed": { t: "control", what: "role" },
};

const str = (v: unknown) => (typeof v === "string" && v ? v : null);
const iso = (v: string) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d.toISOString(); };
const obj = (json: string | null | undefined): Record<string, unknown> => { try { const j = JSON.parse(json ?? "{}") as unknown; return j && typeof j === "object" && !Array.isArray(j) ? (j as Record<string, unknown>) : {}; } catch { return {}; } };
/** What the ledger writes for who did something when it means a role, not a person (src/audit/log.ts Actor). */
const ROLES: ReadonlySet<string> = new Set(["system", "claude", "sourcing", "support", "treasury", "customer", "human", "owner-signer", "awx-executor", "checker", "payer", "controller", "books", "cli", "crypto-steward", "purser-sentinel", "purser-guard", "platform"]);
/** A person as an id made of a hash, however the name is spaced or cased; null for a role or an outside agent, which is nobody. */
export const personId = (who: string | null) => (who && !ROLES.has(who) && !who.startsWith("ext:") ? `p_${createHash("sha256").update(`purser/watch/person\0${who.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase()}`).digest("hex").slice(0, 16)}` : null);

export interface LedgerFacts {
  facts: Fact[];
  /** Rows that could not be read as a fact. */
  dropped: number;
  /** Whether every row of the last two days was read. If not, none of the detectors' findings is told calmly (src/guard/watch/port.ts isCalm). */
  whole: boolean;
}

const sha = (...xs: string[]) => createHash("sha256").update(xs.join("\0")).digest("hex").slice(0, 32);
/** Whether a text carries no account number, however it is spaced or dashed. */
const noAccount = (text: string): boolean => { const plain = text.normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, " ").trim(); return withoutIbans(plain) === plain; };
/** Eight digits or more in a name, however they are parted: an account number written another way. */
const DIGITS = /\d(?:[^\p{L}\p{N}]*\d){7}/u;
/** A payee's key. A name without a Latin letter gets its fingerprint, with a double dash no name's key can have; a name with an account number in it is only a hash. */
export function payeeKeyOf(name: string | null): string | null {
  if (!name) return null;
  if (!noAccount(name) || DIGITS.test(name.normalize("NFKC"))) return `account--${sha(name).slice(0, 16)}`;
  const none = unnamedPayee(name);
  return payeeKey(name) ?? (none ? `unnamed--${none}` : null);
}
/** The supplier's own invoice number, without the name the inbox files beside it. */
function refOf(invoiceNo: string | null): string | null {
  const no = invoiceNo ? ledgerParts(invoiceNo).no : null;
  return no && noAccount(no) ? refKey(no) : null;
}

export function ledgerFacts(db: DB, now: Date, days = FACT_DAYS): LedgerFacts {
  const since = new Date(now.getTime() - days * DAY).toISOString(), until = now.toISOString(), facts: Fact[] = [];
  let dropped = 0, whole = true;
  const lately = now.getTime() - 2 * DAY;
  const add = (x: unknown, at: string) => { const f = toFact(x); if (f) { facts.push(f); return; } dropped++; if (!(Date.parse(at) < lately)) whole = false; };
  const alone = aloneLimitInForce(db), aloneCents = alone ? plainCents(alone.amount) : null;
  const held = new Set((db.prepare("SELECT key FROM settings WHERE key LIKE ? AND value = 'on'").all(`${guardKeys.hold("")}%`) as { key: string }[]).map((r) => r.key));

  const kinds = [...PAYMENT_KINDS], cache = new Map();
  const rows = db.prepare(`SELECT proposal_id, kind, terms_json, created_by, status, created_at FROM proposals WHERE created_at >= ? AND created_at <= ? AND kind IN (${kinds.map(() => "?").join(", ")}) ORDER BY created_at, proposal_id`).all(since, until, ...kinds) as { proposal_id: string; kind: string; terms_json: string; created_by: string; status: string; created_at: string }[];
  for (const r of rows) {
    const terms = obj(r.terms_json), t = paymentOf(r.kind, terms);
    if (!t) continue;
    // A firewall call names a payee on the server it goes to: the name is the supplier, the two together its account.
    const call = r.kind === "mcp_firewall_call" ? { payee: str(terms.payee), account: `u_${sha(String(terms.upstream_sha256), String(terms.payee))}` } : null;
    const creditor = (t.creditor ?? {}) as Record<string, unknown>, entity = (t.paying_entity ?? {}) as Record<string, unknown>;
    const name = call ? call.payee : str(t.vendor) ?? str(t.beneficiary_name) ?? str(creditor.name), eur = supplierPaymentEur(JSON.stringify(t));
    const profile = payeeProfile(db, t, cache), byHand = SOMEBODY.has(r.created_by);
    add({
      t: "payment", id: r.proposal_id, at: iso(r.created_at), supplier: payeeKeyOf(name), account: call ? call.account : profile.accountSha256 ? `a_${profile.accountSha256.slice(0, 32)}` : null,
      country: countryOf(db, t), cents: plainCents(String(t.amount)), currency: t.currency, eur_cents: eur === null ? null : plainCents(eur),
      ref: refOf(str(t.invoice_no)), agent: byHand ? null : r.created_by, by: byHand ? "somebody" : null, company: str(entity.id), alone_cents: aloneCents || null,
      paid: !NOT_PAID.has(r.status) && !held.has(guardKeys.hold(r.proposal_id)),
    }, r.created_at);
  }

  const names = Object.keys(EVENTS);
  for (const r of db.prepare(`SELECT seq, ts, event, payload_json FROM audit_log WHERE ts >= ? AND ts <= ? AND event IN (${names.map(() => "?").join(", ")}) ORDER BY seq`).all(since, until, ...names) as { seq: number; ts: string; event: string; payload_json: string }[]) {
    const base = EVENTS[r.event]!, p = obj(r.payload_json);
    add({ ...base, id: `audit:${r.seq}`, at: iso(r.ts), ...(base.t === "payee" ? { supplier: payeeKeyOf(str(p.vendor)), by: requestedBy(db, str(p.proposal_id)) } : {}) }, r.ts);
  }

  // Only a credit note a person accepted: anyone can mail one.
  for (const r of db.prepare("SELECT id, vendor, total, credit_accepted_at FROM ap_invoices WHERE doc_kind = 'credit_note' AND credit_accepted_at >= ? AND credit_accepted_at <= ?").all(since, until) as { id: string; vendor: string; total: string; credit_accepted_at: string }[]) {
    add({ t: "credit", id: r.id, at: iso(r.credit_accepted_at), supplier: payeeKeyOf(r.vendor), cents: plainCents(r.total.replace(/^-/, "")) }, r.credit_accepted_at);
  }
  facts.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1));
  return { facts, dropped, whole };
}

/** Who asked for a payee to be put on file. */
function requestedBy(db: DB, proposalId: string | null): string | null {
  const r = proposalId ? db.prepare("SELECT requested_by FROM payee_adds WHERE proposal_id = ?").get(proposalId) as { requested_by: string } | undefined : undefined;
  return personId(r?.requested_by ?? null);
}

/** The country of the account paid: from the terms' BIC, else from the payee on file (a supplier payment's terms carry no BIC). */
function countryOf(db: DB, t: Record<string, unknown>): string | null {
  const from = (bic: string | null) => (bic && /^[A-Z]{6}/.test(bic) ? bic.slice(4, 6) : null), id = str(t.beneficiary_id);
  const own = from(str(t.bic));
  if (own || !id) return own;
  const b = db.prepare("SELECT bic, details_json FROM beneficiaries WHERE beneficiary_id = ?").get(id) as { bic: string; details_json: string | null } | undefined, c = str(obj(b?.details_json).country);
  return c && /^[A-Z]{2}$/.test(c) ? c : from(b?.bic ?? null);
}
