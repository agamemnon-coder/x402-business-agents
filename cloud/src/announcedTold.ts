// Telling every company of a change before it starts (24 Dec 2026, governance; the list: ../../src/lib/announced.ts). The
// daily job tells the owners of every open, real company once per change: a security event they read in the console and an
// e-mail. What was told is kept (announced_told), so nobody is told twice; a change whose event could not be written is
// told again the next day. A company that came after a change began is not told of the past: the public log has it all.
// Reads and tells only: nothing here changes a service or a model. Every query carries the tenant id.
import { ANNOUNCED, coming, NOTICE_DAYS, type Announcement } from "../../src/lib/announced.js";
import { isDemoTenant } from "./guest/guest.js";
import { logEvent } from "./log.js";
import { oncePerDb } from "./oncePerDb.js";
import { tellEveryOwner, type OwnerNoticeEnv } from "./ownerNotice.js";
import { SITE_ORIGIN } from "./siteOrigin.js";
import { isTryTenant } from "./try/start.js";

export const ANNOUNCED_SCHEMA = ["CREATE TABLE IF NOT EXISTS announced_told (tenant_id TEXT NOT NULL, announced_id TEXT NOT NULL, told_at TEXT NOT NULL, PRIMARY KEY (tenant_id, announced_id))"] as const;
export const announcedTable = oncePerDb(ANNOUNCED_SCHEMA);
export const LOG_PAGE = `${SITE_ORIGIN}/subprocessor-changes`;

/** The notice in one text, English and then Dutch: what changes, from when, and what an owner can do. */
export function announcedText(a: Announcement): string {
  const en = a.from ? `${a.from} becomes ${a.to}.` : `New: ${a.to}.`, nl = a.from ? `${a.from} wordt ${a.to}.` : `Nieuw: ${a.to}.`;
  return [
    `From ${a.starts_on}, something changes in who handles your company's data at Purser.`, "", `${en} ${a.says.en}`,
    ...(a.emergency ? ["", `This is sooner than the ${NOTICE_DAYS} days we promise, because: ${a.emergency.en}`] : []),
    "", "You need to do nothing. If you object, answer before that day; if we find no solution you can end the service without cost.", `All changes: ${LOG_PAGE}`,
    "", "---", "",
    `Vanaf ${a.starts_on} verandert er iets in wie de gegevens van je bedrijf verwerkt bij Purser.`, "", `${nl} ${a.says.nl}`,
    ...(a.emergency ? ["", `Dat is eerder dan de ${NOTICE_DAYS} dagen die we beloven, want: ${a.emergency.nl}`] : []),
    "", "Je hoeft niets te doen. Heb je bezwaar? Antwoord dan voor die dag; vinden we geen oplossing, dan kun je zonder kosten stoppen.", `Alle wijzigingen: ${LOG_PAGE}`,
  ].join("\n");
}

/** One day's job: how many companies were told of how many changes. One company's failure never stops another's. */
export async function tellAnnounced(env: OwnerNoticeEnv, now: Date, list: readonly Announcement[] = ANNOUNCED): Promise<number> {
  const soon = coming(now.toISOString().slice(0, 10), list);
  if (!soon.length) return 0;
  await announcedTable(env.sql);
  const companies = (await env.sql.all<{ id: string }>("SELECT id FROM tenants WHERE closed_at IS NULL ORDER BY id")).filter((t) => !isTryTenant(t.id) && !isDemoTenant(t.id));
  let told = 0;
  for (const { id } of companies) for (const a of soon) {
    try {
      // Kept first, so a second run of the job (or two at once) tells nobody twice.
      const kept = await env.sql.run("INSERT INTO announced_told (tenant_id, announced_id, told_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING", [id, a.id, now.toISOString()]);
      if (kept.changes !== 1) continue;
      const r = await tellEveryOwner(env, id, { kind: "service.announced", actor: "purser", hook: "security.service_announced", detail: { change: a.id, new: a.to, replaces: a.from, starts_on: a.starts_on, sooner_because: a.emergency?.en ?? null }, say: announcedText(a) }, now);
      if (r.recorded) told++;
      else await env.sql.run("DELETE FROM announced_told WHERE tenant_id = ? AND announced_id = ?", [id, a.id]);
      if (r.emails.some((e) => e.status === "failed")) logEvent("error", "announced_email_failed", { tenant: id, change: a.id }, now);
    } catch (e) { logEvent("error", "announced_tell_failed", { tenant: id, change: a.id, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }, now); }
  }
  return told;
}
