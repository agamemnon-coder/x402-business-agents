// Whether a company's engine may open (21 Dec 2026, money-path re-review M3): read where the engine opens, in the
// Durable Object (./hostWorker.ts openHost) and in Node (./node.ts start), before anything of the company is loaded.
//   - the company must exist and not be purged or swept (tenants.name '[purged]', ../privacy.ts purgeExpired; '[swept]',
//     ../try/sweep.ts): nothing reopens after either. A company that is only closed still opens (re-review, 22 Dec 2026):
//     in its retention window its alarm's reconciliation adopts a payout still SUBMITTING at the bank (invariant 3) and
//     the portal may still drop its approval keys. What a closed company's engine may still do once open, and nothing
//     more, is ./closedCompany.ts (CLOSED_ACTS before every action, the alarm's look-up only, the stop at the rail). Its
//     people no longer reach it (closing revokes its API keys and ends every session, ../privacy.ts closeTenant), and
//     nothing more is sent to Airwallex for it (./awxGuard.ts sendable; the reconciliation's reads still go through);
//   - a visitor's test company (t_try_<16 hex>) must not be swept or past its time by its try_companies row: an upload
//     or a payment that passed the gate before "Delete now" or the sweep and reaches the engine afterwards finds no
//     engine to open again, so nothing of the company is kept after its erasure. Every visitor's company is written with
//     its row in one transaction (../try/start.ts, ../try/pilotFive.ts) and the row is never deleted (a sweep marks it),
//     so a missing row is only a company the platform or a test made by hand, which the swept mark still covers.
// A row that cannot be read refuses as well (fail closed). Reads only; every query names the company.
import { kybOf } from "../pilotKyb.js";
import type { Sql } from "../store.js";

export class EngineClosed extends Error {
  constructor(message: string) { super(message); this.name = "EngineClosed"; }
}

export const ERASED_WORDS = "this company was erased: its engine does not open again";
const TRY_ID = /^t_try_[0-9a-f]{16}$/;

/** Where its identity check says the company is established (two letters), or null: none was made, or it cannot be read. Only a note depends on it. */
async function establishedIn(sql: Sql, tenantId: string): Promise<string | null> {
  try { const country = (await kybOf(sql, tenantId))?.country ?? ""; return /^[A-Z]{2}$/.test(country) ? country : null; } catch { return null; }
}

/** The company's name and language, and its country where that is known, when its engine may open; throws EngineClosed (or the read's own error) otherwise. */
export async function openableCompany(sql: Sql, tenantId: string, now: Date): Promise<{ name: string; language: string; country: string | null }> {
  const company = await sql.first<{ name: string; language: string }>("SELECT name, language FROM tenants WHERE id = ?", [tenantId]);
  if (!company) throw new Error("no such company");
  if (company.name === "[purged]" || company.name === "[swept]") throw new EngineClosed(ERASED_WORDS);
  if (TRY_ID.test(tenantId)) {
    const t = await sql.first<{ expires_at: string; wiped_at: string | null }>("SELECT expires_at, wiped_at FROM try_companies WHERE tenant_id = ?", [tenantId]);
    if (t && (t.wiped_at || t.expires_at <= now.toISOString())) throw new EngineClosed("this test company is gone: its engine does not open again");
  }
  return { name: company.name, language: company.language, country: await establishedIn(sql, tenantId) };
}
