// The payee's account in a payment's terms against the one on file, before a signature is taken (24 Dec 2026). The executor
// refuses a payee whose account changed (./submitSeal.ts, holdReason), but only after the person signed and was told
// "approved". Only a real difference counts: no account on file, or one that cannot be compared, is not a difference and is
// left to the executor's own checks. Reads the ledger only; it can only refuse.
import { AccountsHeld, sameAccount } from "../db/accountMark.js";
import type { DB } from "../db/open.js";
import { BATCH_KIND } from "./batchLines.js";

interface OnFile { name: string; iban_last4: string; iban_sha256: string; status: string }
type Obj = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const last4 = (v: string): string | null => /([A-Z0-9]{4})$/i.exec(v)?.[1]?.toUpperCase() ?? null;

/** The account these terms pay, as they show it: its last four characters, and its hash where they hold one. */
function inTerms(t: Obj): { id: string; last4: string | null; sha: string | null } | null {
  const c = t.creditor && typeof t.creditor === "object" ? t.creditor as Obj : t;
  const id = str(c.beneficiary_id);
  if (!id) return null;
  // A supplier payment shows the account masked ("IBAN NL91…4300", "account …6789, ABA …"): its end stands after the dots.
  const masked = /…([A-Z0-9]{4})(?![A-Z0-9])/i.exec(str(t.account))?.[1]?.toUpperCase() ?? null;
  return { id, last4: last4(str(c.iban_last4)) ?? masked, sha: /^[0-9a-f]{64}$/.test(str(c.iban_sha256)) ? str(c.iban_sha256) : null };
}

/** Whether two fingerprints can be compared now (src/db/accountMark.ts): else their last four say what can be said. */
const comparable = (db: DB, a: string, b: string): boolean => { try { sameAccount(db, a, b); return true; } catch (e) { if (e instanceof AccountsHeld) return false; throw e; } };

/** One payment's difference, or null. */
function differs(db: DB, t: Obj): { name: string; signed: string | null; onFile: string } | null {
  const mine = inTerms(t);
  const b = mine && db.prepare("SELECT name, iban_last4, iban_sha256, status FROM beneficiaries WHERE beneficiary_id = ?").get(mine.id) as OnFile | undefined;
  if (!mine || !b) return null;
  const away = (x: OnFile) => (mine.sha !== null && x.iban_sha256 !== "" && comparable(db, mine.sha, x.iban_sha256) ? !sameAccount(db, mine.sha, x.iban_sha256)
    : mine.last4 !== null && last4(x.iban_last4) !== null && mine.last4 !== last4(x.iban_last4));
  const said = (x: OnFile) => ({ name: x.name, signed: mine.last4, onFile: x.iban_last4 });
  // Swapped in place under the payee's own id.
  if (away(b)) return said(b);
  if (b.status === "ACTIVE") return null;
  // Replaced: the supplier's accounts on file now. The same account on another route is no other account.
  const now = db.prepare("SELECT name, iban_last4, iban_sha256, status FROM beneficiaries WHERE name = ? AND status = 'ACTIVE' ORDER BY rowid DESC").all(b.name) as OnFile[];
  return now.length && b.iban_sha256 !== "" && now.every((x) => x.iban_sha256 !== "" && x.iban_sha256 !== b.iban_sha256) ? said(now[0]!) : null;
}

/** Why nobody may sign this payment, or a batch with such a line, now: in one plain sentence without its full stop; null when no account differs. */
export function accountDiffers(db: DB, proposalId: string): string | null {
  const p = db.prepare("SELECT kind, terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { kind: string; terms_json: string } | undefined;
  let t: Obj;
  try { t = JSON.parse(p?.terms_json ?? "") as Obj; } catch { return null; }
  const lines = p!.kind === BATCH_KIND && Array.isArray(t.lines) ? t.lines as { proposal_id?: unknown; terms?: Obj }[] : null;
  for (const l of lines ?? [{ terms: t }]) {
    const d = l.terms ? differs(db, l.terms) : null;
    if (d) return `${lines ? `In ${str(l.proposal_id)} of this batch, the` : "The"} account of ${d.name} in this payment${d.signed ? ` (ending ${d.signed})` : ""} is not the account on file now (ending ${d.onFile})`;
  }
  return null;
}
