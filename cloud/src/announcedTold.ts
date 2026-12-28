// Telling every company of a change in who handles its data (24 Dec 2026, governance; the list: ../../src/lib/announced.ts).
// The daily job tells the owners of every open, real company: a security event they read in the console, once, and an
// e-mail. The two are kept apart (announced_told): an event that could not be written is written the next day, and an
// e-mail that did not go is tried again the next day, for the owners who do not have it yet, with the same key, so a mail
// that went is not sent again (./mailOut.ts). An answer to it goes to the address the agreement names for writing. No e-mail service at all is an error in the log, each day, until there is one.
//
// A change is told until it was told, not only before it starts: an emergency starts the day it is announced, and the
// job may see it a day later. It then says that it began. A company that came after the start is not told of the past:
// the public log has it all. Reads and tells only: nothing here changes a service or a model.
import { ANNOUNCED, NOTICE_DAYS, type Announcement } from "../../src/lib/announced.js";
import { CONTACT } from "../../src/breach/papers.js";
import { isDemoTenant } from "./guest/guest.js";
import { logEvent } from "./log.js";
import { oncePerDb } from "./oncePerDb.js";
import { tellEveryOwner, type NoticeResult, type OwnerNoticeEnv } from "./ownerNotice.js";
import { SITE_ORIGIN } from "./siteOrigin.js";
import { isTryTenant } from "./try/start.js";

export const ANNOUNCED_SCHEMA = ["CREATE TABLE IF NOT EXISTS announced_told (tenant_id TEXT NOT NULL, announced_id TEXT NOT NULL, told_at TEXT NOT NULL, mailed TEXT NOT NULL DEFAULT '', mail_done_at TEXT, PRIMARY KEY (tenant_id, announced_id))"] as const;
export const announcedTable = oncePerDb(ANNOUNCED_SCHEMA);
export const LOG_PAGE = `${SITE_ORIGIN}/subprocessor-changes`;

/** The notice in one text, English and then Dutch: what changes, from when, and what an owner can do; past tense once it began. */
export function announcedText(a: Announcement, today: string): string {
  const en = a.from ? `${a.from} becomes ${a.to}.` : `New: ${a.to}.`, nl = a.from ? `${a.from} wordt ${a.to}.` : `Nieuw: ${a.to}.`;
  const began = a.starts_on < today, ahead = a.starts_on > today;
  return [
    began ? `Since ${a.starts_on}, something has changed in who handles your company's data at Purser.` : `From ${a.starts_on}, something changes in who handles your company's data at Purser.`, "", `${en} ${a.says.en}`,
    ...(a.emergency ? ["", `This is sooner than the ${NOTICE_DAYS} days we promise, because: ${a.emergency.en}`] : []),
    "", `You need to do nothing. If you object, answer ${ahead ? "before that day" : "this e-mail"}; if we find no solution you can end the service without cost.`, `All changes: ${LOG_PAGE}`,
    "", "---", "",
    began ? `Sinds ${a.starts_on} is er iets veranderd in wie de gegevens van je bedrijf verwerkt bij Purser.` : `Vanaf ${a.starts_on} verandert er iets in wie de gegevens van je bedrijf verwerkt bij Purser.`, "", `${nl} ${a.says.nl}`,
    ...(a.emergency ? ["", `Dat is eerder dan de ${NOTICE_DAYS} dagen die we beloven, want: ${a.emergency.nl}`] : []),
    "", `Je hoeft niets te doen. Heb je bezwaar? Antwoord dan ${ahead ? "voor die dag" : "op deze e-mail"}; vinden we geen oplossing, dan kun je zonder kosten stoppen.`, `Alle wijzigingen: ${LOG_PAGE}`,
  ].join("\n");
}

/** One company and what it has of one change: nothing yet, or the event without all of its e-mails. */
interface Left { id: string; told_at: string | null; mailed: string | null }

/** The companies that were there when the change began and do not have all of it yet. A retry ends NOTICE_DAYS after the start and the first try. */
const leftOf = (sql: OwnerNoticeEnv["sql"], a: Announcement, now: Date): Promise<Left[]> => {
  const long = new Date(now.getTime() - NOTICE_DAYS * 86_400_000).toISOString();
  return sql.all<Left>("SELECT t.id, a.told_at, a.mailed FROM tenants t LEFT JOIN announced_told a ON a.tenant_id = t.id AND a.announced_id = ? WHERE t.closed_at IS NULL AND substr(t.created_at, 1, 10) <= ? AND a.mail_done_at IS NULL AND (a.told_at IS NULL OR a.told_at > ? OR ? > ?) ORDER BY t.id", [a.id, a.starts_on, long, a.starts_on, long]);
};

/** One day's job: how many companies were told of how many changes (an e-mail tried again counts for nothing new). One company's failure never stops another's. */
export async function tellAnnounced(env: OwnerNoticeEnv, now: Date, list: readonly Announcement[] = ANNOUNCED): Promise<number> {
  if (!list.length) return 0;
  await announcedTable(env.sql);
  const iso = now.toISOString(), today = iso.slice(0, 10);
  let told = 0, waiting = 0;
  const caughtUp = new Set<string>();
  for (const a of list) for (const t of (await leftOf(env.sql, a, now)).filter((x) => !isTryTenant(x.id) && !isDemoTenant(x.id))) {
    try {
      const again = t.told_at !== null, have = (t.mailed ?? "").split(" ").filter(Boolean);
      // Kept first, so a second run of the job (or two at once) writes nobody a second event.
      if (!again && (await env.sql.run("INSERT INTO announced_told (tenant_id, announced_id, told_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING", [t.id, a.id, iso])).changes !== 1) continue;
      if (again && !env.alerts?.email) { waiting++; continue; }
      // E-mails still waiting, as from before there was a mail service: one change a day for a company, the oldest first.
      if (again && caughtUp.has(t.id)) continue;
      if (again) caughtUp.add(t.id);
      const r = await tellEveryOwner(env, t.id, { kind: "service.announced", actor: "purser", hook: "security.service_announced", detail: { change: a.id, new: a.to, replaces: a.from, starts_on: a.starts_on, sooner_because: a.emergency?.en ?? null }, say: announcedText(a, today), mail: { key: `announced:${a.id}:${t.id}`, have, again, replyTo: CONTACT } }, now);
      if (!again) {
        if (!r.recorded) { await env.sql.run("DELETE FROM announced_told WHERE tenant_id = ? AND announced_id = ?", [t.id, a.id]); continue; }
        told++;
      }
      if (!env.alerts?.email) { waiting++; continue; }
      await keepMailed(env, t.id, a.id, have, r, now);
    } catch (e) { logEvent("error", "announced_tell_failed", { tenant: t.id, change: a.id, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }, now); }
  }
  if (waiting) logEvent("error", "announced_no_email_service", { companies_waiting: waiting }, now);
  return told;
}

/** Writes down whose e-mail went; done only when every owner with an address has it, and at least one had an address. */
async function keepMailed(env: OwnerNoticeEnv, tenantId: string, change: string, have: readonly string[], r: NoticeResult, now: Date): Promise<void> {
  const all = [...new Set([...have, ...r.emails.filter((e) => e.status === "sent").map((e) => e.owner)])], failed = r.emails.length - r.emails.filter((e) => e.status === "sent").length;
  const done = all.length > 0 && failed === 0;
  await env.sql.run("UPDATE announced_told SET mailed = ?, mail_done_at = ? WHERE tenant_id = ? AND announced_id = ?", [all.join(" "), done ? now.toISOString() : null, tenantId, change]);
  if (failed) logEvent("error", "announced_email_failed", { tenant: tenantId, change, failed }, now);
  else if (!all.length) logEvent("warn", "announced_no_address", { tenant: tenantId, change }, now);
}
