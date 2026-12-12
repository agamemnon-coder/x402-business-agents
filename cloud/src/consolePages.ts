// Which pages a company's console menu shows (12 Dec 2026; docs/pilot/admin-guide.md "Menu", docs/cloud.md): a pilot
// company works its accounts payable, so the pages outside it (Receivables, Agents and their cards, Tokenisation) are
// left out of its menu unless an owner shows them; every other company sees them unless an owner hides them. Only the
// menu changes: every route stays, and a link to a hidden page still opens it. One row per company (console_pages,
// id 'main'), every query by the company's id; the change is a security event.

import { companyMode } from "./pilot.js";
import { randomToken } from "./crypto.js";
import type { Sql } from "./store.js";
import { TenantDb } from "./tenant.js";

/** The console's page keys outside accounts payable (cloud/src/consoleShell.ts TAB_ICONS). */
export const NON_AP_PAGES = ["receivables", "agents", "tokenisation"] as const;

/** What the menu shows for a company: non_ap, and whether that is the company's own choice or the default. */
export async function consolePages(sql: Sql, tenantId: string): Promise<{ non_ap: boolean; chosen: boolean; pages: readonly string[] }> {
  const row = await new TenantDb(sql, tenantId).one<{ non_ap: number }>("console_pages", { id: "main" });
  if (row) return { non_ap: row.non_ap === 1, chosen: true, pages: NON_AP_PAGES };
  const mode = await companyMode(sql, tenantId);
  return { non_ap: !mode?.pilot, chosen: false, pages: NON_AP_PAGES };
}

/** An owner shows or hides the pages outside accounts payable in the menu (their routes stay). */
export async function setConsolePages(sql: Sql, tenantId: string, nonAp: boolean, by: string, now: Date): Promise<{ non_ap: boolean; chosen: true; pages: readonly string[] }> {
  const db = new TenantDb(sql, tenantId);
  const iso = now.toISOString();
  const had = await db.one("console_pages", { id: "main" });
  await db.apply([
    had ? db.update("console_pages", { id: "main" }, { non_ap: nonAp ? 1 : 0, updated_at: iso, updated_by: by }) : db.insert("console_pages", { id: "main", non_ap: nonAp ? 1 : 0, updated_at: iso, updated_by: by }),
    db.insert("security_events", { id: `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, at: iso, kind: "console.pages_set", actor: by, detail_json: JSON.stringify({ non_ap: nonAp, pages: NON_AP_PAGES }) }),
  ]);
  return { non_ap: nonAp, chosen: true, pages: NON_AP_PAGES };
}
