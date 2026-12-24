// The monthly look at suppliers over a real ledger, and the two answers a person gives (src/guard/watch/look.ts makes the
// list). Records only, in the audit log, which nobody rewrites:
//
//   "I know them"      supplier_look.known: who said so, and until when (a year). Nothing else happens: no check, limit,
//                      hold or freeze is changed by it, here or anywhere.
//   "Look into this"   supplier_look.look: who asked, and the payee is frozen (./guardHold.ts), so the next payment to it
//                      waits until a person lifts that with the passkey, as any freeze of Sentinel Guard. A payee whose
//                      name gives no key cannot be frozen: `held` is then false, and the page must say so.
//
// Neither pays, approves or lifts anything. The person is an id, never a name or an address.

import type { DB } from "../db/open.js";
import { audit } from "../audit/log.js";
import type { Fact, PaymentFact } from "../guard/watch/facts.js";
import { supplierLook, type KnownAnswer, type Look, type Reason } from "../guard/watch/look.js";
import { frozenPayees, setPayeeFreeze } from "./guardHold.js";
import { paymentOf } from "./paymentOf.js";
import { personName } from "../lib/personName.js";
import { ledgerFacts, payeeKeyOf, personId } from "./watchFacts.js";

const DAY = 86_400_000;
export const KNOWN_DAYS = 365;
export const LOOK_KNOWN = "supplier_look.known", LOOK_INTO = "supplier_look.look";
const REASONS: ReadonlySet<string> = new Set<Reason>(["new", "grown", "more-small-bills", "one-person"]);
const PERSON = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
const AGENTS: ReadonlySet<string> = new Set(["claude", "sourcing", "support", "treasury", "checker", "payer", "books"]);
const obj = (json: string): Record<string, unknown> => { try { const j = JSON.parse(json) as unknown; return j && typeof j === "object" && !Array.isArray(j) ? (j as Record<string, unknown>) : {}; } catch { return {}; } };

/** The answers that stand: the latest per supplier, and only when it is "I know them". */
function answers(db: DB): KnownAnswer[] {
  const last = new Map<string, KnownAnswer | null>();
  for (const r of db.prepare("SELECT event, payload_json FROM audit_log WHERE event IN (?, ?) ORDER BY seq").all(LOOK_KNOWN, LOOK_INTO) as { event: string; payload_json: string }[]) {
    const p = obj(r.payload_json);
    if (typeof p.supplier !== "string") continue;
    const good = r.event === LOOK_KNOWN && typeof p.until === "string" && typeof p.paid_cents === "number" && Array.isArray(p.reasons);
    last.set(p.supplier, good ? { supplier: p.supplier, own: p.own !== false, unvalued: typeof p.unvalued === "number" ? p.unvalued : 0, until: p.until as string, paid_cents: p.paid_cents as number, reasons: (p.reasons as unknown[]).filter((x): x is Reason => REASONS.has(String(x))) } : null);
  }
  return [...last.values()].filter((x): x is KnownAnswer => x !== null);
}

/** The list for this month, from the ledger alone. `people`: how a page calls a person (id to name), when it knows. */
export function readSupplierLook(db: DB, now: Date, people: ReadonlyMap<string, string> = new Map(), o: { all?: boolean } = {}): Look {
  const paid = new Map((db.prepare("SELECT p.proposal_id, p.kind, p.terms_json, a.approver, a.method FROM proposals p LEFT JOIN approvals a ON a.proposal_id = p.proposal_id AND a.decision = 'APPROVED' WHERE p.status = 'EXECUTED'").all() as { proposal_id: string; kind: string; terms_json: string; approver: string | null; method: string | null }[]).map((r) => [r.proposal_id, r]));
  // Paid is paid: a hold laid on it afterwards takes nothing off the list.
  const ledger = ledgerFacts(db, now), facts = ledger.facts.flatMap((f): Fact[] => (f.t !== "payment" ? [f] : paid.has(f.id) ? [{ ...f, paid: true }] : [])), names = new Map<string, string>(), signers = new Map<string, string[]>(), byAgent = new Set<string>(), who = new Map(people);
  for (const f of facts) {
    if (f.t !== "payment") continue;
    const r = paid.get((f as PaymentFact).id)!, t = paymentOf(r.kind, obj(r.terms_json)), name = r.kind === "mcp_firewall_call" ? null : t?.vendor;
    // A key with a double dash stands for a name that may hold an account number: that name is not shown.
    if (typeof name === "string" && !f.supplier.startsWith("account--")) names.set(f.supplier, name);
    if (!r.approver || r.method === "policy") continue;
    for (const part of r.approver.split(" + ")) {
      const person = personName(part), id = person ? personId(person) : null;
      if (!id) continue;
      who.set(id, people.get(id) ?? person);
      signers.set(f.supplier, [...(signers.get(f.supplier) ?? []), id]);
    }
  }
  for (const r of db.prepare("SELECT vendor, requested_by FROM payee_adds WHERE status = 'APPLIED'").all() as { vendor: string; requested_by: string }[]) { const k = payeeKeyOf(r.vendor); if (k && (AGENTS.has(r.requested_by) || r.requested_by.startsWith("ext:"))) byAgent.add(k); }
  return supplierLook({ facts, now, names, people: who, byAgent, signers, unread: ledger.dropped, known: o.all ? [] : answers(db) });
}

export interface LookAnswer {
  answer: "known" | "look"; supplier: string;
  /** The person's id: the only thing recorded about them. */
  by: string;
  /** The names this person adds and signs under in the ledger, to see whether it is their own supplier; compared, never recorded. Without them, "I know them" does not clear a supplier only one person is behind. */
  signs_as?: readonly string[];
}
export interface LookAnswered {
  /** Until when "I know them" stands; null for "Look into this". */
  until: string | null;
  /** Whether the next payment to this supplier waits: always false for "I know them" said here, whatever was held before stays so. */
  held: boolean;
}

/** Records one answer about a supplier that is on this month's list. Throws, recording nothing, for anything else. */
export function answerSupplierLook(db: DB, a: LookAnswer, now: Date): LookAnswered {
  if (a.answer !== "known" && a.answer !== "look") throw new Error("the answer is \"I know them\" or \"Look into this\"");
  if (!PERSON.test(a.by)) throw new Error("an answer needs the id of the person who gives it, never a name or an address");
  const me = new Set([a.by, ...(a.signs_as ?? []).map((x) => personName(x) || x)].map((x) => personId(x)));
  return db.transaction((): LookAnswered => {
    // Every row, the ones not shown and those already known too: an answer may be changed.
    const row = supplierRow(db, a.supplier, now);
    if (!row) throw new Error(`${a.supplier} is not on this month's list`);
    if (a.answer === "known") {
      // With nobody behind it yet, whoever answers may turn out to be the only one: then it comes back.
      const own = !row.hands.length || (!a.signs_as?.length || row.hands.some((h) => me.has(h)));
      const until = new Date(now.getTime() + KNOWN_DAYS * DAY).toISOString();
      audit(db, "human", LOOK_KNOWN, a.supplier, { supplier: a.supplier, by: a.by, until, own, reasons: row.reasons, paid_cents: row.paid_cents, unvalued: row.unvalued }, now);
      return { until, held: false };
    }
    setPayeeFreeze(db, { payee: a.supplier, on: true, by: a.by, why: "a person asked to look into this supplier on the monthly list" }, now);
    const held = frozenPayees(db).includes(a.supplier);
    audit(db, "human", LOOK_INTO, a.supplier, { supplier: a.supplier, by: a.by, reasons: row.reasons, paid_cents: row.paid_cents, held }, now);
    return { until: null, held };
  }).immediate();
}
const supplierRow = (db: DB, supplier: string, now: Date) => readSupplierLook(db, now, new Map(), { all: true }).every.find((r) => r.supplier === supplier);
