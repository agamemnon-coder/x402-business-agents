// "I checked it, carry on" (22 Dec 2026): a person's passkey ends the hold on one invoice, for exactly the reasons shown
// and the invoice as it was then (src/lib/holdClear.ts names the reasons it can be). Kept in ap_hold_clearances and applied
// at the end of every check (src/ap/inbox.ts recheck):
//   - the cleared reasons stay on the invoice, as notes ("warn") with the clearance's id, and one more note says a person
//     ended the hold. That note sends the payment to the approver's own signature: it is never paid alone.
//   - any other reason that stops the invoice, or a reading or document that changed, ends the clearance: the reasons are
//     holds again, and a person looks again.
// It pays nothing, approves nothing and loosens no gate of the payment itself.
import { createHash } from "node:crypto";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { canonicalJson } from "../lib/canonicalJson.js";
import { CHECKER_HOLD, CHECKER_REJECT, CLEARED_FINDING, heldLevel, holdClearText, holdWays, reasonOf, REAL_IBAN_FINDING, stopsPayment, type HoldReason, type HoldWays } from "../lib/holdClear.js";
import type { ApInvoiceRow, Finding } from "./store.js";

export interface HoldClearance { clearance_id: string; invoice_id: string; content_sha256: string; hold_sha256: string; reasons: HoldReason[]; cleared_by: string; note: string; cleared_at: string }
/** The hold as a person is asked about it: what stops it, and the hash of exactly that. */
export interface HoldAsked extends HoldWays { content_sha256: string; hold_sha256: string }

const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
/** The invoice as it was looked at: which one, the document's bytes and everything read from it. */
export const contentSha256 = (inv: Pick<ApInvoiceRow, "id" | "doc_sha256" | "reading">): string =>
  sha(`purser/invoice-content/v1\n${canonicalJson(JSON.parse(JSON.stringify({ id: inv.id, doc_sha256: inv.doc_sha256, reading: inv.reading })))}`);
const same = (a: HoldReason, b: HoldReason) => a.code === b.code && a.detail === b.detail && a.of === b.of;

export function holdAsked(inv: ApInvoiceRow): HoldAsked {
  const ways = holdWays(inv.findings), content = contentSha256(inv);
  return { ...ways, content_sha256: content, hold_sha256: sha(holdClearText(content, ways.reasons)) };
}

/** The findings as the checks made them: a cleared one is a hold again, the note is gone. What a new check carries over starts from these. */
export const asHeld = (findings: readonly Finding[]): Finding[] =>
  findings.filter((f) => f.code !== CLEARED_FINDING).map(({ cleared, ...f }) => (cleared ? { ...f, level: heldLevel(f.code) } : f));

/** The clearance that was not ended yet; whether it still fits the invoice is withClearance's and settleClearance's to say. */
export function standingClearance(db: DB, inv: Pick<ApInvoiceRow, "id">): HoldClearance | null {
  const r = db.prepare("SELECT clearance_id, invoice_id, content_sha256, hold_sha256, reasons_json, cleared_by, note, cleared_at FROM ap_hold_clearances WHERE invoice_id = ? AND ended_at IS NULL ORDER BY rowid DESC LIMIT 1").get(inv.id) as (Omit<HoldClearance, "reasons"> & { reasons_json: string }) | undefined;
  if (!r) return null;
  const { reasons_json, ...rest } = r;
  return { ...rest, reasons: JSON.parse(reasons_json) as HoldReason[] };
}

/** One reason under a clearance: a note when it is exactly one of those a person ended on this very invoice, else as it was. */
export const clearedBy = (f: Finding, c: HoldClearance | null, content: string): Finding =>
  c && c.content_sha256 === content && f.level === heldLevel(f.code) && c.reasons.some((r) => same(r, reasonOf(f))) ? { ...f, level: "warn", cleared: c.clearance_id } : f;

/**
 * The cleared reasons as notes, and always the note that a person ended the hold (also when the reason itself is gone: an
 * agent's own hold is not found again by code). A reason not in the clearance stays a hold.
 */
export function withClearance(findings: readonly Finding[], c: HoldClearance | null, content: string): Finding[] {
  if (!c || c.content_sha256 !== content) return [...findings];
  const out = findings.map((f) => clearedBy(f, c, content));
  // A sandbox company's own bill is paid at its own bank, never by Purser: nothing is signed for it here.
  const then = realIbanOf(findings) ? "Purser never pays this one" : "it is paid only with the approver's own signature, never alone";
  return [...out, { code: CLEARED_FINDING, level: "warn", detail: `a person looked at what held this invoice and carried on with their passkey (${c.clearance_id}): ${then}` }];
}

/**
 * After every check: a clearance stands while nothing else stops the invoice and the invoice is the one looked at. If not,
 * it ends for good (a person looks again) and every reason is a hold again.
 */
export function settleClearance(db: DB, inv: Pick<ApInvoiceRow, "id">, c: HoldClearance | null, content: string, findings: Finding[], now: Date): { findings: Finding[]; ended: boolean } {
  if (!c) return { findings, ended: false };
  const why = c.content_sha256 !== content ? "the invoice changed" : findings.some(stopsPayment) ? "another reason came up" : null;
  if (!why) return { findings, ended: false };
  db.prepare("UPDATE ap_hold_clearances SET ended_at = ?, ended_why = ? WHERE clearance_id = ? AND ended_at IS NULL").run(now.toISOString(), why, c.clearance_id);
  audit(db, "system", "ap.hold_clearance_ended", inv.id, { clearance_id: c.clearance_id, why, codes: findings.filter(stopsPayment).map((f) => f.code) }, now);
  return { findings: asHeld(findings), ended: true };
}

/**
 * Before every check: a pair answered by a clearance was answered for the invoice as it was. Changed since, the pair is
 * asked again, from both sides. (Another reason alone leaves it: the person did answer that pair.)
 */
export function forgetChangedPairs(db: DB, inv: Pick<ApInvoiceRow, "id">, content: string): void {
  db.prepare("DELETE FROM ap_duplicate_clearances WHERE invoice_id = ? AND cleared_at IN (SELECT cleared_at FROM ap_hold_clearances WHERE invoice_id = ? AND content_sha256 <> ?)").run(inv.id, inv.id, content);
}

/**
 * Ends the clearance standing on an invoice for a reason of its own (a person corrected it, or the invoice it was compared
 * with: ./correct.ts), inside the caller's transaction. Answers the invoice's findings as holds again, with the agent's
 * own reason among them when it was one of those cleared (code does not find that one again); null when none stood.
 */
export function endClearance(db: DB, inv: Pick<ApInvoiceRow, "id" | "findings">, why: string, now: Date): Finding[] | null {
  const c = standingClearance(db, inv);
  if (!c) return null;
  db.prepare("UPDATE ap_hold_clearances SET ended_at = ?, ended_why = ? WHERE invoice_id = ? AND ended_at IS NULL").run(now.toISOString(), why, inv.id);
  audit(db, "system", "ap.hold_clearance_ended", inv.id, { clearance_id: c.clearance_id, why, codes: c.reasons.map((r) => r.code) }, now);
  const held = asHeld(inv.findings);
  return [...held, ...c.reasons.filter((r) => (r.code === CHECKER_HOLD || r.code === CHECKER_REJECT) && !held.some((f) => f.code === r.code && f.detail === r.detail)).map((r): Finding => ({ code: r.code, level: heldLevel(r.code), detail: r.detail }))];
}

/** Ends a clearance that no check could apply (the document could not be read again): nothing is cleared. */
export function dropClearance(db: DB, c: HoldClearance, now: Date): void {
  const ended = db.prepare("UPDATE ap_hold_clearances SET ended_at = ?, ended_why = 'not checked again' WHERE clearance_id = ? AND ended_at IS NULL").run(now.toISOString(), c.clearance_id);
  if (ended.changes) db.prepare("DELETE FROM ap_duplicate_clearances WHERE invoice_id = ? AND cleared_at = ?").run(c.invoice_id, c.cleared_at);
}

/** Kept, and audited: who, their words, the reasons and the hash their passkey signed. One stands at a time. */
export function recordClearance(db: DB, inv: ApInvoiceRow, a: { by: string; note: string }, id: string, now: Date): HoldClearance {
  const h = holdAsked(inv);
  const c: HoldClearance = { clearance_id: id, invoice_id: inv.id, content_sha256: h.content_sha256, hold_sha256: h.hold_sha256, reasons: h.reasons, cleared_by: a.by, note: a.note, cleared_at: now.toISOString() };
  // The earlier invoices it may copy (never a match on the number: those have no twin_of and are not cleared here).
  const twins = inv.findings.filter((f) => f.code === "possible_duplicate" && f.twin_of && !f.other_supplier && stopsPayment(f)).map((f) => f.twin_of!);
  db.transaction(() => {
    db.prepare("UPDATE ap_hold_clearances SET ended_at = ?, ended_why = 'replaced' WHERE invoice_id = ? AND ended_at IS NULL").run(now.toISOString(), inv.id);
    db.prepare("INSERT INTO ap_hold_clearances (clearance_id, invoice_id, content_sha256, hold_sha256, reasons_json, cleared_by, note, cleared_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(c.clearance_id, c.invoice_id, c.content_sha256, c.hold_sha256, JSON.stringify(c.reasons), c.cleared_by, c.note, c.cleared_at);
    // Kept per pair too, so neither invoice is held for it again (./checks.ts clearedTwins).
    for (const twin of twins) db.prepare("INSERT OR IGNORE INTO ap_duplicate_clearances (invoice_id, twin_id, cleared_by, note, cleared_at) VALUES (?, ?, ?, ?, ?)").run(inv.id, twin, a.by, a.note, c.cleared_at);
    audit(db, "human", "ap.hold_cleared", inv.id, { clearance_id: id, by: a.by, note: a.note, codes: c.reasons.map((r) => r.code), ...(twins.length ? { twins } : {}), hold_sha256: c.hold_sha256, content_sha256: c.content_sha256 }, now);
  })();
  return c;
}

/** A sandbox company's block for a real account, carried over every check: only filing the invoice puts it there. */
export const realIbanOf = (findings: readonly Finding[]): Finding | undefined => findings.find((f) => f.code === REAL_IBAN_FINDING);
