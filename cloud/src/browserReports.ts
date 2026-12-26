// What a browser refused on one of Purser Cloud's pages, counted (ASVS 5.0 V3.4.7, P11-001; 26 Dec 2026). Every page says
// where its content security policy reports to (REPORT_TO, added in ./baseHeaders.ts); a browser that blocks something then
// posts a report here. Kept: the day, the rule that was broken and how often. Never the page's address, what was blocked, a
// line of script or who it was: a report can carry a link with a key in it, and a count is enough to see that a page and its
// policy no longer fit, or that somebody tries something. Anyone may post, so a flood is cut twice: per address and per day.
import { bump, withinRate } from "./auth.js";
import { oncePerDb } from "./oncePerDb.js";
import type { Sql } from "./store.js";

export const REPORT_TYPES = ["application/reports+json", "application/csp-report", "application/json"];
export const REPORT_MAX_BYTES = 16_000;
/** Reports taken from one address in a minute, from everyone in a day, and read from one post. */
export const REPORTS_PER_MINUTE = 20, REPORTS_PER_DAY = 5_000, REPORTS_PER_POST = 20;
export const BROWSER_REPORTS_KEEP_DAYS = 90;

/** The rules counted by their own name; any other word a report sends counts as "other", so no text of a report is kept. */
const RULES = new Set(["default-src", "script-src", "script-src-elem", "script-src-attr", "style-src", "style-src-elem", "style-src-attr", "img-src", "font-src", "connect-src",
  "media-src", "object-src", "frame-src", "child-src", "worker-src", "manifest-src", "base-uri", "form-action", "frame-ancestors", "require-trusted-types-for", "trusted-types"]);

/** Also in cloud/migrations/0154_browser_reports.sql and 0001_init.sql. */
export const BROWSER_REPORTS_SCHEMA = "CREATE TABLE IF NOT EXISTS browser_reports (day TEXT NOT NULL, rule TEXT NOT NULL, n INTEGER NOT NULL CHECK (n >= 1), PRIMARY KEY (day, rule))";
const table = oncePerDb([BROWSER_REPORTS_SCHEMA]);

/** The rules named in a posted body: the Reporting API's list, or the older single csp-report. Anything else: none. */
export function rulesIn(body: unknown): string[] {
  const of = (o: unknown, ...keys: string[]): string => { for (const k of keys) { const v = (o as Record<string, unknown> | null)?.[k]; if (typeof v === "string") return RULES.has(v) ? v : "other"; } return "other"; };
  if (Array.isArray(body)) return body.slice(0, REPORTS_PER_POST).filter((r): r is { type: string; body?: unknown } => !!r && typeof r === "object" && (r as { type?: unknown }).type === "csp-violation").map((r) => of(r.body, "effectiveDirective"));
  const old = body && typeof body === "object" ? (body as { "csp-report"?: unknown })["csp-report"] : null;
  // The older form names the whole line in violated-directive: its first word is the rule.
  if (!old || typeof old !== "object") return [];
  const word = String((old as Record<string, unknown>)["effective-directive"] ?? (old as Record<string, unknown>)["violated-directive"] ?? "").split(" ")[0]!;
  return [RULES.has(word) ? word : "other"];
}

/** Counts a post's reports; false when this address, or the day, is over its limit (nothing is kept then). */
export async function countReports(sql: Sql, address: string, body: unknown, now: Date): Promise<boolean> {
  const rules = rulesIn(body);
  if (!rules.length) return true;
  if (!(await withinRate(sql, `browser-reports:${address}`, now, { windowSec: 60, max: REPORTS_PER_MINUTE }))) return false;
  const day = now.toISOString().slice(0, 10);
  if ((await bump(sql, "browser-reports", Math.floor(Date.parse(`${day}T00:00:00Z`) / 1000), rules.length)) > REPORTS_PER_DAY) return false;
  await table(sql);
  for (const [rule, n] of [...rules.reduce((m, r) => m.set(r, (m.get(r) ?? 0) + 1), new Map<string, number>())])
    await sql.run("INSERT INTO browser_reports (day, rule, n) VALUES (?, ?, ?) ON CONFLICT(day, rule) DO UPDATE SET n = browser_reports.n + excluded.n", [day, rule, n]);
  return true;
}

/** For the platform operator (GET /v1/admin/browser-reports): how often each rule was broken, per day, newest first. */
export async function browserReports(sql: Sql, now: Date): Promise<{ day: string; rule: string; n: number }[]> {
  await table(sql);
  return sql.all("SELECT day, rule, n FROM browser_reports WHERE day > ? ORDER BY day DESC, n DESC, rule LIMIT 2000", [new Date(now.getTime() - BROWSER_REPORTS_KEEP_DAYS * 86_400_000).toISOString().slice(0, 10)]);
}

/** The daily job. */
export async function pruneBrowserReports(sql: Sql, now: Date): Promise<number> {
  await table(sql);
  return (await sql.run("DELETE FROM browser_reports WHERE day <= ?", [new Date(now.getTime() - BROWSER_REPORTS_KEEP_DAYS * 86_400_000).toISOString().slice(0, 10)])).changes;
}
