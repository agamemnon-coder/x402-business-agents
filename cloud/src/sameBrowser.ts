// Two names on one browser (P01-008; 26 Dec 2026). Four eyes counts passkeys, and software cannot prove that two passkeys
// are two human beings. It can show the pattern of one person with two names: both signatures of one payment made in the
// same browser, within ONE_BROWSER_MS. Then it writes a security event, tells every owner and CFO, and says so beside the
// payment. It tells and never blocks: two people may share an office computer, and they know that they do.
//
// How: a page that sends an approval adds a random mark it made once for this browser (BROWSER_HEADER). Kept here is only a
// keyed hash of it per company, for 30 days: it cannot be matched with anything outside, and it is no address, no browser's
// name and no device's. A browser that sends none, or was cleared in between, is simply not compared. Somebody who wants to
// hide it can; who shares a computer by habit does not. A count that fails stops nothing.
import { hmacB64u } from "./crypto.js";
import { logEvent } from "./log.js";
import { oncePerDb } from "./oncePerDb.js";
import type { Sql } from "./store.js";

export const BROWSER_HEADER = "x-purser-browser";
export const ONE_BROWSER_MS = 12 * 3_600_000;
const KEEP_MS = 30 * 86_400_000;
/** Also in cloud/migrations/0156_key_kinds_and_places.sql and 0001_init.sql. */
export const APPROVAL_BROWSERS_SCHEMA = "CREATE TABLE IF NOT EXISTS approval_browsers (tenant_id TEXT NOT NULL, proposal_id TEXT NOT NULL, user_id TEXT NOT NULL, mark TEXT NOT NULL, at TEXT NOT NULL, same_as TEXT, PRIMARY KEY (tenant_id, proposal_id, user_id))";
const table = oncePerDb([APPROVAL_BROWSERS_SCHEMA]);
/** The page's own mark for this browser: made once, 16 random bytes, sent only with an approval. Needs b64u of the page. */
export const BROWSER_MARK_JS = `const brMark=()=>{try{let v=localStorage.getItem('purser.browser');if(!/^[\\w-]{22}$/.test(v||'')){v=b64u(crypto.getRandomValues(new Uint8Array(16)));localStorage.setItem('purser.browser',v)}return v}catch(e){return ''}};`;

/** An approval the engine took: compared with the other person's on the same payment. `tell` reaches every owner and CFO, once per payment. Never throws. */
export async function noteApprovalBrowser(sql: Sql, secret: string, a: { tenantId: string; proposal: string; person: string; mark: string | null; now: Date }, tell: (detail: Record<string, string | null>) => Promise<void>): Promise<void> {
  if (!/^[\w-]{22}$/.test(a.mark ?? "")) return;
  try {
    await table(sql);
    const mark = (await hmacB64u(`purser.browser-mark/v1:${secret}`, `${a.tenantId}|${a.mark!}`)).slice(0, 22), iso = a.now.toISOString();
    const other = await sql.first<{ user_id: string }>("SELECT user_id FROM approval_browsers WHERE tenant_id = ? AND proposal_id = ? AND user_id <> ? AND mark = ? AND at > ? ORDER BY at LIMIT 1", [a.tenantId, a.proposal, a.person, mark, new Date(a.now.getTime() - ONE_BROWSER_MS).toISOString()]);
    const first = (await sql.run("INSERT INTO approval_browsers (tenant_id, proposal_id, user_id, mark, at, same_as) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(tenant_id, proposal_id, user_id) DO NOTHING", [a.tenantId, a.proposal, a.person, mark, iso, other?.user_id ?? null])).changes === 1;
    if (first && other) await tell({ proposal: a.proposal, signed_by: a.person, signed_before_by: other.user_id });
  } catch (e) { logEvent("error", "approval_browser_not_noted", { tenant: a.tenantId, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }); }
}

/** Whether two people signed this payment in one browser, to show beside it. Never throws: not known is not shown. */
export async function onOneBrowser(sql: Sql, tenantId: string, proposal: string): Promise<boolean> {
  try { await table(sql); return (await sql.first("SELECT 1 AS one FROM approval_browsers WHERE tenant_id = ? AND proposal_id = ? AND same_as IS NOT NULL", [tenantId, proposal])) !== null; } catch { return false; }
}

/** The daily job. */
export async function pruneApprovalBrowsers(sql: Sql, now: Date): Promise<number> {
  await table(sql);
  return (await sql.run("DELETE FROM approval_browsers WHERE at < ?", [new Date(now.getTime() - KEEP_MS).toISOString()])).changes;
}
