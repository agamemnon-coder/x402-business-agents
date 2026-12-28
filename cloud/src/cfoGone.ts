// The end of a CFO's say (24 and 26 Dec 2026; docs/security/roles.md). From the moment a company has no CFO its owners
// approve (./auth.ts scopesOf), and an owner's approval key made before the CFO came never cools off: whoever erases the
// CFO could approve any amount at once. So the erasure of a CFO waits 72 hours, however many owners want it:
//
//   - the first press writes when it was asked for (cfo.leaves), in the CFO's place nothing changes, and the CFO is told
//     at every e-mail address on record, every owner too (askLeave, tellCfo);
//   - in those hours the CFO stops it with their own passkey: signed in (GET /v1/waiting), or, when an owner has shut
//     them out meanwhile, on a page that needs no sign-in (./cfoStop.ts). An owner may take it back as well;
//   - after them the five-minute job erases the person (./eraseNow.ts), and the owners approve from then on: 72 hours
//     after it was asked for, as before. No second owner makes it sooner: until 26 Dec 2026 one could.
//
// It does not wait where another CFO signs already: an active CFO who can sign in, with an approval key past its
// cooling-off that still signs. A CFO who was only just added does not count, or an owner would add one of their own and
// erase the real one behind it; nor does one whose only keys are of a kind reported unsafe. For the same reason such a CFO leaves the role by another only while another one signs (rolesLeft). A CFO who never made a passkey has
// no say to lose. A visitor's test company of the hands-on demo waits for nothing.
//
// One row ends each wait, whoever is first: its id is the request's own with "_end".
import type { AlertProviders } from "./alerts.js";
import { maskTarget } from "./alerts.js";
import type { EngineApi } from "./engine/api.js";
import { logEvent } from "./log.js";
import type { Sql } from "./store.js";
import { TenantDb, WriteConflict, type Stmt } from "./tenant.js";

export const CFO_GONE_WAIT_MS = 72 * 60 * 60_000;
export const CFO_GONE = "cfo.none_left";
export const CFO_LEAVES = "cfo.leaves";
/** How it ended: stopped (by the CFO or an owner, or by Purser when it no longer held: detail.why), or done. */
type LeaveEnd = "cfo.leaves_stopped" | "cfo.leaves_done";
/** A wait nobody carried out within a day of its end (Purser stood still) is closed: an owner asks again. */
export const LEAVE_LATE_MS = 24 * 60 * 60_000;

/** Refused: why, and the status it answers. */
export class CfoGoneRefused extends Error {
  constructor(readonly status: 403 | 404 | 409, message: string) { super(message); this.name = "CfoGoneRefused"; }
}

const COUNTS = "SELECT 1 FROM users u JOIN credentials c ON c.tenant_id = u.tenant_id AND c.user_id = u.id WHERE u.tenant_id = ? AND u.role = 'cfo'";

/**
 * The erasure's own statement, put before the person's passkeys are deleted in the same batch: writes the event only
 * when this person counts as a CFO (as ./auth.ts companyHasCfo counts one) and nobody else does. `askedAt`: when the
 * erasure was asked for, from when the 72 hours count; left out, they count from now.
 */
export function cfoGoneStmt(tenantId: string, a: { person: string; by: string; byUser: string | null; at: string; askedAt?: string }): { sql: string; params: (string | null)[] } {
  return {
    sql: `INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) SELECT ?, ?, ?, ?, ?, ?
      WHERE EXISTS (${COUNTS} AND u.id = ?) AND NOT EXISTS (${COUNTS} AND u.erased_at IS NULL AND u.id <> ?)`,
    params: [tenantId, `se_cfo_gone_${crypto.randomUUID().replace(/-/g, "")}`, a.at, CFO_GONE, a.by, JSON.stringify({ person: a.person, by_user: a.byUser, ...(a.askedAt ? { asked_at: a.askedAt } : {}) }), tenantId, a.person, tenantId, a.person],
  };
}

/** The wait that runs now for the owners' approval and a new CFO's, or null: the last CFO erased less than 72 hours after it was asked for. */
export async function ownersWait(sql: Sql, tenantId: string, now: Date): Promise<{ id: string; at: string; until: string } | null> {
  const r = await sql.first<{ id: string; at: string; detail_json: string }>("SELECT id, at, detail_json FROM security_events WHERE tenant_id = ? AND kind = ? ORDER BY at DESC, id DESC LIMIT 1", [tenantId, CFO_GONE]);
  if (!r) return null;
  let from = Date.parse(r.at);
  try { const asked = Date.parse(String((JSON.parse(r.detail_json) as { asked_at?: unknown }).asked_at)); if (asked < from) from = asked; } catch { /* as written: from the erasure */ }
  const until = from + CFO_GONE_WAIT_MS;
  // A time that does not parse never ends the wait by itself.
  if (Number.isFinite(until) && now.getTime() >= until) return null;
  return { id: r.id, at: r.at, until: Number.isFinite(until) ? new Date(until).toISOString() : r.at };
}

export interface Leave { id: string; tenant_id: string; person: string; asked_by: string; asked_by_user: string | null; asked_at: string; until: string }
interface LeaveRow { tenant_id: string; id: string; at: string; actor: string; detail_json: string }
const leaveOf = (r: LeaveRow): Leave => {
  const d = JSON.parse(r.detail_json) as { person: string; by_user?: string | null };
  return { id: r.id, tenant_id: r.tenant_id, person: d.person, asked_by: r.actor, asked_by_user: d.by_user ?? null, asked_at: r.at, until: new Date(Date.parse(r.at) + CFO_GONE_WAIT_MS).toISOString() };
};
/** A request without its "_end" row. */
const NOT_ENDED = `kind = '${CFO_LEAVES}' AND NOT EXISTS (SELECT 1 FROM security_events x WHERE x.tenant_id = e.tenant_id AND x.id = e.id || '_end')`;

/** The CFOs of this company whose erasure waits. */
export async function openLeaves(sql: Sql, tenantId: string): Promise<Leave[]> {
  return (await sql.all<LeaveRow>(`SELECT tenant_id, id, at, actor, detail_json FROM security_events e WHERE tenant_id = ? AND ${NOT_ENDED} ORDER BY at, id`, [tenantId])).map(leaveOf);
}
/** Those of every open company whose 72 hours are over. */
export async function dueLeaves(sql: Sql, now: Date): Promise<Leave[]> {
  return (await sql.all<LeaveRow>(`SELECT e.tenant_id, e.id, e.at, e.actor, e.detail_json FROM security_events e JOIN tenants t ON t.id = e.tenant_id AND t.closed_at IS NULL WHERE e.at <= ? AND e.${NOT_ENDED} ORDER BY e.at, e.id LIMIT 100`, [new Date(now.getTime() - CFO_GONE_WAIT_MS).toISOString()])).map(leaveOf);
}
/** The row that ends a request. Written twice it breaks its key, so of a stop and the erasure at one moment one happens. */
export function endLeaveStmt(db: TenantDb, id: string, how: LeaveEnd, a: { by: string; at: string; detail?: Record<string, string | null> }): Stmt {
  return db.insert("security_events", { id: `${id}_end`, at: a.at, kind: how, actor: a.by, detail_json: JSON.stringify({ change: id, ...(a.detail ?? {}) }) });
}
/** Ends it; false when it had ended already. */
export async function endLeave(db: TenantDb, id: string, how: LeaveEnd, a: { by: string; at: string; detail?: Record<string, string | null> }): Promise<boolean> {
  try { await db.apply([endLeaveStmt(db, id, how, a)]); return true; } catch (e) { if (e instanceof WriteConflict) return false; throw e; }
}

/**
 * The other CFOs who sign now: active, able to sign in (a passkey a restore ended signs nothing: ./accessKept.ts), with an
 * approval key past its cooling-off whose kind nobody reports unsafe. An engine that does not answer: none.
 */
export async function otherCfosSign(sql: Sql, engine: ((tenantId: string) => EngineApi) | undefined, tenantId: string, person: string): Promise<string[]> {
  const others = (await sql.all<{ id: string }>(`SELECT DISTINCT u.id AS id FROM users u JOIN credentials c ON c.tenant_id = u.tenant_id AND c.user_id = u.id LEFT JOIN people_access a ON a.tenant_id = u.tenant_id AND a.user_id = u.id
    WHERE u.tenant_id = ? AND u.role = 'cfo' AND u.erased_at IS NULL AND a.deactivated_at IS NULL AND c.x <> '' AND u.id <> ?`, [tenantId, person])).map((r) => r.id);
  // A cloud that runs no engine pays nothing: there the other CFO is enough.
  if (!others.length || !engine) return others;
  try {
    const sign = new Set(((await engine(tenantId).status()).passkeys ?? []).filter((k) => !k.cooling_until && !k.model_stopped).map((k) => k.person));
    return others.filter((id) => sign.has(id));
  } catch { return []; }
}

/**
 * What taking this person's CFO role away does, by an erasure or another role: `ends`, it ends the CFO's say in the
 * company. Else `signers`: the other CFOs it was judged on, one of whom must still be there when it is written
 * (./tenant.ts oneOfCfosGuard), so two who sign are not both sent away at one moment; null for one who has no say to lose.
 */
export async function cfoSay(sql: Sql, engine: ((tenantId: string) => EngineApi) | undefined, tenantId: string, person: string): Promise<{ ends: boolean; signers: string[] | null }> {
  // A passkey an owner took away counts still (./cfoStop.ts), or taking it first would make the CFO one without a say.
  if (!(await sql.first(`SELECT 1 AS x FROM users u WHERE u.tenant_id = ? AND u.id = ? AND u.role = 'cfo' AND u.erased_at IS NULL AND (EXISTS (SELECT 1 FROM credentials c WHERE c.tenant_id = u.tenant_id AND c.user_id = u.id)
    OR EXISTS (SELECT 1 FROM cfo_old_passkeys k WHERE k.tenant_id = u.tenant_id AND k.user_id = u.id))`, [tenantId, person]))) return { ends: false, signers: null };
  const signers = await otherCfosSign(sql, engine, tenantId, person);
  return { ends: !signers.length, signers };
}

/**
 * Until when the notice to these CFOs might not reach them, or null: an owner replaced or took away the e-mail address of
 * one of them less than 72 hours ago, or a linked account's with it. Whoever takes a CFO's place could else turn the
 * notice away first. An address where there was none turns nothing away.
 */
export async function cfoAddressMoved(sql: Sql, tenantId: string, people: readonly string[], now: Date): Promise<string | null> {
  if (!people.length) return null;
  const rows = await sql.all<{ at: string; detail_json: string }>("SELECT at, detail_json FROM security_events WHERE tenant_id = ? AND at > ? AND kind IN ('person.contact_corrected', 'identity.unlinked') ORDER BY at DESC", [tenantId, new Date(now.getTime() - CFO_GONE_WAIT_MS).toISOString()]);
  const moved = rows.find((e) => { const d = JSON.parse(e.detail_json) as { person?: unknown; fields?: unknown; had_email?: unknown }; return people.includes(String(d.person)) && (d.fields === undefined || d.had_email === "yes"); });
  return moved ? new Date(Date.parse(moved.at) + CFO_GONE_WAIT_MS).toISOString() : null;
}
export const addressMovedWords = (until: string) => `the CFO's e-mail address changed less than 72 hours ago, so the notice might not reach them: ask again from ${until.slice(0, 16).replace("T", " ")} UTC`;

/** An owner asks for the CFO's erasure: it waits. Refused (409) while one waits already. */
export async function askLeave(sql: Sql, a: { tenantId: string; person: string; by: string; byUser: string | null; caller: { kind: "key" | "session"; principal: string }; now: Date }): Promise<Leave> {
  const db = new TenantDb(sql, a.tenantId), at = a.now.toISOString();
  const waits = (await openLeaves(sql, a.tenantId)).find((l) => l.person === a.person);
  if (waits) throw new CfoGoneRefused(409, `the removal of this CFO waits already: it happens at ${waits.until}, unless the CFO stops it`);
  const id = `cl_${crypto.randomUUID().replace(/-/g, "")}`;
  // Written only while none waits: of two presses at once, one counts.
  await db.apply([db.callerGuard(a.caller, at), { sql: `INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) SELECT ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM security_events e WHERE e.tenant_id = ? AND e.${NOT_ENDED} AND json_extract(e.detail_json, '$.person') = ?)`,
    params: [a.tenantId, id, at, CFO_LEAVES, a.by, JSON.stringify({ person: a.person, by_user: a.byUser }), a.tenantId, a.person] }]);
  const mine = (await openLeaves(sql, a.tenantId)).find((l) => l.id === id);
  if (!mine) throw new CfoGoneRefused(409, "the removal of this CFO waits already");
  return mine;
}

/** Every e-mail address on record of a person: their own, and those of the accounts they sign in with. */
async function addressesOf(sql: Sql, tenantId: string, person: string): Promise<string[]> {
  const rows = await sql.all<{ e: string | null }>("SELECT email AS e FROM users WHERE tenant_id = ? AND id = ? UNION ALL SELECT email AS e FROM identity_links WHERE tenant_id = ? AND user_id = ?", [tenantId, person, tenantId, person]);
  return [...new Map(rows.filter((r) => r.e).map((r) => [r.e!.trim().toLowerCase(), r.e!.trim()])).values()];
}

/** `some`: at one address or more, not at every one; `failed`: at none. */
type CfoTold = "sent" | "some" | "failed" | "no_address" | "no_provider";
/**
 * Tells a CFO at every address on record, also one an owner has deactivated: what takes their say away. No link and no
 * code; a failure is logged and never fails the request, and the answer says it, so the owner can tell them another way.
 */
export async function tellCfo(sql: Sql, alerts: AlertProviders | undefined, a: { tenantId: string; person: string; subject: string; text: string; key: string; now: Date }): Promise<CfoTold> {
  const to = await addressesOf(sql, a.tenantId, a.person);
  if (!to.length) return "no_address";
  if (!alerts?.email) return "no_provider";
  let went = 0;
  for (const [i, email] of to.entries()) {
    let ok: boolean;
    try { ok = (await alerts.email.send({ to: email, subject: a.subject, text: a.text, idempotencyKey: `${a.key}:${i}`, tenant: a.tenantId, waits: true })).ok; } catch { ok = false; }
    if (ok) went++;
    logEvent(ok ? "info" : "warn", "cfo_told", { tenant: a.tenantId, person: a.person, to: maskTarget("email", email), status: ok ? "sent" : "failed" }, a.now);
  }
  return went === to.length ? "sent" : went ? "some" : "failed";
}

export const HOW_TO_STOP = "Stop it with your own passkey: open Purser Cloud as you always do. In the address bar, remove everything after the name of the site and type /cfo-stop there. That page works also when you can no longer sign in.";
const minute = (iso: string) => `${iso.slice(0, 16).replace("T", " ")} UTC`;
export const leaveMail = (l: Leave) => ({
  subject: "[Purser] An owner asked to remove you as CFO",
  text: `An owner of your company asked to remove you as CFO from Purser Cloud, at ${minute(l.asked_at)}. It happens at ${minute(l.until)}. From then on others approve payments without you.\n\nIs this not right? ${HOW_TO_STOP}\nIs it right? Then you do nothing.\n\nThis notice approves nothing and carries no link.`,
});
export const newKeyMail = (until: string | null) => ({
  subject: "[Purser] Someone else gets an approval key",
  text: `Someone in your company got an approval key on Purser Cloud. With it they can approve payments ${until ? `from ${minute(until)}` : "now"}.\n\nYou get this because you are, or were until lately, its CFO. Is this not right? ${HOW_TO_STOP}\n\nThis notice approves nothing and carries no link.`,
});
/** The last mail to an erased CFO, sent after the erasure to the addresses read before it. */
const goneMail = (at: string) => ({
  subject: "[Purser] You were removed as CFO",
  text: `You were removed as CFO from your company on Purser Cloud, at ${minute(at)}. Your passkeys, approval keys and personal data there are gone, and what you signed that had not run goes back for a new signature.\n\nIf you did not expect this, call another owner of the company at once: without a CFO the owners approve payments.\nThis notice approves nothing and carries no link. It is the last e-mail to this address about it.`,
});
/** The addresses, read before an erasure takes them, and then told. */
export async function tellErasedCfo(to: readonly string[], alerts: AlertProviders | undefined, a: { tenantId: string; person: string; now: Date }): Promise<void> {
  if (!alerts?.email) return;
  for (const [i, email] of to.entries()) {
    let ok: boolean;
    try { ok = (await alerts.email.send({ to: email, ...goneMail(a.now.toISOString()), idempotencyKey: `cfo_erased:${a.tenantId}:${a.person}:${i}`, tenant: a.tenantId })).ok; } catch { ok = false; }
    logEvent(ok ? "info" : "warn", "security_notice_email", { kind: CFO_GONE, person: a.person, to: maskTarget("email", email), status: ok ? "sent" : "failed" }, a.now);
  }
}
export { addressesOf as cfoAddresses };
