// What one platform admin may not do to a company alone and in silence (P22-005, P08-040; 26 Dec 2026). PLATFORM_WRITES names
// every platform route that writes about one company, in one place, and says of each whether it waits, and why not when it
// does not. An act that waits loosens or opens something for that company. Where the deployment names its admins
// (adminPasskeys "required", both deployed Workers) it does not start when it is asked for:
//   - a second named admin starts it at once (POST /v1/admin/acts/{id}/confirm, with their own passkey), or
//   - it starts by itself after a day.
// Every owner and CFO of the company is told when it is asked for, and any of them stops it (POST /v1/waiting/{id}/stop, the
// same list as what a colleague loosened); so does an admin. The same admin under a second key is not two (holderOf), and
// neither is one whose passkey was registered in the day before.
//
// An act waits as a row of pending_changes, its id under "pa_", with an HMAC under the Worker's key over all it holds: a row
// written into D1 without that key starts nothing. It then runs through its own route, with every check made again, and only
// while the admin who asked still has that key and what it changes is as it was then: a limit lowered or a legal hold set
// anew in the meantime stands.
//
// What tightens is never held up. The platform freeze starts at once, and leaves a task: somebody writes down within three
// days why it was right (LOOK_BACK). One nobody looked back on raises an alarm every day until it is done.
import { adminPasskeyOf } from "./adminPasskeys.js";
import { hmacB64u, randomToken } from "./crypto.js";
import { logEvent } from "./log.js";
import { oncePerDb } from "./oncePerDb.js";
import { noticeEvent, tellEveryOwner, type OwnerNoticeEnv } from "./ownerNotice.js";
import { PLATFORM_ACT_PREFIX, type ChangeRow } from "./pendingChanges.js";
import { recordFinding } from "./securityLog.js";
import type { Sql } from "./store.js";
import { TenantDb } from "./tenant.js";

const DAY_MS = 86_400_000;
export const ACT_WAIT_MS = DAY_MS;
/** An act not started within a day of its time (Purser stood still) is closed, and the same people told. */
const LATE_MS = DAY_MS;
export type ActWhat = "pilot_limits" | "pilot_end_off" | "pilot_longer" | "hold_released" | "payments_go_on";
/** What Purser's own admin reads of a waiting act and of an emergency, for the platform's page: {name}, {by} and {why} filled in here, {at} there. */
const SAY: Record<ActWhat | "platform_freeze", { en: string; nl: string }> = {
  pilot_limits: { en: "{name}: higher limits, starts {at}. Asked by {by}.", nl: "{name}: hogere grenzen, gaat {at} in. Gevraagd door {by}." },
  pilot_end_off: { en: "{name}: no last day any more, starts {at}. Asked by {by}.", nl: "{name}: geen laatste dag meer, gaat {at} in. Gevraagd door {by}." },
  pilot_longer: { en: "{name}: a longer pilot, starts {at}. Asked by {by}.", nl: "{name}: een langere pilot, gaat {at} in. Gevraagd door {by}." },
  hold_released: { en: "{name}: the legal hold ends, starts {at}. Asked by {by}.", nl: "{name}: de bewaarplicht vervalt, gaat {at} in. Gevraagd door {by}." },
  payments_go_on: { en: "{name}: payments go on from the restored records, starts {at}. Asked by {by}.", nl: "{name}: betalingen gaan door vanaf de teruggezette gegevens, gaat {at} in. Gevraagd door {by}." },
  platform_freeze: { en: "Everything was stopped on {at}: {why}", nl: "Alles is stilgezet op {at}: {why}" },
};
/** One line of the platform page's first card, made here so the page's own script stays within its budget (./parts/budget.ts): a heading, or words with what can be done. `note`: what is typed first, and asked for so. */
export interface WaitLine { h?: Both; say?: Both; at?: string; note?: Both; do?: { b: Both; path: string }[] }
interface Both { en: string; nl: string }
/** What waits for an admin: acts of their day, emergencies nobody looked back on, and ended pilots whose owners no notice reached. */
export function waitLines(acts: readonly { id: string; say: Both; starts_at: string; second_admin: string | null }[], backs: readonly (LookBack & { say: Both })[], untold: readonly { name: string; slug: string; ended_on: string; tries: number }[]): WaitLine[] {
  const path = (id: string, what: string) => `/v1/admin/acts/${id}/${what}`;
  return [
    ...(acts.length ? [{ h: { en: "Waits its day", nl: "Wacht een dag" } }] : []),
    ...acts.map((a) => ({ say: a.say, at: a.starts_at, do: [...(a.second_admin ? [] : [{ b: { en: "Start it now", nl: "Nu laten ingaan" }, path: path(a.id, "confirm") }]), { b: { en: "Stop it", nl: "Stoppen" }, path: path(a.id, "stop") }] })),
    ...(backs.length ? [{ h: { en: "Look back within three days", nl: "Kijk binnen drie dagen terug" } }] : []),
    ...backs.map((b) => ({ say: b.say, at: b.at, note: { en: "What happened, and was it right?", nl: "Wat gebeurde er, en was het terecht?" }, do: [{ b: { en: "Write it down", nl: "Schrijf het op" }, path: `/v1/admin/look-backs/${b.id}` }] })),
    ...(untold.length ? [{ h: { en: "These pilots ended and no notice reached their owners", nl: "Deze pilots zijn afgelopen en geen bericht bereikte de eigenaren" } }] : []),
    ...untold.map((x) => ({ at: x.ended_on, say: { en: `${x.name} (${x.slug}): ended ${x.ended_on}, tried ${x.tries} times. It stays open until one does: reach the owner, or fix the e-mail address.`, nl: `${x.name} (${x.slug}): afgelopen op ${x.ended_on}, ${x.tries} keer geprobeerd. De pilot blijft open tot het lukt: bereik de eigenaar, of herstel het e-mailadres.` } })),
  ];
}
/** What the admin who asked reads at once. */
export const ASKED = { en: "Asked. It starts {at}, or when a second person of Purser starts it. The owners can stop it.", nl: "Gevraagd. Het gaat {at} in, of als een tweede persoon van Purser het laat ingaan. De eigenaren kunnen het stoppen." };
export function sayAct(what: string, v: Readonly<Record<"name" | "by" | "why", string>>, asks: Both | null = null): { en: string; nl: string } {
  const w = SAY[what as keyof typeof SAY] ?? { en: "{name}: {why}", nl: "{name}: {why}" }, fill = (s: string) => s.replace(/\{(name|by|why)\}/g, (_, k: "name" | "by" | "why") => v[k]);
  return { en: fill(w.en) + (asks ? ` ${asks.en}.` : ""), nl: fill(w.nl) + (asks ? ` ${asks.nl}.` : "") };
}
const FIELDS: Readonly<Record<string, Both>> = {
  invoice_max_eur: { en: "most per invoice (euro)", nl: "hoogste bedrag per factuur (euro)" }, day_eur: { en: "most a day (euro)", nl: "hoogste bedrag per dag (euro)" },
  month_eur: { en: "most a month (euro)", nl: "hoogste bedrag per maand (euro)" }, budget_eur: { en: "most in all (euro)", nl: "hoogste bedrag in totaal (euro)" },
  invoice_quota: { en: "invoices a month", nl: "facturen per maand" }, more_days: { en: "more days", nl: "extra dagen" }, more_invoices: { en: "more invoices", nl: "extra facturen" },
};
/** What an act changes, field by field, in words; null when what it is called says it all. */
export function asksOf(was: Readonly<Record<string, string | number | null>>, to: Readonly<Record<string, string | number | null>>): Both | null {
  const say = (l: "en" | "nl", between: string, none: string) => Object.keys(to).filter((k) => FIELDS[k] && was[k] !== to[k]).map((k) => `${FIELDS[k]![l]}: ${k in was ? `${was[k] ?? none} ${between} ` : ""}${to[k] ?? none}`).join(", ");
  const en = say("en", "to", "no limit");
  return en ? { en, nl: say("nl", "naar", "geen grens") } : null;
}
/** What an owner reads in the notice; the portal has the same five in English and Dutch (./consoleWait.ts). */
export const ACT_WORDS: Record<ActWhat, string> = {
  pilot_limits: "Purser raises the limits of your pilot", pilot_end_off: "Purser takes the last day off your pilot",
  pilot_longer: "Purser makes your pilot longer", hold_released: "Purser releases the legal hold on your records",
  payments_go_on: "Purser put your records back from a copy and lets payments go on",
};

/** Every platform write about one company: `waits` names what it loosens; without it, why it starts at once. */
export const PLATFORM_WRITES: Readonly<Record<string, { waits: readonly ActWhat[]; why: string }>> = {
  "POST /v1/admin/tenants/{id}/pilot": { waits: ["pilot_limits", "pilot_end_off"], why: "only a limit that goes up, or a pilot's last day taken away; lowering one starts at once" },
  "POST /v1/admin/tenants/{id}/pilot/window": { waits: ["pilot_longer"], why: "unless the company itself asked to go on and that request is still open: then two sides already want it" },
  "DELETE /v1/admin/tenants/{id}/legal-hold": { waits: ["hold_released"], why: "records may be deleted again after it" },
  "POST /v1/admin/tenants/{id}/legal-hold": { waits: [], why: "tightens: nothing is deleted while it holds" },
  "POST /v1/admin/tenants/{id}/recovery": { waits: [], why: "it only asks: a second named admin decides (./recovery.ts)" },
  "POST /v1/admin/tenants/{id}/recovery/{request}/approve": { waits: [], why: "it is the second named admin's own act (./recovery.ts)" },
  "POST /v1/admin/tenants/{id}/starter-link": { waits: [], why: "only while no owner ever had a passkey: there is nobody in the company to tell, and nothing in it" },
  "POST /v1/admin/tenants/{id}/remove-access": { waits: [], why: "tightens: a test company closes, and nobody gets in through it again, Purser neither" },
  "POST /v1/admin/tenants/{id}/agreement": { waits: [], why: "records what the company itself signed on paper; every owner is told at once" },
  "POST /v1/admin/tenants/{id}/agreement/withdraw": { waits: [], why: "tightens: no new invoices of the company's own" },
  "POST /v1/admin/tenants/{id}/quota": { waits: [], why: "a number of people and keys for some days, never what any of them may do; every owner is told" },
  "POST /v1/admin/tenants/{id}/kyb": { waits: [], why: "a record of who the company is; it opens nothing by itself" },
  "POST /v1/admin/tenants/{id}/mail-route": { waits: [], why: "makes the company's own fixed address work; it takes no address from the request" },
  "POST /v1/admin/tenants/{id}/books/repair": { waits: [], why: "puts the shown books back to what the company's engine wrote; every owner is told" },
  "POST /v1/admin/tenants/{id}/gateway-record": { waits: ["payments_go_on"], why: "the bank gateway takes an older record than the one it saw, and payments go on from there" },
  "POST /v1/admin/tenants/{id}/breach-notice": { waits: [], why: "tells the company; the law gives hours for it" },
  "POST /v1/admin/tenants/{id}/pilot/next/{request}/done": { waits: [], why: "marks a request as answered" },
  "POST /v1/admin/tenants/{id}/feedback/{note}/answer": { waits: [], why: "words under a note the company itself sent; it changes nothing else there" },
};

export class ActRefused extends Error {
  constructor(readonly status: 403 | 404 | 409, readonly code: string, message: string) { super(message); }
}

/** Whose key an admin id is: the id without its parts that hold a digit ("max-2026q4" and "max-2027q1" are one holder). */
export const holderOf = (adminId: string): string => adminId.split("-").filter((p) => !/\d/.test(p)).join("-") || adminId;

export interface ActEnv extends OwnerNoticeEnv { sessionSecret: string; adminPasskeys?: "required" | "registered" }
export interface ActRow extends ChangeRow { tenant_id: string }
/** `was`: what the act changes, as it stood when it was asked for; `asks`: exactly what is asked, for whoever decides. */
interface ActBody { what: ActWhat; body: unknown; reason: string | null; was: string; asks: Both | null }

const macOf = (env: ActEnv, tenantId: string, r: { id: string; route: string; params_json: string; body: string; proposed_by: string; proposed_at: string }) =>
  hmacB64u(`purser.platform-act/v1:${env.sessionSecret}`, JSON.stringify([tenantId, r.id, r.route, r.params_json, r.body, r.proposed_by, r.proposed_at]));
export const actOf = (r: { body: string }): ActBody => JSON.parse(r.body) as ActBody;
export const startsAt = (r: { proposed_at: string }): string => new Date(Date.parse(r.proposed_at) + ACT_WAIT_MS).toISOString();

/** The acts that wait, of one company or of all, the oldest first. */
export async function waitingActs(sql: Sql, tenantId: string | null, now: Date): Promise<ActRow[]> {
  const of = tenantId === null ? "" : " AND p.tenant_id = ?";
  return sql.all<ActRow>(`SELECT p.* FROM pending_changes p JOIN tenants t ON t.id = p.tenant_id WHERE p.status = 'pending' AND substr(p.id, 1, 3) = ? AND p.expires_at > ? AND t.closed_at IS NULL${of} ORDER BY p.proposed_at, p.id LIMIT 200`,
    [PLATFORM_ACT_PREFIX, now.toISOString(), ...(tenantId === null ? [] : [tenantId])]);
}

/**
 * An act that loosens, asked for by one admin: null where it may start now (a deployment that names no admins), or the row
 * that waits. The row and the event that tells of it are written together, so nothing waits untold; the same act asked
 * twice waits once, from the first time.
 */
export async function holdAct(env: ActEnv, a: { tenantId: string; route: string; params: readonly string[]; what: ActWhat; body: unknown; reason: string | null; was: string; asks: Both | null; by: string; now: Date }): Promise<{ id: string; starts_at: string } | null> {
  if (env.adminPasskeys !== "required") return null;
  if (!PLATFORM_WRITES[a.route]?.waits.includes(a.what)) throw new Error(`platformActs: ${a.route} does not name ${a.what}`);
  const db = new TenantDb(env.sql, a.tenantId), iso = a.now.toISOString(), body = JSON.stringify({ what: a.what, body: a.body, reason: a.reason, was: a.was, asks: a.asks } satisfies ActBody);
  const same = (await waitingActs(env.sql, a.tenantId, a.now)).find((r) => r.route === a.route && JSON.stringify([actOf(r).what, actOf(r).body, actOf(r).was]) === JSON.stringify([a.what, a.body, a.was]));
  if (same) return { id: same.id, starts_at: startsAt(same) };
  const base = { id: `${PLATFORM_ACT_PREFIX}${randomToken(12).replace(/[^A-Za-z0-9]/g, "x")}`, route: a.route, params_json: JSON.stringify(a.params), body, proposed_by: `platform:${a.by}`, proposed_at: iso };
  const starts = startsAt(base), notice = { kind: "platform.act_waits", actor: base.proposed_by, detail: { what: ACT_WORDS[a.what], ...(a.asks ? { asks: a.asks.en } : {}), reason: a.reason, starts_at: starts, change: base.id } };
  const event = await noticeEvent(env.sql, a.tenantId, notice, a.now);
  await db.apply([db.insert("security_events", { ...event }), db.insert("pending_changes", { ...base, body_mac: await macOf(env, a.tenantId, base), confirm_challenge: null, proposed_by_user: null,
    expires_at: new Date(Date.parse(starts) + LATE_MS).toISOString(), status: "pending", decided_by: null, decided_at: null, result_status: null })]);
  await tellEveryOwner(env, a.tenantId, { ...notice, hook: "platform.act_waits", event: false, mail: { key: event.id } }, a.now);
  return { id: base.id, starts_at: starts };
}

/** One admin's own word that they are a second person for this act; why not otherwise. */
export async function secondAdmin(sql: Sql, r: ActRow, by: string): Promise<string | null> {
  const asked = r.proposed_by.replace(/^platform:/, "");
  if (by === asked || holderOf(by) === holderOf(asked)) return "the admin who asked for this cannot also be the second one, nor can another key of the same person";
  const pk = await adminPasskeyOf(sql, by);
  if (!pk) return "a second admin confirms with a passkey of their own";
  return Date.parse(pk.created_at) <= Date.parse(r.proposed_at) - DAY_MS ? null : "this admin's passkey is too new: it must have been registered a day before the act was asked for";
}

const gone = () => new ActRefused(404, "not_waiting", "this no longer waits: it started, or someone stopped it");

/** Takes one waiting act to run it, once: only a row this cloud wrote. */
export async function takeAct(env: ActEnv, r: ActRow, by: string, now: Date): Promise<ActBody & { params: string[] }> {
  const db = new TenantDb(env.sql, r.tenant_id), iso = now.toISOString(), whole = await macOf(env, r.tenant_id, r) === r.body_mac;
  if (await db.change(db.update("pending_changes", { id: r.id, status: "pending", expires_at: { op: ">", v: iso } }, { status: whole ? "confirmed" : "rejected", decided_by: whole ? by : "purser:tampered", decided_at: iso })) !== 1) throw gone();
  if (whole) return { ...actOf(r), params: JSON.parse(r.params_json) as string[] };
  await tellDropped(env, r, "tampered", now);
  throw new ActRefused(409, "tampered", "this act is not the one that was asked for, so nothing was changed");
}

export async function tellDropped(env: ActEnv, r: ActRow, why: string, now: Date): Promise<void> {
  await tellEveryOwner(env, r.tenant_id, { kind: "platform.act_dropped", actor: "purser", hook: "platform.act_dropped", detail: { change: r.id, why } }, now);
}
export async function tellStarted(env: ActEnv, r: ActRow, what: ActWhat, by: string, now: Date): Promise<void> {
  await tellEveryOwner(env, r.tenant_id, { kind: "platform.act_started", actor: r.proposed_by, hook: "platform.act_started", detail: { change: r.id, what: ACT_WORDS[what], started_by: by } }, now);
}

/** Any owner or CFO, or an admin, stops an act that waits: it never starts. */
export async function stopAct(env: ActEnv, a: { tenantId: string | null; id: string; by: string; now: Date }): Promise<{ stopped: string }> {
  const r = (await waitingActs(env.sql, a.tenantId, a.now)).find((x) => x.id === a.id);
  if (!r) throw gone();
  const db = new TenantDb(env.sql, r.tenant_id);
  if (await db.change(db.update("pending_changes", { id: r.id, status: "pending" }, { status: "rejected", decided_by: a.by, decided_at: a.now.toISOString() })) !== 1) throw gone();
  logEvent("info", "platform.act_stopped", { tenant: r.tenant_id, change: r.id, by: a.by }, a.now);
  await tellEveryOwner(env, r.tenant_id, { kind: "platform.act_stopped", actor: a.by, hook: "platform.act_stopped", detail: { change: r.id, what: ACT_WORDS[actOf(r).what] } }, a.now);
  return { stopped: r.id };
}

/** What the five-minute job starts now, and what it closes because its time went by unstarted. */
export async function dueActs(env: ActEnv, now: Date): Promise<ActRow[]> {
  const iso = now.toISOString();
  for (const r of await env.sql.all<ActRow>("SELECT * FROM pending_changes WHERE status = 'pending' AND substr(id, 1, 3) = ? AND expires_at <= ? LIMIT 200", [PLATFORM_ACT_PREFIX, iso])) {
    const db = new TenantDb(env.sql, r.tenant_id);
    if (await db.change(db.update("pending_changes", { id: r.id, status: "pending" }, { status: "rejected", decided_by: "purser:too_late", decided_at: iso })) === 1) await tellDropped(env, r, "too_late", now);
  }
  return (await waitingActs(env.sql, null, now)).filter((r) => startsAt(r) <= iso);
}

// ---- Looking back on an emergency ------------------------------------------------------------------------------------------

export const LOOK_BACK_MS = 3 * DAY_MS;
/** Also in cloud/migrations/0155_platform_look_backs.sql and 0001_init.sql. */
export const LOOK_BACKS_SCHEMA = "CREATE TABLE IF NOT EXISTS platform_look_backs (id TEXT PRIMARY KEY, what TEXT NOT NULL, reason TEXT NOT NULL, by_admin TEXT NOT NULL, at TEXT NOT NULL, due_at TEXT NOT NULL, done_at TEXT, done_by TEXT, note TEXT)";
const lookBacks = oncePerDb([LOOK_BACKS_SCHEMA]);
export interface LookBack { id: string; what: string; reason: string; by_admin: string; at: string; due_at: string; done_at: string | null; done_by: string | null; note: string | null; overdue: boolean }

/** An emergency act started at once: somebody looks back on it within three days. */
export async function askLookBack(sql: Sql, a: { what: string; reason: string; by: string; now: Date }): Promise<void> {
  await lookBacks(sql);
  await sql.run("INSERT INTO platform_look_backs (id, what, reason, by_admin, at, due_at) VALUES (?, ?, ?, ?, ?, ?)", [`lb_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, a.what, a.reason.slice(0, 300), a.by.slice(0, 80), a.now.toISOString(), new Date(a.now.getTime() + LOOK_BACK_MS).toISOString()]);
}
export async function listLookBacks(sql: Sql, now: Date): Promise<LookBack[]> {
  await lookBacks(sql);
  return (await sql.all<Omit<LookBack, "overdue">>("SELECT * FROM platform_look_backs ORDER BY done_at IS NOT NULL, at DESC LIMIT 200")).map((r) => ({ ...r, overdue: !r.done_at && r.due_at <= now.toISOString() }));
}
/** What was right or wrong about it, in a person's own words. Written once. */
export async function lookedBack(sql: Sql, a: { id: string; note: string; by: string; now: Date }): Promise<void> {
  await lookBacks(sql);
  if ((await sql.run("UPDATE platform_look_backs SET done_at = ?, done_by = ?, note = ? WHERE id = ? AND done_at IS NULL", [a.now.toISOString(), a.by, a.note, a.id])).changes !== 1) throw new ActRefused(404, "no_look_back", "there is no such emergency to look back on, or somebody already did");
}
/** The daily job: each one past its three days raises an alarm in the platform's security log, again every day until it is done. */
export async function alarmLookBacks(sql: Sql, now: Date): Promise<number> {
  const late = (await listLookBacks(sql, now)).filter((r) => r.overdue);
  for (const r of late) await recordFinding(sql, { tenant: "platform", what: "look_back_overdue", key: { id: r.id }, event: { kind: "integrity.alarm", actor: "purser", detail: { what: "look_back_overdue", id: r.id, act: r.what, since: r.due_at } } }, now);
  return late.length;
}
