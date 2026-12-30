// The end of a pilot (21 Dec 2026, the owner: a pilot company sees where it stands, is told in time, and is not kept
// for ever). The window itself is ./pilotWindow.ts (30 days, 100 own invoices, only the platform extends it); this is
// what happens around its end, on the scheduled job, for pilot companies only:
//
//   five days before   every owner is told (day 25 of 30)
//   at the end         every owner is told what stops, how to go on, how to take the export, and when Purser closes it
//   CLOSE_DAYS later   not extended: Purser closes the company as offboarding does (./privacy.ts offboardEndedPilot):
//                      sign-ins, passkeys, keys and message targets go at once; the books after the 30-day grace period,
//                      by the daily job (purgeExpired). Never before the notice really reached someone CLOSE_DAYS
//                      earlier, never under a legal hold, never once extended (both checked again at commit).
//   a firm that asked  to go on or to talk, and nobody answered yet: not closed. It stays open to read, nothing is deleted,
//                      and the platform's owner is told every REMIND_DAYS days. Answered, it still has ANSWERED_DAYS. In
//                      any case it is closed WAIT_DAYS after the day it would have closed: every page and notice says so
//                      (closeDays). A request not answered by then stays for a person until the data is deleted.
//   when all is gone   the receipt says so: a page with the days on it and nothing of the company's, whose address the
//                      owners got with the notices. An e-mail address kept only to confirm its own deletion would be one
//                      more thing to delete.
//
// "Told" is the company's security events, its signed webhook, an e-mail to each owner and its Slack, Teams, ntfy or
// WhatsApp alert targets, each only where it is set up; the portal shows the same line whatever is off. It counts as
// reached only when an active owner had it: the e-mail to their address was taken, or they opened the portal after it. A
// channel alone is no owner, and an address of someone deactivated is not an owner's any more. Until then it is sent
// again on every run, the company stays open, and the platform admin sees it waits (pilotsNotTold).
// Every query names its company, but for the one that finds which pilots' ends are near.
import type { ConnectEnv } from "./connect.js";
import { dlpText } from "../../src/lib/dlp.js";
import type { Caller } from "./auth.js";
import { keepNumber, liveTargetsOf, sendPlain, type AlertProviders } from "./alerts.js";
import { randomToken } from "./crypto.js";
import { dropClosedKeys } from "./closing.js";
import { copiesPath } from "./copiesElsewhere.js";
import { egressAllowed } from "./egress.js";
import type { EngineApi } from "./engine/api.js";
import { logEvent } from "./log.js";
import type { Outbound } from "./monitor.js";
import { tellEveryOwner } from "./ownerNotice.js";
import { companyMode, pilotMoney, practiceQuota } from "./pilot.js";
import { claudeReadsView } from "./pilotReads.js";
import { PILOT_WINDOW, pilotWindow, type PilotWindow } from "./pilotWindow.js";
import { freezeState } from "./platformFreeze.js";
import { graceDay, offboardEndedPilot } from "./privacy.js";
import type { Sql } from "./store.js";
import { mailedBy } from "./whoGets.js";

/** Days before the end when the owners are told first (day 25 of 30), and days after it when Purser closes the pilot. */
export const WARN_DAYS = 5;
export const CLOSE_DAYS = 14;
/** The most days an unanswered request keeps the company open past that; the days it still has after an answer; and how often the platform's owner is told that it waits. */
export const WAIT_DAYS = 60;
export const ANSWERED_DAYS = 7;
export const REMIND_DAYS = 3;
const DAY_MS = 86_400_000;
const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

interface EndRow { ends_at: string; told_ending_at: string | null; told_ended_at: string | null; ended_reached_at: string | null; ended_tries: number; receipt: string; closed_at: string | null; delete_after: string | null; deleted_at: string | null }
const endOf = (sql: Sql, tenantId: string): Promise<EndRow | null> =>
  sql.first<EndRow>("SELECT ends_at, told_ending_at, told_ended_at, ended_reached_at, ended_tries, receipt, closed_at, delete_after, deleted_at FROM pilot_end WHERE tenant_id = ?", [tenantId]);

/** The company's row for this end; an extension moves the end, so its notices start again. */
async function rowFor(sql: Sql, tenantId: string, endsAt: string): Promise<EndRow> {
  await sql.run("INSERT OR IGNORE INTO pilot_end (tenant_id, ends_at, receipt) VALUES (?, ?, ?)", [tenantId, endsAt, `r${randomToken(24).replace(/[^A-Za-z0-9]/g, "x")}`]);
  await sql.run("UPDATE pilot_end SET ends_at = ?, told_ending_at = NULL, told_ended_at = NULL, ended_reached_at = NULL, ended_tries = 0 WHERE tenant_id = ? AND ends_at <> ? AND closed_at IS NULL", [endsAt, tenantId, endsAt]);
  return (await endOf(sql, tenantId))!;
}

/** The day Purser closes a pilot that is not extended: CLOSE_DAYS after its end, or after the notice reached them, whichever is later. */
export function closesOn(endsAt: string, reachedAt: string | null): string {
  return day(Math.max(Date.parse(endsAt), reachedAt ? Date.parse(reachedAt) : 0) + CLOSE_DAYS * DAY_MS);
}

/** What a company asked at its end (./pilotNext.ts): how many wait for an answer, and when the last one was answered. */
interface Asked { open: number; answered_at: string | null }
const askedOf = async (sql: Sql, tenantId: string): Promise<Asked> =>
  (await sql.first<Asked>("SELECT COUNT(*) - COUNT(handled_at) AS open, MAX(handled_at) AS answered_at FROM pilot_next WHERE tenant_id = ?", [tenantId])) ?? { open: 0, answered_at: null };

/**
 * The day a pilot closes as things stand, the one rule for the job, the pages and the notices. `closes`: once nothing waits
 * for an answer; `latest`: the upper limit, which no request moves; `on`: the one that counts now.
 */
export function closeDays(endsAt: string, reachedAt: string | null, a: Asked): { on: string; closes: string; latest: string } {
  const usual = closesOn(endsAt, reachedAt), later = (from: string, n: number) => day(Date.parse(from) + n * DAY_MS), latest = later(usual, WAIT_DAYS);
  const answered = a.answered_at ? later(a.answered_at, ANSWERED_DAYS) : usual, closes = [latest, answered > usual ? answered : usual].sort()[0]!;
  return { on: a.open ? latest : closes, closes, latest };
}

export interface PilotEndEnv { sql: Sql; origin: string; /** The platform owner's phone (./app.ts operatorPing): a firm's address and days, never more. */ operatorNtfy?: { url: string; token?: string } | undefined; outbound?: Outbound | undefined; retryDelayMs?: number | undefined; alerts?: AlertProviders | undefined; engine?: ((tenantId: string) => EngineApi) | undefined; connect?: ConnectEnv | undefined }
export const receiptUrl = (origin: string, receipt: string): string => `${origin.replace(/\/$/, "")}/#/deleted?r=${receipt}`;

/** What each notice says, in the company's language. Plain words, no company data, one link: the deletion receipt. */
export function endWords(kind: "ending" | "ended" | "closed", nl: boolean, x: { ends: string; closes: string; deletes: string; receipt: string; /** The upper limit, and whether a request of theirs still waits for an answer. */ latest: string; waits?: boolean; /** Where what is asked of other services is read (./copiesElsewhere.ts). */ copies?: string }): string {
  const then = x.waits
    ? { en: `Max still has to answer you. Until he does, Purser closes and deletes nothing, until ${x.latest} at the latest. Your data is deleted 30 days after the closing.`,
      nl: `Max moet je nog antwoorden. Tot die tijd sluit en verwijdert Purser niets, uiterlijk tot ${x.latest}. Je gegevens worden 30 dagen na de sluiting verwijderd.` }
    : { en: `If you do nothing, Purser closes your company on ${x.closes} and deletes its data 30 days later. If you ask to go on or to talk, Purser first waits for Max's answer, until ${x.latest} at the latest.`,
      nl: `Doe je niets, dan sluit Purser op ${x.closes} het account van je bedrijf en verwijdert het de gegevens in Purser 30 dagen later. Vraag je om verder te gaan of om een gesprek, dan wacht Purser eerst op het antwoord van Max, uiterlijk tot ${x.latest}.` };
  const en = {
    ending: `Your Purser pilot ends on ${x.ends}. Until then nothing changes.\n\nOpen Purser Cloud to see what it did for you and to choose: go on, talk to Max, or stop. To take your data with you, open Settings, Your data.`,
    ended: `Your Purser pilot ended on ${x.ends}. No new invoice is taken in and no payment is filed. Everything is still there to read.\n\nOpen Purser Cloud to choose: go on, talk to Max, or stop. ${then.en} Take your export first: Settings, Your data.\n\nCheck the deletion here: ${x.receipt}`,
    closed: `Your Purser pilot is closed. Sign-ins, passkeys and keys are gone now. Your invoices and books are deleted after ${x.deletes}.\n\nCheck the deletion here: ${x.receipt}${x.copies ? `\n\nOther services may still have a copy. What happens there: ${x.copies}` : ""}`,
  }, dutch = {
    ending: `Je Purser-pilot eindigt op ${x.ends}. Tot die dag verandert er niets.\n\nOpen Purser Cloud om te zien wat het voor je deed en om te kiezen: verder gaan, met Max praten of stoppen. Wil je je gegevens meenemen, open dan Instellingen, Je gegevens.`,
    ended: `Je Purser-pilot is geëindigd op ${x.ends}. Purser neemt geen nieuwe facturen meer aan en dient geen betalingen meer in. Je kunt alles nog lezen.\n\nOpen Purser Cloud om te kiezen: verder gaan, met Max praten of stoppen. ${then.nl} Maak eerst je export: Instellingen, Je gegevens.\n\nControleer de verwijdering hier: ${x.receipt}`,
    closed: `Je Purser-pilot is gesloten. Inlogs, passkeys en sleutels zijn nu weg. Je facturen en boekhouding in Purser worden na ${x.deletes} verwijderd.\n\nControleer de verwijdering hier: ${x.receipt}${x.copies ? `\n\nAndere diensten kunnen nog een kopie hebben. Wat daar gebeurt: ${x.copies}` : ""}`,
  };
  return (nl ? dutch : en)[kind];
}

/** Sends one notice everywhere it can go. True when it reached an active owner: the e-mail to their own address was taken. */
async function tell(env: PilotEndEnv, tenantId: string, kind: "ending" | "ended", w: PilotWindow, row: EndRow, now: Date): Promise<boolean> {
  const nl = (await env.sql.first<{ language: string }>("SELECT language FROM tenants WHERE id = ?", [tenantId]))?.language === "nl";
  const asked = await askedOf(env.sql, tenantId), d = closeDays(w.ends_at, now.toISOString(), asked), say = endWords(kind, nl, { ends: w.ends_at.slice(0, 10), closes: d.closes, latest: d.latest, waits: asked.open > 0, deletes: "", receipt: receiptUrl(env.origin, row.receipt) });
  // Tried again after nobody got it: the company's log keeps one event for the end, not one per try.
  const sent = await tellEveryOwner(env, tenantId, { ...(kind === "ended" && row.told_ended_at ? { event: false } : {}), kind: `pilot.${kind}`, actor: "purser", hook: `pilot.${kind}`, detail: { pilot_ends: w.ends_at.slice(0, 10), ...(kind === "ended" ? { closes_on: d.on } : {}) }, say, mail: { key: `pilot-${kind}:${tenantId}:${w.ends_at}` } }, now);
  const active = new Set((await env.sql.all<{ id: string }>(`SELECT u.id FROM users u LEFT JOIN people_access pa ON pa.tenant_id = u.tenant_id AND pa.user_id = u.id
    WHERE u.tenant_id = ? AND u.role = 'owner' AND u.erased_at IS NULL AND pa.deactivated_at IS NULL`, [tenantId])).map((u) => u.id));
  // The owners' own addresses had the e-mail above: here the company's other alert channels, which count for nobody.
  for (const t of (await liveTargetsOf(env.sql, tenantId, now)).filter((x) => x.channel !== "email" && x.target)) {
    const r = await sendPlain({ out: env.outbound, providers: env.alerts, tenantId }, t.channel, t.target!, { subject: nl ? "Purser-pilot" : "Purser pilot", text: say }, `pilot-${kind}:${w.ends_at}:${t.id}`);
    await keepNumber(env.sql, tenantId, t.channel, t.target!, r, now);
  }
  return sent.emails.some((e) => e.status === "sent" && active.has(e.owner));
}

/** The last mail to each owner of a closed pilot. One that did not go is logged as not sent, never left out. */
export async function closedMails(env: PilotEndEnv, tenantId: string, people: readonly { id: string; role: string; email: string | null }[], x: { nl: boolean; deletes: string; receipt: string; copies?: string | undefined }, now: Date): Promise<void> {
  const email = env.alerts?.email, text = endWords("closed", x.nl, { ends: "", closes: "", latest: "", deletes: x.deletes, receipt: receiptUrl(env.origin, x.receipt), ...(x.copies ? { copies: `${env.origin.replace(/\/$/, "")}${copiesPath(x.copies)}${x.nl ? "?lang=nl" : ""}` } : {}) });
  const to = people.filter((p) => p.role === "owner" && p.email);
  if (!email || !to.length) { logEvent("warn", "pilot_closed_mail_failed", { tenant: tenantId, note: `no e-mail was sent: ${email ? "no owner has an address" : "this cloud has no mail provider"}` }, now); return; }
  for (const p of to) {
    let ok = false;
    try { ok = (await email.send({ to: p.email!, subject: x.nl ? "[Purser] Je pilot is gesloten" : "[Purser] Your pilot is closed", idempotencyKey: `pilot-closed:${tenantId}:${p.id}`, tenant: tenantId, text })).ok; } catch { /* not sent: logged below */ }
    if (!ok) logEvent("warn", "pilot_closed_mail_failed", { tenant: tenantId, owner: p.id }, now);
  }
}

/** Closes one ended pilot: everything in the database in one guarded write, then the engine's approval keys (./closing.ts). */
async function close(env: PilotEndEnv, tenantId: string, row: EndRow, now: Date, unanswered: boolean): Promise<boolean> {
  const { sql } = env;
  const people = await sql.all<{ id: string; role: string; email: string | null }>(`SELECT u.id, u.role, u.email FROM users u LEFT JOIN people_access pa ON pa.tenant_id = u.tenant_id AND pa.user_id = u.id
    WHERE u.tenant_id = ? AND u.erased_at IS NULL AND pa.deactivated_at IS NULL ORDER BY u.id`, [tenantId]);
  const nl = (await sql.first<{ language: string }>("SELECT language FROM tenants WHERE id = ?", [tenantId]))?.language === "nl";
  const out = await offboardEndedPilot(sql, { tenantId, endedBefore: row.ends_at, now, unanswered, engine: Boolean(env.engine), deployment: { mail: mailedBy(env.alerts), ...(env.connect ? { connect: env.connect } : {}) } });
  if (!out) return false;
  await dropClosedKeys(env, now, tenantId);
  await sql.run("UPDATE pilot_end SET closed_at = ?, delete_after = ? WHERE tenant_id = ?", [out.closed_at, out.purge_after, tenantId]);
  // The addresses are out of the database by now; these are the ones read just before, used once.
  await closedMails(env, tenantId, people, { nl, deletes: out.purge_after, receipt: row.receipt, copies: out.copies_elsewhere?.receipt }, now);
  return true;
}

/** Every REMIND_DAYS days a company's request goes unanswered, the platform's owner is told once: its address and the days, no word of what it asked. */
async function remind(env: PilotEndEnv, now: Date): Promise<void> {
  const before = new Date(now.getTime() - REMIND_DAYS * DAY_MS).toISOString(), iso = now.toISOString();
  const due = await env.sql.all<{ id: string; slug: string; since: string; closed_at: string | null }>(`SELECT t.id, t.slug, t.closed_at, MIN(n.at) AS since FROM pilot_next n JOIN tenants t ON t.id = n.tenant_id
    WHERE n.handled_at IS NULL GROUP BY t.id HAVING MIN(n.at) <= ? AND COALESCE(MAX(n.reminded_at), '') <= ? ORDER BY since LIMIT 200`, [before, before]);
  for (const t of due) {
    // Claimed before it is sent, so two runs at once tell it once.
    if (!(await env.sql.run("UPDATE pilot_next SET reminded_at = ? WHERE tenant_id = ? AND handled_at IS NULL AND COALESCE(reminded_at, '') <= ?", [iso, t.id, before])).changes) continue;
    const d = t.closed_at ? null : await pilotDates(env.sql, t.id, now, { open: false }), days = Math.floor((now.getTime() - Date.parse(t.since)) / DAY_MS);
    logEvent("warn", "pilot_ask_unanswered", { tenant: t.id, days }, now);
    const topic = env.operatorNtfy;
    if (!topic?.url || !env.outbound || !egressAllowed(topic.url)) continue;
    const headers: Record<string, string> = { "content-type": "text/plain; charset=utf-8", title: "Purser: a pilot waits for your answer", tags: "hourglass", ...(topic.token ? { authorization: `Bearer ${topic.token}` } : {}) };
    const body = `${t.slug}: asked ${days} days ago and still has no answer.${t.closed_at ? " Purser closed it at the limit; its request is still there." : d?.phase === "over" && d.latest_on ? ` Purser keeps it open until ${d.latest_on} at the latest.` : ""} Answer it on the Companies page (#/platform).`;
    try { await env.outbound(topic.url, { method: "POST", redirect: "manual", headers, body: dlpText("message", body) }); } catch { logEvent("warn", "pilot_ask_ping_failed", { tenant: t.id }, now); }
  }
}

/** The notice about this end reached an owner: Purser may close the company CLOSE_DAYS after this. Only once it was sent, and once. */
const reached = (sql: Sql, tenantId: string, endsAt: string, iso: string) =>
  sql.run("UPDATE pilot_end SET ended_reached_at = ? WHERE tenant_id = ? AND ends_at = ? AND told_ended_at IS NOT NULL AND ended_reached_at IS NULL AND closed_at IS NULL", [iso, tenantId, endsAt]);

/** The ended pilots nobody could be told about yet, for the platform admin: they are not closed until someone is. */
export async function pilotsNotTold(sql: Sql): Promise<{ tenant_id: string; slug: string; name: string; ended_on: string; first_try: string; tries: number }[]> {
  return sql.all(`SELECT e.tenant_id, t.slug, t.name, substr(e.ends_at, 1, 10) AS ended_on, substr(e.told_ended_at, 1, 10) AS first_try, e.ended_tries AS tries FROM pilot_end e
    JOIN tenants t ON t.id = e.tenant_id AND t.closed_at IS NULL JOIN company_modes m ON m.tenant_id = e.tenant_id AND m.id = 'main' AND m.pilot = 1
    WHERE e.told_ended_at IS NOT NULL AND e.ended_reached_at IS NULL AND e.closed_at IS NULL ORDER BY e.ends_at LIMIT 200`, []);
}

/**
 * The scheduled job: each pilot's notices, its close, and the receipts of the companies whose data is gone. One company
 * that fails is logged and tried again on the next run; the others go on. A notice is claimed before it is sent, so two
 * runs at once send it once; the one about the end is sent on every run until it reached someone.
 */
export async function runPilotEnds(env: PilotEndEnv, now: Date): Promise<{ told: number; closed: number; confirmed: number }> {
  const { sql } = env, iso = now.toISOString(), out = { told: 0, closed: 0, confirmed: 0 };
  // A window that moved since (an extension) starts its notices again, also when its new end is far off: what the owners
  // were told about another end never counts towards a close.
  await sql.run("UPDATE pilot_end SET ends_at = (SELECT w.ends_at FROM pilot_window w WHERE w.tenant_id = pilot_end.tenant_id), told_ending_at = NULL, told_ended_at = NULL, ended_reached_at = NULL, ended_tries = 0 WHERE closed_at IS NULL AND EXISTS (SELECT 1 FROM pilot_window w WHERE w.tenant_id = pilot_end.tenant_id AND w.ends_at <> pilot_end.ends_at)", []);
  // Closed by its owner, or by a run that stopped before it wrote this: the receipt still ends as it should.
  await sql.run(`UPDATE pilot_end SET closed_at = (SELECT t.closed_at FROM tenants t WHERE t.id = pilot_end.tenant_id), delete_after = (SELECT t.purge_after FROM tenants t WHERE t.id = pilot_end.tenant_id)
    WHERE closed_at IS NULL AND EXISTS (SELECT 1 FROM tenants t WHERE t.id = pilot_end.tenant_id AND t.closed_at IS NOT NULL)`, []);
  const near = await sql.all<{ tenant_id: string }>(`SELECT w.tenant_id FROM pilot_window w JOIN company_modes m ON m.tenant_id = w.tenant_id AND m.id = 'main' AND m.pilot = 1
    JOIN tenants t ON t.id = w.tenant_id AND t.closed_at IS NULL WHERE w.ends_at <= ? ORDER BY w.ends_at LIMIT 500`, [new Date(now.getTime() + WARN_DAYS * DAY_MS).toISOString()]);
  for (const { tenant_id: id } of near) {
    try {
      const w = await pilotWindow(sql, id, now, { open: false });
      if (!w) continue;
      const row = await rowFor(sql, id, w.ends_at);
      const over = Date.parse(w.ends_at) <= now.getTime();
      if (!over) {
        if (!row.told_ending_at && (await sql.run("UPDATE pilot_end SET told_ending_at = ? WHERE tenant_id = ? AND ends_at = ? AND told_ending_at IS NULL", [iso, id, w.ends_at])).changes === 1) { await tell(env, id, "ending", w, row, now); out.told++; }
        continue;
      }
      if (!row.ended_reached_at) {
        const mine = await sql.run("UPDATE pilot_end SET told_ended_at = COALESCE(told_ended_at, ?), ended_tries = ended_tries + 1 WHERE tenant_id = ? AND ends_at = ? AND ended_reached_at IS NULL AND ended_tries = ?", [iso, id, w.ends_at, row.ended_tries]);
        if (mine.changes !== 1) continue;
        if (await tell(env, id, "ended", w, row, now)) await reached(sql, id, w.ends_at, iso);
        else logEvent("warn", "pilot_end_not_told", { tenant: id, tries: row.ended_tries + 1 }, now);
        out.told++;
        continue;
      }
      const asked = await askedOf(sql, id);
      if (closeDays(w.ends_at, row.ended_reached_at, asked).on <= iso.slice(0, 10) && (await close(env, id, row, now, asked.open > 0))) out.closed++;
    } catch (e) { logEvent("error", "pilot_end_failed", { tenant: id, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }, now); }
  }
  try { await remind(env, now); } catch (e) { logEvent("error", "pilot_remind_failed", { error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }, now); }
  // The daily job purged these (./privacy.ts purgeExpired): nothing of them is left but this row, which now says so.
  out.confirmed = (await sql.run("UPDATE pilot_end SET deleted_at = ? WHERE closed_at IS NOT NULL AND deleted_at IS NULL AND tenant_id IN (SELECT id FROM tenants WHERE name = '[purged]')", [iso])).changes;
  return out;
}

/** What a receipt says to whoever holds it: days, never whose. Null: no such receipt. */
export async function deletionReceipt(sql: Sql, receipt: string): Promise<{ state: "open" | "closed" | "deleted"; closed_on: string | null; deletes_after: string | null; deleted_on: string | null } | null> {
  const r = await sql.first<{ closed_at: string | null; delete_after: string | null; deleted_at: string | null }>("SELECT closed_at, delete_after, deleted_at FROM pilot_end WHERE receipt = ?", [receipt]);
  if (!r) return null;
  const d = (s: string | null) => s?.slice(0, 10) ?? null;
  return { state: r.deleted_at ? "deleted" : r.closed_at ? "closed" : "open", closed_on: d(r.closed_at), deletes_after: d(r.delete_after), deleted_on: d(r.deleted_at) };
}

/** The days of a pilot's end, on every page the same: what was said and what is done come from the same rule (above). */
export interface PilotDates {
  /** running; week: seven days or fewer; day: it ends tomorrow; last: it ends today; over. */
  phase: "running" | "week" | "day" | "last" | "over";
  ends_on: string;
  /** Calendar days: 0 on the last day and after it. */
  days_left: number;
  /** When Purser closes the company unless it goes on (before the end: the earliest day; while it waits for an answer after the end: the latest); null while no owner could be told. */
  closes_on: string | null;
  /** It asked to go on or to talk and nobody answered yet: it is not closed until somebody does, or until latest_on. */
  waits: boolean;
  /** The upper limit: the last day an unanswered request can keep it open; null as closes_on is. */
  latest_on: string | null;
  /** The grace period after that; then the daily job deletes what is left. */
  deletes_on: string | null;
}
export const LAST_WEEK = 7;
/** Calendar days to the end: 0 on the last day, 1 the day before; so the number and the words on every page agree. */
const daysTo = (endsAt: string, now: Date): number => Math.round((Date.parse(endsAt.slice(0, 10)) - Date.parse(now.toISOString().slice(0, 10))) / DAY_MS);
export function phaseOf(endsAt: string, now: Date): PilotDates["phase"] {
  const left = Date.parse(endsAt) - now.getTime(), days = daysTo(endsAt, now);
  return left <= 0 ? "over" : days <= 0 ? "last" : days === 1 ? "day" : days <= LAST_WEEK ? "week" : "running";
}
function datesOf(w: PilotWindow, row: EndRow | null, asked: Asked, now: Date): PilotDates {
  const phase = phaseOf(w.ends_at, now), over = phase === "over", same = row && row.ends_at === w.ends_at ? row : null;
  // Told, and it reached nobody: no day can be said yet.
  const d = over && same?.told_ended_at && !same.ended_reached_at ? null : closeDays(w.ends_at, over ? same?.ended_reached_at ?? now.toISOString() : null, asked), closes = d && (over ? d.on : d.closes);
  return { phase, ends_on: w.ends_at.slice(0, 10), days_left: over ? 0 : daysTo(w.ends_at, now), closes_on: closes, deletes_on: closes && graceDay(new Date(closes)), waits: asked.open > 0, latest_on: d && d.latest };
}
/** The days a closed pilot was closed and is deleted after, as they were written down. */
export async function closedDays(sql: Sql, tenantId: string): Promise<{ closes_on: string | null; deletes_on: string | null }> {
  const r = await endOf(sql, tenantId);
  return { closes_on: r?.closed_at?.slice(0, 10) ?? null, deletes_on: r?.delete_after?.slice(0, 10) ?? null };
}
/** Null for a company that is not a pilot. `open: false` only looks: it never starts a company's 30 days. `answered`: as the days are once its request is answered now, for the text a person sends. */
export async function pilotDates(sql: Sql, tenantId: string, now: Date, o: { open?: boolean; answered?: boolean } = {}): Promise<PilotDates | null> {
  const w = await pilotWindow(sql, tenantId, now, o);
  return w && datesOf(w, await endOf(sql, tenantId), o.answered ? { open: 0, answered_at: now.toISOString() } : await askedOf(sql, tenantId), now);
}

/** Where a pilot company stands, for the portal's first screen; null for a company that is not a pilot. Reads only. */
export async function pilotSummary(sql: Sql, tenantId: string, origin: string, now: Date) {
  const mode = await companyMode(sql, tenantId);
  const w = mode?.pilot ? await pilotWindow(sql, tenantId, now) : null;
  if (!mode || !w) return null;
  const row = await endOf(sql, tenantId), same = row && row.ends_at === w.ends_at ? row : null;
  const reads = await claudeReadsView(sql, tenantId), money = await pilotMoney(sql, tenantId, now);
  const practice = (await sql.first<{ n: number }>("SELECT n FROM intake_counts WHERE tenant_id = ? AND month = ? AND channel = 'generated'", [tenantId, now.toISOString().slice(0, 7)]))?.n ?? 0;
  const dates = datesOf(w, row, await askedOf(sql, tenantId), now);
  return {
    test_money: true, days: PILOT_WINDOW.days, days_left: w.days_left, ends_on: w.ends_at.slice(0, 10), ended: w.ended,
    invoices: { used: w.used, limit: w.invoice_limit, left: w.invoices_left }, practice: { used: practice, quota: practiceQuota(mode) },
    claude: { used: reads.used, allowance: reads.allowance, practice: reads.practice },
    /** The most one payment may be, in cents of test money; every payment waits for the signature of whoever approves. */
    payment_max_cents: money?.caps.invoice_max_cents ?? null,
    report: "#/exit",
    warned: Date.parse(w.ends_at) - now.getTime() <= WARN_DAYS * DAY_MS,
    closes_on: w.ended === "days" ? dates.closes_on : null,
    /** The days of the end, also before it: the same as on the closing page (./pilotNext.ts). */
    end: dates,
    receipt: same && w.ended === "days" ? receiptUrl(origin, same.receipt) : null,
  };
}

interface EndCtx { env: { sql: Sql; origin: string }; now: Date; params: string[]; caller: Caller | null }
export function pilotEndRoutes<C extends EndCtx>(kit: { json(status: number, body: unknown): Response }): { method: "GET"; path: string; summary: string; need: "read" | "public"; run: (c: C) => Promise<Response> }[] {
  return [
    { method: "GET", path: "/v1/pilot/summary", need: "read", summary: "Where a pilot company stands: { days, days_left, ends_on, ended (null, days or invoices), invoices: { used, limit, left } (its own), practice: { used, quota } (the generated ones, apart), claude: { used, allowance, practice: { used, at_most } }, payment_max_cents, report, warned (its end is five days away or past), closes_on and receipt (once ended: when Purser closes it unless extended, null while nobody could be told yet, and the page that confirms the deletion), end ({ phase, ends_on, days_left, closes_on, deletes_on, waits, latest_on }: the days of the end, also before it; waits: a request of theirs has no answer yet, so it is not closed before one, at the latest on latest_on) }. { pilot: false } for any other company. Changes nothing but this: an owner who opens it after the notice of the end has been told. Test money.",
      run: async (c) => {
        // The portal's own notice counts as told only here: a signed-in owner opened it, after the notice was sent.
        const who = c.caller!;
        if (who.kind === "session" && who.role === "owner" && !(await freezeState(c.env.sql)).on) {
          const row = await endOf(c.env.sql, who.tenantId);
          if (row?.told_ended_at && !row.ended_reached_at && row.ends_at <= c.now.toISOString()) await reached(c.env.sql, who.tenantId, row.ends_at, c.now.toISOString());
        }
        const s = await pilotSummary(c.env.sql, c.caller!.tenantId, c.env.origin, c.now); return kit.json(200, s ? { pilot: true, ...s } : { pilot: false }); } },
    { method: "GET", path: "/v1/pilot/deletion/{receipt}", need: "public", summary: "The deletion receipt of an ended pilot, by the address its owners were given: { state (open, closed or deleted), closed_on, deletes_after, deleted_on }. Days only: never whose. 404 for an unknown receipt.",
      run: async (c) => { const r = await deletionReceipt(c.env.sql, c.params[0]!); return r ? kit.json(200, r) : kit.json(404, { error: "no such receipt", code: "not_found" }); } },
  ];
}
