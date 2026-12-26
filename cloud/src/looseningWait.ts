// What one person loosens waits a day, or for a second person (24 Dec 2026; docs/security/roles.md). Where the company
// has another owner or CFO with a passkey, these changes do not start when one owner asks for them:
//   "Ask again before sensitive changes" off; the list of networks API keys may call from cleared or widened; the list
//   of passkey models cleared or widened; the runner's post-quantum proof no longer asked for; the evidence bucket removed;
//   a session that may sit idle longer; e-mail that brought no invoice deleted sooner (25 Dec 2026, ./securityChoices.ts).
// They wait 24 hours, or until another owner or CFO confirms them with their own passkey, over exactly this change
// (src/lib/challengeDomain.ts secondPersonChallengeOf). The old setting holds meanwhile, every owner and CFO is told, and
// any of them can stop it. Only who already decided here a day before the change was asked for, with that same passkey,
// confirms it (./deciders.ts noSecond): an account or a passkey added since could be the asker's own. One name is one
// person: the asker's name as it was when they asked is kept in the row, and a new name for either of them, in the day
// before or since, makes nobody a second person sooner. Who asked is held to the same day (asker_new): a new account, or a
// colleague's old one with a new passkey in it, may be the confirmer's own, so what it asks starts sooner for nobody. For them the change simply waits its day. Tightening is never held up. The CFO's payment rules do the same inside the signed terms
// (src/policy/loosenWait.ts); GET /v1/waiting lists both, and with them the removal of a CFO, which waits 72 hours and
// which nobody starts sooner (./cfoGone.ts).
//
// Who else there is counts the last 24 hours: an owner who first deactivates, demotes or erases the colleague, or takes
// their passkey away, still waits. One person alone changes a setting at once, as before: there is nobody to ask.
//
// A waiting setting is a row of pending_changes (./pendingChanges.ts), its id under "lw_", with an HMAC under the Worker's
// key over all it holds: a row written into D1 without that key starts nothing. The five-minute job starts what is due,
// only while the setting is still what it was and its maker is still an owner. Every query names the company.

import { z } from "zod";
import { verifyAssertion, type AssertionB64 } from "../../worker/src/webauthn.js";
import { SECOND_PERSON_TAG, secondPersonChallengeOf } from "../../src/lib/challengeDomain.js";
import { LOOSEN_LATE_MS, LOOSEN_WAIT_MS } from "../../src/lib/loosenWaitTime.js";
import type { Caller } from "./auth.js";
import { endLeave, openLeaves } from "./cfoGone.js";
import { randomToken } from "./crypto.js";
import { decidedBefore, DECIDES, noSecond, otherDeciders, type NoSecond } from "./deciders.js";
import type { EngineApi } from "./engine/api.js";
import { removeSink, sinkPlace } from "./evidenceSink.js";
import { keyAllowlist, setKeyAllowlist } from "./keyNetwork.js";
import { logEvent } from "./log.js";
import { noticeEvent, tellEveryOwner, type OwnerNoticeEnv } from "./ownerNotice.js";
import { passkeyAaguids, setPasskeyAaguids } from "./passkeyAaguid.js";
import { actOf, startsAt, stopAct, waitingActs } from "./platformActs.js";
import { changeMac, WAIT_PREFIX, type ChangeRow } from "./pendingChanges.js";
import { IDLE_CHOICES, mailDaysOf, securityChoices, setSecurityChoice } from "./securityChoices.js";
import { setStepUp, stepUpOn } from "./stepUp.js";
import type { Sql } from "./store.js";
import { setSyncPqRequired, syncPqRequired } from "./syncChannel.js";
import { TenantDb } from "./tenant.js";

export const WAIT_SETTINGS = ["step_up", "ip_allowlist", "passkey_aaguids", "sync_pq", "evidence_sink", "session_idle", "mail_days"] as const;
export type WaitSetting = (typeof WAIT_SETTINGS)[number];
/** A switch, a list, where the evidence goes ("" for nowhere), or a number of minutes or days written out ("" for a session: as the role says). */
export type WaitValue = boolean | string[] | string;

export class WaitRefused extends Error {
  constructor(readonly status: 401 | 403 | 404 | 409, readonly code: string, message: string) { super(message); }
}

/** What an owner can stop or confirm, or a rule of the engine that waits the same way. */
export interface Waiting {
  id: string; kind: "setting" | "rule" | "removal" | "platform"; what: string; changes: { key: string; label?: string; from: WaitValue; to: WaitValue }[];
  /** Of an act of the platform: what exactly it changes. */
  asks?: { en: string; nl: string };
  asked_by: string | null; asked_by_name: string | null; asked_at: string; starts_at: string;
  /** What a second person's passkey signs, one line each; the page derives the challenge from it. */
  statement: string;
  mine: boolean; can_confirm: boolean;
  /** Why you can stop it but not start it (./deciders.ts noSecond), or null. */
  why_not: NoSecond | null;
}

const eventId = () => `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`;
const same = (a: WaitValue, b: WaitValue): boolean => JSON.stringify(Array.isArray(a) ? [...a].sort() : a) === JSON.stringify(Array.isArray(b) ? [...b].sort() : b);

/** Whether going from one value to the other asks for less. A list that is empty asks for nothing; an entry it did not have lets more in. */
export function loosensSetting(from: WaitValue, to: WaitValue, setting?: WaitSetting): boolean {
  // More minutes before a session ends by itself, or fewer days before an e-mail is deleted.
  if (setting === "session_idle") return (Number(to) || Infinity) > (Number(from) || Infinity);
  if (setting === "mail_days") return Number(to) < Number(from);
  if (Array.isArray(from) && Array.isArray(to)) return from.length > 0 && (to.length === 0 || to.some((x) => !from.includes(x)));
  return from !== false && from !== "" && !same(from, to);
}

export async function settingNow(sql: Sql, tenantId: string, s: WaitSetting): Promise<WaitValue> {
  if (s === "step_up") return stepUpOn(sql, tenantId);
  if (s === "sync_pq") return syncPqRequired(sql, tenantId);
  if (s === "ip_allowlist") return (await keyAllowlist(sql, tenantId)).cidrs;
  if (s === "passkey_aaguids") return (await passkeyAaguids(sql, tenantId)).aaguids;
  if (s === "session_idle") { const m = (await securityChoices(sql, tenantId)).idle_minutes; return m ? String(m) : ""; }
  if (s === "mail_days") return String((await securityChoices(sql, tenantId)).mail_days);
  const r = await new TenantDb(sql, tenantId).one<{ endpoint: string; bucket: string; prefix: string }>("evidence_sinks", { id: "main" });
  return r ? sinkPlace(r) : "";
}

/** Writes it, as the setting's own route does; the security event it is told under. */
async function writeSetting(sql: Sql, tenantId: string, s: WaitSetting, to: WaitValue, by: string, now: Date): Promise<string> {
  if (s === "step_up") { await setStepUp(sql, tenantId, to === true, by, now); return "security.step_up_off"; }
  if (s === "sync_pq") { await setSyncPqRequired(sql, tenantId, to === true, by, now, eventId()); return "security.sync_pq_optional"; }
  if (s === "ip_allowlist") { await setKeyAllowlist(sql, tenantId, to as string[], by, now); return (to as string[]).length ? "security.ip_allowlist_set" : "security.ip_allowlist_cleared"; }
  if (s === "passkey_aaguids") { await setPasskeyAaguids(sql, tenantId, to as string[], by, now); return (to as string[]).length ? "security.passkey_aaguids_set" : "security.passkey_aaguids_cleared"; }
  if (s === "session_idle") { await setSecurityChoice(sql, tenantId, { idle_minutes: IDLE_CHOICES.find((x) => String(x) === to) ?? 0 }, by, now); return "security.session_longer"; }
  if (s === "mail_days") { await setSecurityChoice(sql, tenantId, { mail_days: mailDaysOf(Number(to)) }, by, now); return "security.mail_days_fewer"; }
  await removeSink(sql, tenantId);
  return "evidence_sink.removed";
}

const open = async (db: TenantDb): Promise<ChangeRow[]> =>
  (await db.select<ChangeRow>("pending_changes", { status: "pending" }, { order: ["proposed_at", "id"] })).filter((r) => r.id.startsWith(WAIT_PREFIX));
const settingOf = (r: { route: string }) => r.route.slice("wait:".length) as WaitSetting;
const startOf = (r: { params_json: string }): string => String((JSON.parse(r.params_json) as unknown[])[0]);
const valuesOf = (r: { body: string }) => JSON.parse(r.body) as { from: WaitValue; to: WaitValue; /** What who asked was called then. */ asked_by_name?: string };
const statementOf = (tenantId: string, id: string, hash: string) => [SECOND_PERSON_TAG, tenantId, id, hash].join("\n");

export interface WaitEnv extends OwnerNoticeEnv { sessionSecret: string; engine?: ((tenantId: string) => EngineApi) | undefined }

/**
 * A setting an owner writes: null when it is written now (it tightens, or nobody else decides), with what waited for it
 * closed; otherwise the row that waits, told to every owner and CFO: the row and the security event that tells of it are
 * written together or not at all, so nothing ever waits untold. The same change asked twice waits once, from the first time.
 */
export async function waitOrNow(env: WaitEnv, a: { tenantId: string; setting: WaitSetting; to: WaitValue; by: string; now: Date }): Promise<{ id: string; starts_at: string } | null> {
  const db = new TenantDb(env.sql, a.tenantId), iso = a.now.toISOString();
  const from = await settingNow(env.sql, a.tenantId, a.setting);
  const mine = (await open(db)).filter((r) => settingOf(r) === a.setting);
  const waits = loosensSetting(from, a.to, a.setting) && (await otherDeciders(env.sql, a.tenantId, a.by, a.now)).length > 0;
  const already = waits ? mine.find((r) => r.expires_at > iso && same(valuesOf(r).to, a.to) && same(valuesOf(r).from, from)) : undefined;
  if (already) return { id: already.id, starts_at: startOf(already) };
  const closed = mine.map((r) => db.update("pending_changes", { id: r.id, status: "pending" }, { status: "rejected", decided_by: a.by, decided_at: iso }));
  if (!waits) { await db.apply(closed); return null; }
  const starts = new Date(a.now.getTime() + LOOSEN_WAIT_MS).toISOString();
  const asker = await db.one<{ display_name: string }>("users", { id: a.by });
  const row = { id: `${WAIT_PREFIX}${randomToken(12).replace(/[^A-Za-z0-9]/g, "x")}`, route: `wait:${a.setting}`, params_json: JSON.stringify([starts]), body: JSON.stringify({ from, to: a.to, asked_by_name: asker?.display_name ?? "" }), proposed_by: a.by };
  const notice = { kind: "security.loosening_waits", actor: a.by, detail: { setting: a.setting, starts_at: starts, change: row.id, asked_by: a.by } };
  const event = await noticeEvent(env.sql, a.tenantId, notice, a.now);
  await db.apply([...closed, db.insert("security_events", { ...event }), db.insert("pending_changes", { ...row, body_mac: await changeMac(env.sessionSecret, row, a.tenantId), confirm_challenge: null, proposed_by_user: a.by, proposed_at: iso,
    expires_at: new Date(Date.parse(starts) + LOOSEN_LATE_MS).toISOString(), status: "pending", decided_by: null, decided_at: null, result_status: null })]);
  await tellEveryOwner(env, a.tenantId, { ...notice, hook: "security.loosening_waits", event: false, mail: { key: event.id } }, a.now);
  return { id: row.id, starts_at: starts };
}

/** A signed-in owner or CFO, with their own passkey: never a key, an agent or a Google, Microsoft, GitHub or Apple sign-in. */
export function requireDecider(c: Caller): void {
  if (c.kind !== "session" || !c.user || c.via || !DECIDES.includes(c.role ?? "")) throw new WaitRefused(403, "owner_or_cfo_only", "only an owner or the CFO, signed in with their passkey, sees, confirms or stops what waits");
}

/** When a waiting change was asked for: a day before it starts, a moment that is in the row's MAC and in the rule's signed terms. */
const askedAt = (x: { starts_at: string }): Date => new Date(Date.parse(x.starts_at) - LOOSEN_WAIT_MS);

/** Everything that waits in the company, the soonest first, and who else could look at it. */
export async function waitingList(env: WaitEnv, c: Caller, now: Date): Promise<{ items: Waiting[]; others: { id: string; name: string }[] }> {
  requireDecider(c);
  const db = new TenantDb(env.sql, c.tenantId), iso = now.toISOString();
  const names = new Map((await db.select<{ id: string; display_name: string }>("users", {})).map((u) => [u.id, u.display_name]));
  const items: Waiting[] = [];
  const add = async (x: Omit<Waiting, "mine" | "can_confirm" | "why_not">, then: (string | undefined)[], signed?: { at: string; new_key: boolean }) => {
    const why_not = await noSecond(env.sql, c.tenantId, { person: c.user!, passkey: "any", asker: x.asked_by, then, asked: askedAt(x), ...(signed ? { acted: new Date(signed.at) } : {}) }) ?? (signed?.new_key ? "asker_new" : null);
    items.push({ ...x, mine: x.asked_by === c.user, can_confirm: why_not === null, why_not });
  };
  for (const r of await open(db)) {
    if (r.expires_at <= iso) continue;
    const { from, to, asked_by_name } = valuesOf(r);
    await add({ id: r.id, kind: "setting", what: settingOf(r), changes: [{ key: settingOf(r), from, to }], asked_by: r.proposed_by, asked_by_name: names.get(r.proposed_by) ?? null,
      asked_at: r.proposed_at, starts_at: startOf(r), statement: statementOf(c.tenantId, r.id, r.body_mac) }, [asked_by_name]);
  }
  for (const w of env.engine ? await env.engine(c.tenantId).policyWaits() : []) {
    await add({ id: w.proposal_id, kind: "rule", what: "rule", changes: w.changes, asked_by: w.signed_by_id, asked_by_name: (w.signed_by_id && names.get(w.signed_by_id)) || w.signed_by,
      asked_at: w.signed_at, starts_at: w.not_before, statement: statementOf(c.tenantId, w.proposal_id, w.terms_sha256) }, [w.signed_by], { at: w.signed_at, new_key: w.signer_new });
  }
  for (const l of await openLeaves(env.sql, c.tenantId)) {
    items.push({ id: l.id, kind: "removal", what: "cfo", changes: [{ key: "cfo", label: l.person === c.user ? "you" : "other", from: names.get(l.person) ?? l.person, to: "" }], asked_by: l.asked_by_user ?? l.asked_by, asked_by_name: (l.asked_by_user && names.get(l.asked_by_user)) || null,
      asked_at: l.asked_at, starts_at: l.until, statement: "", mine: l.asked_by_user === c.user, can_confirm: false, why_not: null });
  }
  // What Purser's own admin asked for on this company (./platformActs.ts): stopped here, started only by a second admin or its day.
  for (const r of await waitingActs(env.sql, c.tenantId, now)) {
    const { what, asks } = actOf(r);
    items.push({ id: r.id, kind: "platform", what, ...(asks ? { asks } : {}), changes: [{ key: what, from: "", to: "" }], asked_by: r.proposed_by, asked_by_name: "Purser", asked_at: r.proposed_at, starts_at: startsAt(r), statement: "", mine: false, can_confirm: false, why_not: null });
  }
  const others = await otherDeciders(env.sql, c.tenantId, c.user, now);
  return { items: items.sort((x, y) => x.starts_at.localeCompare(y.starts_at)), others: others.map((id) => ({ id, name: names.get(id) ?? id })) };
}

export const ConfirmWaitBody = z.object({ credential_id: z.string().min(1).max(256), assertion: z.object({ authenticatorData: z.string().max(4096), clientDataJSON: z.string().max(4096), signature: z.string().max(4096) }).strict() }).strict();

const gone = () => new WaitRefused(404, "not_found", "nothing of your company waits under this number");
const NOT_SECOND: Record<NoSecond, string> = {
  own_change: "you asked for this yourself, or under another account with your name: another owner or CFO confirms it, or it starts when its waiting time is over",
  too_new: "whoever starts a change sooner decided here, with this same passkey and under this same name, for a day before it was asked for; you did not yet. You can stop it, or it starts when its waiting time is over",
  asker_renamed: "whoever asked for this got another name here less than a day before, or since. So it cannot be started sooner. You can stop it, or it starts when its waiting time is over",
  asker_new: "whoever asked for this, or the passkey they asked or signed with, was here for less than a day. So it cannot be started sooner. You can stop it, or it starts when its waiting time is over",
};
const refuse = (why: NoSecond) => new WaitRefused(409, why, NOT_SECOND[why]);

/** A second person's own passkey over exactly this change: it starts now. */
export async function confirmWaiting(env: WaitEnv, c: Caller, id: string, b: { credential_id: string; assertion: AssertionB64 }, o: { rpId: string; origin: string; now: Date }): Promise<{ started: string }> {
  const item = (await waitingList(env, c, o.now)).items.find((x) => x.id === id);
  if (!item) throw gone();
  if (item.kind === "removal") throw new WaitRefused(409, "waits_72_hours", "the removal of a CFO waits its 72 hours, whoever confirms it: the CFO can stop it until then");
  const db = new TenantDb(env.sql, c.tenantId), me = c.user!;
  const my = (await db.one<{ display_name: string }>("users", { id: me }))!.display_name;
  if (item.why_not === "own_change") throw refuse("own_change");
  const cred = await db.one<{ user_id: string; x: string; y: string; counter: number }>("credentials", { credential_id: b.credential_id });
  if (!cred || cred.user_id !== me) throw new WaitRefused(403, "not_your_passkey", "confirm it with your own passkey");
  // The list said it for any passkey of theirs; what counts is the one that signs.
  if (!(await decidedBefore(env.sql, c.tenantId, me, { id: b.credential_id }, askedAt(item)))) throw refuse("too_new");
  if (item.why_not) throw refuse(item.why_not);
  const v = await verifyAssertion(b.assertion, { x: cred.x, y: cred.y }, { challenge: await secondPersonChallengeOf(item.statement), origin: o.origin, rpId: o.rpId, lastCounter: cred.counter });
  if (!v.ok) throw new WaitRefused(401, "signature", `the passkey's signature is not over this change (${v.why})`);
  if (!(await db.takeCounter(b.credential_id, v.counter))) throw new WaitRefused(401, "signature", "the passkey's signature is not over this change (counter)");
  const evidence = { statement: item.statement, credential_id: b.credential_id, assertion: JSON.stringify(b.assertion) };
  if (item.kind === "rule") {
    const engine = env.engine!(c.tenantId);
    const out = await engine.policyWaitConfirm({ proposal_id: id, terms_sha256: item.statement.split("\n")[3]!, by: my, by_id: me, credential_id: b.credential_id, assertion: b.assertion });
    if (!out.ok) throw new WaitRefused(409, "not_waiting", out.reason);
    await engine.retry(id);
    const left = await engine.proposal(id);
    if (left?.status !== "EXECUTED") throw new WaitRefused(409, "not_started", "your confirmation is kept, but the rule did not change: something it rests on moved meanwhile. Ask for the change again");
    await tellEveryOwner(env, c.tenantId, { kind: "security.loosening_confirmed", actor: me, hook: "security.loosening_confirmed", detail: { change: id, asked_by: item.asked_by, ...evidence } }, o.now);
    return { started: id };
  }
  await start(env, c.tenantId, (await db.one<ChangeRow>("pending_changes", { id }))!, { by: me, evidence }, o.now);
  return { started: id };
}

/** Any owner or CFO stops what waits, the one who asked too: it never starts. No passkey check: the stricter setting stays. */
export async function stopWaiting(env: WaitEnv, c: Caller, id: string, now: Date): Promise<{ stopped: string }> {
  const item = (await waitingList(env, c, now)).items.find((x) => x.id === id);
  if (!item) throw gone();
  const db = new TenantDb(env.sql, c.tenantId);
  if (item.kind === "platform") return stopAct(env, { tenantId: c.tenantId, id, by: c.user!, now });
  if (item.kind === "removal") {
    const person = (await openLeaves(env.sql, c.tenantId)).find((l) => l.id === id)?.person ?? null;
    if (!(await endLeave(db, id, "cfo.leaves_stopped", { by: c.user!, at: now.toISOString(), detail: { person } }))) throw new WaitRefused(409, "not_waiting", "this no longer waits: it was carried out, or someone stopped it");
    await tellEveryOwner(env, c.tenantId, { kind: "cfo.leaves_stopped", actor: c.user!, hook: "security.cfo_leaves_stopped", detail: { change: id, person }, event: false }, now);
    return { stopped: id };
  }
  if (item.kind === "rule") {
    const out = await env.engine!(c.tenantId).policyWaitStop({ proposal_id: id, by: (await db.one<{ display_name: string }>("users", { id: c.user! }))?.display_name ?? c.user!, by_id: c.user! });
    if (!out.ok) throw new WaitRefused(409, "not_waiting", out.reason);
  } else if (await db.change(db.update("pending_changes", { id, status: "pending" }, { status: "rejected", decided_by: c.user!, decided_at: now.toISOString() })) !== 1) {
    throw new WaitRefused(409, "not_waiting", "this no longer waits: it started, or someone stopped it");
  }
  await tellEveryOwner(env, c.tenantId, { kind: "security.loosening_stopped", actor: c.user!, hook: "security.loosening_stopped", detail: { change: id, setting: item.what, asked_by: item.asked_by } }, now);
  return { stopped: id };
}

/** Starts a waiting setting once: only if its row is the one that was written, the setting is still what it was and its maker still an owner. */
async function start(env: WaitEnv, tenantId: string, r: ChangeRow, second: { by: string; evidence: Record<string, string> } | null, now: Date): Promise<void> {
  const db = new TenantDb(env.sql, tenantId), iso = now.toISOString();
  const end = (status: "confirmed" | "rejected", by: string) => db.change(db.update("pending_changes", { id: r.id, status: "pending", expires_at: { op: ">", v: iso } }, { status, decided_by: by, decided_at: iso }));
  const broken = await changeMac(env.sessionSecret, r, tenantId) !== r.body_mac;
  const { from, to } = broken ? { from: "", to: "" } : valuesOf(r);
  const maker = await env.sql.first<{ id: string }>("SELECT u.id AS id FROM users u LEFT JOIN people_access a ON a.tenant_id = u.tenant_id AND a.user_id = u.id WHERE u.tenant_id = ? AND u.id = ? AND u.role = 'owner' AND u.erased_at IS NULL AND a.deactivated_at IS NULL", [tenantId, r.proposed_by]);
  const why = !maker ? "asker_no_owner" : broken ? "tampered" : !same(await settingNow(env.sql, tenantId, settingOf(r)), from) ? "setting_moved" : null;
  if (why) {
    if (await end("rejected", `purser:${why}`)) await tellEveryOwner(env, tenantId, { kind: "security.loosening_dropped", actor: "purser", hook: "security.loosening_dropped", detail: { change: r.id, why } }, now);
    throw new WaitRefused(409, why, "this change no longer holds, so nothing was changed: ask for it again");
  }
  if (await end("confirmed", second?.by ?? "purser:wait_over") !== 1) throw new WaitRefused(409, "not_waiting", "this no longer waits: it started, or someone stopped it");
  const kind = await writeSetting(env.sql, tenantId, settingOf(r), to, r.proposed_by, now);
  await tellEveryOwner(env, tenantId, { kind, actor: r.proposed_by, hook: `security.${kind.replace(/\./g, "_")}`, detail: { change: r.id, asked_at: r.proposed_at, confirmed_by: second?.by ?? null, ...(second?.evidence ?? {}) }, deciders: true }, now);
}

/**
 * Every company's waiting settings whose day is over (the five-minute job): started one by one; one that fails keeps no
 * other from its turn. One not started within a day of its time (Purser stood still) is closed, and the same people told.
 */
export async function startDue(env: WaitEnv, now: Date): Promise<{ started: number; dropped: number }> {
  const out = { started: 0, dropped: 0 }, iso = now.toISOString();
  const rows = await env.sql.all<ChangeRow & { tenant_id: string }>("SELECT p.* FROM pending_changes p JOIN tenants t ON t.id = p.tenant_id WHERE p.status = 'pending' AND p.route LIKE 'wait:%' AND t.closed_at IS NULL ORDER BY p.proposed_at LIMIT 200");
  for (const r of rows) {
    if (!r.id.startsWith(WAIT_PREFIX) || !(r.expires_at <= iso || Date.parse(startOf(r)) <= now.getTime())) continue;
    try {
      if (r.expires_at <= iso) {
        const db = new TenantDb(env.sql, r.tenant_id);
        if (await db.change(db.update("pending_changes", { id: r.id, status: "pending" }, { status: "rejected", decided_by: "purser:too_late", decided_at: iso })) !== 1) continue;
        out.dropped++;
        await tellEveryOwner(env, r.tenant_id, { kind: "security.loosening_dropped", actor: "purser", hook: "security.loosening_dropped", detail: { change: r.id, setting: settingOf(r), asked_by: r.proposed_by, why: "too_late" } }, now);
        continue;
      }
      await start(env, r.tenant_id, r, null, now); out.started++; } catch (e) {
      out.dropped++;
      if (!(e instanceof WaitRefused)) logEvent("error", "loosening_start_failed", { tenant: r.tenant_id, change: r.id, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }, now);
    }
  }
  return out;
}
