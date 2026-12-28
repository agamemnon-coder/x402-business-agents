// Two choices an owner makes for the whole company on its Security settings page (#/security-settings; X-PLAN-100 and
// X-PLAN-104, 25 Dec 2026), one row per company:
//
//   idle_minutes   how soon a session nobody uses ends: 15, 10 or 5 minutes. 0 (the default) leaves it to the role
//                  (./auth.ts SESSION_IDLE_MS: 15 minutes for an owner or CFO, 30 for the others). It only ever shortens:
//                  whatever the row says, nobody's session lasts longer than the role allows.
//   mail_days      how long an e-mail stays that brought no invoice: 30 days (the default), 14 or 7 after someone said so
//                  (./mailEnds.ts). The books are never touched by it: what the law asks to keep has no choice here.
//
// Shorter sessions are stricter and start at once, for whoever is signed in now too. Longer ones, and e-mail that goes
// sooner (what is deleted does not come back, a false invoice someone sent included), are less strict: they wait a day
// or for a second person (./looseningWait.ts). Set by a signed-in owner with a fresh passkey assertion only
// (POST /v1/security/settings). A value that is none of these reads as the default. Every query names the company.
import { oncePerDb } from "./oncePerDb.js";
import type { Sql } from "./store.js";
import { TenantDb, type Stmt } from "./tenant.js";

/** Minutes without use before a session ends; 0: as the role says. */
export const IDLE_CHOICES = [0, 15, 10, 5] as const;
/** Days an e-mail that brought no invoice stays; the first is the default and the longest. */
export const MAIL_DAYS_CHOICES = [30, 14, 7] as const;
export const DEFAULT_MAIL_DAYS = MAIL_DAYS_CHOICES[0];
export type IdleMinutes = (typeof IDLE_CHOICES)[number];
export type MailDays = (typeof MAIL_DAYS_CHOICES)[number];

/** Also cloud/migrations/0120_security_choices.sql and 0001_init.sql (test/security-choices.test.ts holds them equal). */
export const SECURITY_CHOICES_SCHEMA = "CREATE TABLE IF NOT EXISTS security_choices (tenant_id TEXT NOT NULL, id TEXT NOT NULL CHECK (id = 'main'), idle_minutes INTEGER NOT NULL DEFAULT 0, mail_days INTEGER NOT NULL DEFAULT 30, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL, PRIMARY KEY (tenant_id, id))";
export const securityChoicesTable = oncePerDb([SECURITY_CHOICES_SCHEMA]);

const idleOf = (v: unknown): IdleMinutes => IDLE_CHOICES.find((x) => x === v) ?? 0;
export const mailDaysOf = (v: unknown): MailDays => MAIL_DAYS_CHOICES.find((x) => x === v) ?? DEFAULT_MAIL_DAYS;

export async function securityChoices(sql: Sql, tenantId: string): Promise<{ idle_minutes: IdleMinutes; mail_days: MailDays }> {
  await securityChoicesTable(sql);
  const r = await new TenantDb(sql, tenantId).one<{ idle_minutes: number; mail_days: number }>("security_choices", { id: "main" });
  return { idle_minutes: idleOf(r?.idle_minutes), mail_days: mailDaysOf(r?.mail_days) };
}

/** How long a session may sit idle here: the role's own time, or the company's when that is shorter. Never longer. */
export const idleWithin = (roleMs: number, minutes: unknown): number => { const m = idleOf(minutes); return m ? Math.min(roleMs, m * 60_000) : roleMs; };

/** Writes one of the two. A shorter session time also ends sooner what is open now, everyone's in this company. */
export async function setSecurityChoice(sql: Sql, tenantId: string, to: { idle_minutes: IdleMinutes } | { mail_days: MailDays }, by: string, now: Date): Promise<void> {
  await securityChoicesTable(sql);
  const db = new TenantDb(sql, tenantId), iso = now.toISOString(), who = { updated_at: iso, updated_by: by };
  const had = await db.one("security_choices", { id: "main" });
  const stmts: Stmt[] = [had ? db.update("security_choices", { id: "main" }, { ...to, ...who }) : db.insert("security_choices", { id: "main", idle_minutes: 0, mail_days: DEFAULT_MAIL_DAYS, ...to, ...who })];
  if ("idle_minutes" in to && to.idle_minutes) {
    const end = new Date(now.getTime() + to.idle_minutes * 60_000).toISOString();
    stmts.push({ sql: "UPDATE sessions SET expires_at = ? WHERE tenant_id = ? AND ended_at IS NULL AND expires_at > ?", params: [end, tenantId, end] });
  }
  // Together or not at all: asked again after a stop in between, the setting would already say this and end nothing.
  await db.apply(stmts);
}
