// The breach desk (24 Dec 2026): what the owner does in the first hours of a possible data leak, for the platform admin
// with a fresh passkey only, and what a touched company reads about its own data.
//
//   GET  /v1/admin/breach             the cases, the early signs, the companies to pick from
//   POST /v1/admin/breach             four answers: freezes what it can, seals the evidence, starts the record
//   GET  /v1/admin/breach/{id}        one case: its clocks, its lines and the ONE next step
//   POST /v1/admin/breach/{id}        adds one thing: a fact, a decision with its reason, who was told, ...
//   GET  /v1/admin/breach/{id}/papers the drafts, for one company or for Purser's own data
//   GET  /v1/incident                 a company's own notices, for its owner, CFO or accountant, signed in
//   GET  /v1/incident/{id}/register.csv  the file for its own register
//
// It only stops things: it signs people out, revokes keys and sets the platform freeze (../platformFreeze.ts); it pays,
// approves and releases nothing. It sends nothing: a paper is a draft a person reads and sends, and a company sees a
// notice only after the owner chose to show it; it then stands in that company's own record too, with its 72 hours
// (../incidents.ts). A company is told nothing about another: a note that is shared is refused when it names one.
import { z } from "zod";
import { descendantKeys, type Caller } from "../auth.js";
import { sha256Hex } from "../crypto.js";
import type { EngineApi } from "../engine/api.js";
import { isDemoTenant } from "../guest/guest.js";
import { IncidentRefused, recordShown, toldInRecords } from "../incidents.js";
import { freezeState, setFreeze } from "../platformFreeze.js";
import { securityLogTable } from "../securityLog.js";
import { ensureSessionsTable } from "../sessions.js";
import type { Blobs, Sql } from "../store.js";
import { TenantDb } from "../tenant.js";
import { isTryTenant } from "../try/start.js";
import { AUTO, clocksOf, freezePlan, KINDS, MANUAL, nextStep, openEnds, personalIn, stateOf, type Answers, type Auto, type CaseState } from "../../../src/breach/cases.js";
import { ImpactShape, type Impact } from "../../../src/breach/impact.js";
import type { Lang } from "../../../src/breach/law.js";
import { customerNotice, gapsIn, peopleMessage, registerCsv, shownTo, statusLine, supervisorFields } from "../../../src/breach/papers.js";
import { SHOWN_HOURS, signsIn, type Sign, type SignEvent } from "../../../src/breach/signs.js";
import { contactsOnFile } from "./contacts.js";
import { countAffected, UNKNOWN_SINCE_DAYS } from "./affected.js";
import { append, caseIds, noticesOf, openCase, readCase, showNotice, type NewEvent } from "./store.js";

export class BreachRefused extends Error {
  constructor(readonly status: 400 | 403 | 404 | 409, readonly code: string, message: string) { super(message); }
}
const no = (status: 400 | 403 | 404 | 409, code: string, message: string) => new BreachRefused(status, code, message);

export interface DeskEnv { sql: Sql; blobs: Blobs; engine?: ((tenantId: string) => EngineApi) | undefined }
export interface DeskCtx { env: DeskEnv; url: URL; now: Date; params: string[]; caller: Caller | null; db: TenantDb | null; audit: { admin?: string | null; detail?: Record<string, unknown> } }
interface Kit<C> { json(status: number, body: unknown): Response; body<T>(c: C, schema: z.ZodType<T>, maxBytes?: number): Promise<T> }
interface DeskRoute<C> { method: "GET" | "POST"; path: string; summary: string; need: "platform" | "read"; run: (c: C) => Promise<Response> }

// ---- What may be sent -------------------------------------------------------------------------------------------------

const iso = z.string().datetime();
const tenantId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
/** The reason of a decision: enough words that a stranger understands it later. */
const reason = z.string().trim().min(10).max(1000);
const OpenBody = z.object({
  kind: z.enum(KINDS), since: iso.nullable(), companies: z.union([z.array(tenantId).max(200), z.literal("all")]).nullable(), own_data: z.boolean(), ongoing: z.enum(["yes", "no", "unknown"]),
  // The key's id only. A whole key is refused: it must not travel, or be kept, once more.
  key_id: z.string().regex(/^k[A-Za-z0-9]{12}$/, "the key's id only (k and 12 characters), never the whole key").nullable().optional(),
  /** Practice: the same steps and papers, and nothing is frozen, revoked or shown. */
  practice: z.boolean().optional(),
  /** Only say what this would freeze; nothing is written. */
  preview: z.boolean().optional(),
}).strict();
const NoteBody = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("fact"), text: z.string().trim().min(3).max(500), state: z.enum(["known", "unknown"]), share: z.boolean() }).strict(),
  z.object({ kind: z.literal("company"), tenant: tenantId }).strict(),
  z.object({ kind: z.literal("own_data") }).strict(),
  z.object({ kind: z.literal("count"), tenant: tenantId }).strict(),
  z.object({ kind: z.literal("freeze"), action: z.enum(AUTO) }).strict(),
  z.object({ kind: z.literal("lift") }).strict(),
  z.object({ kind: z.literal("done"), action: z.enum(MANUAL) }).strict(),
  z.object({ kind: z.literal("aware"), certain: z.enum(["yes", "not_yet"]), since: iso, reason }).strict(),
  z.object({ kind: z.literal("no_breach"), reason }).strict(),
  z.object({ kind: z.literal("decision"), about: z.enum(["supervisor", "people"]), report: z.boolean(), risk: z.enum(["unlikely", "risk", "high"]), reason }).strict(),
  z.object({ kind: z.literal("told"), who: z.enum(["company", "supervisor", "people"]), tenant: tenantId.nullable(), when: iso, how: z.enum(["mail", "phone", "form", "letter"]), ref: z.string().trim().max(60).nullable() }).strict(),
  z.object({ kind: z.literal("show"), tenant: tenantId }).strict(),
  z.object({ kind: z.literal("stopped"), when: iso }).strict(),
  z.object({ kind: z.literal("closed"), reason }).strict(),
  z.object({ kind: z.literal("reopened"), reason }).strict(),
]);
type Note = z.infer<typeof NoteBody>;
export const BREACH_BODIES: Record<string, z.ZodType> = { "POST /v1/admin/breach": OpenBody, "POST /v1/admin/breach/{id}": NoteBody };

const PERSONAL: Record<"email" | "iban" | "phone" | "key", string> = { email: "an e-mail address", iban: "an account number", phone: "a phone number", key: "a key" };
function noPersonal(text: string): void {
  const p = personalIn(text);
  if (p) throw no(400, "breach_personal_data", `this holds ${PERSONAL[p]}: a case keeps no personal data and no key. Say it without, for example "one supplier"`);
}
function notLater(when: string, now: Date): void {
  if (Date.parse(when) > now.getTime() + 60_000) throw no(400, "breach_future", "this moment has not come yet: write down what happened, not what will");
}

// ---- The companies ----------------------------------------------------------------------------------------------------

interface Company { id: string; name: string; slug: string }
/** The real, open companies. The demo and test companies hold made-up data. */
async function companies(sql: Sql): Promise<Company[]> {
  return (await sql.all<Company>("SELECT id, name, slug FROM tenants WHERE closed_at IS NULL OR purge_after IS NOT NULL ORDER BY name, slug")).filter((t) => !isDemoTenant(t.id) && !isTryTenant(t.id) && !/^\s*\[\s*(purged|swept)\s*\]\s*$/i.test(t.name));
}
async function known(sql: Sql, id: string): Promise<Company> {
  const t = (await companies(sql)).find((x) => x.id === id);
  if (!t) throw no(404, "breach_no_company", "no such company");
  return t;
}

// ---- Freezing ---------------------------------------------------------------------------------------------------------

async function endSessionsOf(sql: Sql, tenants: readonly string[], now: Date): Promise<number> {
  await ensureSessionsTable(sql);
  let ended = 0;
  for (const t of tenants) {
    ended += (await sql.run("UPDATE sessions SET ended_at = ? WHERE tenant_id = ? AND ended_at IS NULL AND expires_at > ?", [now.toISOString(), t, now.toISOString()])).changes;
    // The tokens themselves stop through the person's generation, a row in the list or not (../auth.ts).
    await sql.run("UPDATE users SET session_gen = session_gen + 1 WHERE tenant_id = ?", [t]);
  }
  return ended;
}

async function revokeKeysOf(sql: Sql, tenant: string, only: string | null, now: Date): Promise<number> {
  const db = new TenantDb(sql, tenant), at = now.toISOString();
  const ids = only ? [only, ...(await descendantKeys(db, only))] : (await db.select<{ id: string }>("api_keys", { revoked_at: null })).map((k) => k.id);
  if (!ids.length) return 0;
  // As a revoke in the portal does (../app.ts DELETE /v1/keys/{id}): with them go the invites they started.
  const live = await db.count("api_keys", { id: { in: ids }, revoked_at: null });
  await db.apply([db.update("api_keys", { id: { in: ids }, revoked_at: null }, { revoked_at: at }), db.update("enrolments", { created_by: { in: ids }, used_at: null, cancelled_at: null }, { cancelled_at: at })]);
  return live;
}

/** The keys and invitations made at these companies since it began: whoever had a session may have made them to return. */
async function endNewAccess(sql: Sql, tenants: readonly string[], since: string, now: Date): Promise<number> {
  const at = now.toISOString();
  let ended = 0;
  for (const t of tenants) {
    const fresh = await sql.all<{ id: string }>("SELECT id FROM api_keys WHERE tenant_id = ? AND created_at >= ? AND revoked_at IS NULL", [t, since]);
    for (const k of fresh) ended += await revokeKeysOf(sql, t, k.id, now);
    ended += (await sql.run("UPDATE enrolments SET cancelled_at = ? WHERE tenant_id = ? AND created_at >= ? AND used_at IS NULL AND cancelled_at IS NULL AND expires_at > ?", [at, t, since, at])).changes;
  }
  return ended;
}

const SEAL_PAGE = 2000, SEAL_MAX = 40_000;
export interface Seal { from: string; to: string; first: number | null; last: number | null; rows: number; sha256: string; whole: boolean }
/** A fingerprint of the security log over a period: the same rows give the same one, a changed or missing row does not. upTo: the seal's own last row, when it is checked again. */
export async function sealLog(sql: Sql, from: string, to: string, upTo = Number.MAX_SAFE_INTEGER): Promise<Seal> {
  await securityLogTable(sql);
  let h = "0".repeat(64), at = 0, first: number | null = null, rows = 0;
  for (;;) {
    const page = await sql.all<{ seq: number }>("SELECT seq, at, kind, tenant_id, actor, ip, route, status, detail_json FROM security_log WHERE seq > ? AND seq <= ? AND at >= ? AND at <= ? ORDER BY seq LIMIT ?", [at, upTo, from, to, SEAL_PAGE]);
    if (page.length) { h = await sha256Hex(`${h}\n${JSON.stringify(page.map((r) => Object.values(r)))}`); first ??= page[0]!.seq; at = page.at(-1)!.seq; rows += page.length; }
    if (page.length < SEAL_PAGE || rows >= SEAL_MAX) return { from, to, first, last: rows ? at : null, rows, sha256: h, whole: page.length < SEAL_PAGE };
  }
}

const sinceOf = (s: CaseState, now: Date) => s.answers.since ?? new Date(now.getTime() - UNKNOWN_SINCE_DAYS * 86_400_000).toISOString();

/** Runs one freeze and writes down what came of it, a failure as well. */
async function freeze(env: DeskEnv, id: string, by: string, now: Date, s: CaseState, action: Auto, tenants: readonly string[]): Promise<void> {
  const put = (ok: boolean, count: number | null, note: string | null) => append(env.sql, id, by, now, { kind: "froze", action, ok, count, note });
  if (s.drill && action !== "seal_evidence") { await put(true, null, "practice: nothing was frozen"); return; }
  try {
    if (action === "platform_freeze") {
      // Asked again it stays as it was: who set it first, when and why.
      const st = await freezeState(env.sql);
      if (st.on && !st.unreadable) { await put(true, null, `already frozen since ${st.since}`); return; }
      if (!(await setFreeze(env.sql, { on: true, by, reason: `possible data leak ${id}`, now })).on) throw new Error("not on");
      await put(true, null, null);
    } else if (action === "end_sessions") await put(true, await endSessionsOf(env.sql, tenants, now), null);
    else if (action === "end_new_access") await put(true, await endNewAccess(env.sql, tenants, sinceOf(s, now), now), null);
    else if (action === "revoke_all_keys") { let k = 0; for (const t of tenants) k += await revokeKeysOf(env.sql, t, null, now); await put(true, k, null); }
    else if (action === "revoke_key") {
      const k = s.answers.key_id ? await env.sql.first<{ tenant_id: string }>("SELECT tenant_id FROM api_keys WHERE id = ?", [s.answers.key_id]) : null;
      if (!k) throw new Error("no key");
      await put(true, await revokeKeysOf(env.sql, k.tenant_id, s.answers.key_id!, now), null);
    } else {
      const x = await sealLog(env.sql, sinceOf(s, now), now.toISOString());
      await put(true, x.rows, JSON.stringify(x));
    }
  } catch { await put(false, null, "it did not work; nothing says why here, the Worker's log does"); }
}

// ---- A case -----------------------------------------------------------------------------------------------------------

/** Whether the log rows the case sealed are still what they were; null when there is no seal, or its rows are past the log's year. */
async function evidenceHolds(sql: Sql, s: CaseState, now: Date): Promise<boolean | null> {
  const note = s.frozen.seal_evidence?.ok ? s.frozen.seal_evidence.note : null;
  if (!note) return null;
  const x = JSON.parse(note) as Seal;
  if (Date.parse(x.from) < now.getTime() - 365 * 86_400_000) return null;
  return x.last === null || (await sealLog(sql, x.from, x.to, x.last)).sha256 === x.sha256;
}

const impactOf = (s: CaseState, tenant: string): Impact | null => { const r = ImpactShape.safeParse(s.counted[tenant]?.impact); return r.success ? r.data : null; };

async function load(sql: Sql, id: string) {
  const c = /^(BR|DR)-\d{4}-\d{3,6}$/.test(id) ? await readCase(sql, id) : null;
  if (!c) throw no(404, "breach_no_case", "no such case");
  return { ...c, state: stateOf(id, c.events) };
}

async function view(sql: Sql, id: string, now: Date) {
  const c = await load(sql, id), at = now.toISOString(), on_file = await contactsOnFile(sql, c.state.companies), names = new Map((await companies(sql)).map((t) => [t.id, t.name]));
  return { id, state: c.state, next: nextStep(c.state, at), clocks: clocksOf(c.state, at), open_ends: openEnds(c.state), events: c.events, intact: c.intact, head: c.head, evidence: await evidenceHolds(sql, c.state, now), now: at,
    companies: c.state.companies.map((t) => ({ id: t, name: names.get(t) ?? "a company no longer here", contact: on_file[t] ?? null })), status: { en: statusLine(c.state, at, "en"), nl: statusLine(c.state, at, "nl") } };
}

async function open(c: DeskCtx, b: z.infer<typeof OpenBody>) {
  const { sql } = c.env;
  if (b.since) notLater(b.since, c.now);
  if (b.key_id && b.kind !== "api_key") throw no(400, "breach_key_kind", "a key's id belongs to a leaked key only");
  let list = b.companies === "all" ? (await companies(sql)).map((t) => t.id) : [...new Set(b.companies ?? [])];
  if (b.companies !== "all") for (const t of list) await known(sql, t);
  if (b.key_id) {
    const k = await sql.first<{ tenant_id: string }>("SELECT tenant_id FROM api_keys WHERE id = ?", [b.key_id]);
    if (!k) throw no(404, "breach_no_key", "no key has this id: check it, or leave it empty and pick the company");
    // The record says whose key it is, whoever was picked.
    list = [...new Set([k.tenant_id, ...list])];
  }
  const answers: Answers = { kind: b.kind, since: b.since, companies: b.companies === "all" ? "all" : list.length ? list : null, own_data: b.own_data, ongoing: b.ongoing, key_id: b.key_id ?? null };
  const plan = freezePlan(answers);
  if (b.preview) return { status: 200, body: { preview: true, plan, companies: list.length } };
  const by = c.audit.admin!;
  // On record first: if anything below fails, what was known and when is already kept.
  const id = await openCase(sql, by, c.now, { kind: "opened", answers, drill: b.practice === true });
  c.audit.detail = { case_id: id };
  const s = stateOf(id, (await readCase(sql, id))!.events);
  // The evidence before the freeze: what a freeze changes is not evidence of the leak.
  for (const a of [...plan.auto].sort((x) => (x === "seal_evidence" ? -1 : 1))) await freeze(c.env, id, by, c.now, s, a, list);
  for (const t of list) await append(sql, id, by, c.now, { kind: "company", tenant: t });
  return { status: 201, body: await view(sql, id, c.now) };
}

async function add(c: DeskCtx, id: string, b: Note) {
  const { sql } = c.env, by = c.audit.admin!, { state: s } = await load(sql, id);
  c.audit.detail = { case_id: id, what: b.kind };
  if (s.closed && b.kind !== "reopened") throw no(409, "breach_closed", "this case is closed: reopen it first, with the reason");
  if ("text" in b) noPersonal(b.text);
  if ("reason" in b) noPersonal(b.reason);
  if ("ref" in b && b.ref) noPersonal(b.ref);
  const put = (e: NewEvent) => append(sql, id, by, c.now, e);
  const touched = (t: string) => { if (!s.companies.includes(t)) throw no(409, "breach_not_touched", "this company is not in the case: add it first"); };
  switch (b.kind) {
    case "fact":
      if (b.share) {
        const low = ` ${b.text.toLowerCase()} `, named = (await companies(sql)).find((t) => [t.name, t.slug].some((x) => x.trim().length >= 3 && new RegExp(`[^\\p{L}\\p{N}]${x.trim().toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^\\p{L}\\p{N}]`, "u").test(low)));
        if (named) throw no(400, "breach_names_company", "this names a customer, and every touched customer would read it: say it without the name, or do not share it");
      }
      await put(b); break;
    case "company": {
      await known(sql, b.tenant);
      if (s.companies.includes(b.tenant)) throw no(409, "breach_already", "this company is in the case already");
      await put(b);
      const plan = freezePlan({ ...s.answers, companies: [b.tenant] }).auto.filter((a) => a === "end_sessions" || a === "end_new_access" || a === "revoke_all_keys");
      for (const a of plan) await freeze(c.env, id, by, c.now, s, a, [b.tenant]);
      break;
    }
    case "own_data": if (!s.own_data) await put(b); break;
    case "count": {
      touched(b.tenant);
      await put({ kind: "counted", tenant: b.tenant, impact: await countAffected(c.env, b.tenant, { from: s.answers.since, to: s.stopped_at ?? c.now.toISOString(), now: c.now }) });
      break;
    }
    case "freeze": await freeze(c.env, id, by, c.now, s, b.action, s.companies); break;
    case "lift":
      if (!s.platform_frozen) throw no(409, "breach_not_frozen", "this case did not freeze the platform");
      await setFreeze(sql, { on: false, by, reason: `lifted from ${id}`, now: c.now });
      await put({ kind: "lifted" }); break;
    case "aware": notLater(b.since, c.now); await put(b); break;
    case "decision":
      if (!s.own_data) throw no(409, "breach_not_ours", "this case holds no data of Purser's own: for a customer's data the customer decides whether to report");
      // GDPR Art. 33(1): only where a risk is unlikely may a breach go unreported.
      if (b.about === "supervisor" && !b.report && b.risk !== "unlikely") throw no(400, "breach_must_report", "the law lets you not report only when a risk to people is unlikely: report it, or say why a risk is unlikely");
      if (b.about === "people" && b.report === false && b.risk === "high" && b.reason.length < 40) throw no(400, "breach_high_risk", "at a high risk the people must be told, unless an exception holds (GDPR Art. 34(3)): name it, in at least 40 characters");
      await put(b); break;
    case "told":
      notLater(b.when, c.now);
      if ((b.who === "company") !== (b.tenant !== null)) throw no(400, "breach_who", "name the company that was told, and only then");
      if (b.tenant) touched(b.tenant);
      if (b.who !== "company" && !s.own_data) throw no(409, "breach_not_ours", "this case holds no data of Purser's own");
      if (b.who === "supervisor" && !b.ref) throw no(400, "breach_no_ref", "write down the number the AP gave: the notice cannot be opened again later");
      await put(b); break;
    case "show": {
      touched(b.tenant);
      if (s.drill) throw no(409, "breach_practice", "this is practice: no customer sees anything of it");
      const im = impactOf(s, b.tenant);
      if (!im) throw no(409, "breach_not_counted", "count what could be reached at this company first");
      const shown = shownTo(s, b.tenant, im);
      // In its own record first, with the 72 hours (../incidents.ts): no notice stands without its clock.
      await recordShown(sql, b.tenant, shown, s.aware_at, by, c.now).catch((e: unknown) => { throw e instanceof IncidentRefused ? no(409, e.code, e.message) : e; });
      const n = await showNotice(new TenantDb(sql, b.tenant), shown, c.now);
      await put({ kind: "shown", tenant: b.tenant, sha256: n.sha256 }); break;
    }
    case "stopped": notLater(b.when, c.now); await put(b); break;
    case "closed": {
      const o = openEnds(s);
      if (o.length) throw no(409, "breach_open_ends", `not yet: ${o.join(", ")}`);
      await put(b); break;
    }
    case "reopened": if (!s.closed) throw no(409, "breach_not_closed", "this case is open"); await put(b); break;
    default: await put(b);
  }
  return view(sql, id, c.now);
}

async function papers(c: DeskCtx, id: string) {
  const { state: s } = await load(c.env.sql, id), t = c.url.searchParams.get("tenant"), at = c.now.toISOString();
  if (t && !s.companies.includes(t)) throw no(409, "breach_not_touched", "this company is not in the case: add it first");
  if (!t && !s.own_data) throw no(409, "breach_not_ours", "this case holds no data of Purser's own: pick a company");
  const who = t ? await known(c.env.sql, t) : null, im = t ? impactOf(s, t) : null;
  const of = (l: Lang) => {
    const fields = supervisorFields(s, im, l, who), people = peopleMessage(s, l, t ? null : "Purser"), notice = who ? customerNotice(s, who.name, im, l) : null;
    return { ...(notice ? { customer: { ...notice, gaps: gapsIn(notice.text) } } : {}), supervisor: { fields, gaps: fields.reduce((n, f) => n + gapsIn(f.value), 0) }, people: { ...people, gaps: gapsIn(people.text) }, status: statusLine(s, at, l) };
  };
  return { id, tenant: t, draft: true, counted: !!im, en: of("en"), nl: of("nl") };
}

// ---- Early signs ------------------------------------------------------------------------------------------------------

const SIGNS_MAX = 20_000, SIGNS_DAYS = 30;
/** The signs of the last three days, each caller against its own last 30. partial: more rows than were read. */
export async function readSigns(sql: Sql, now: Date): Promise<{ signs: Sign[]; partial: boolean }> {
  await securityLogTable(sql);
  const from = new Date(now.getTime() - SIGNS_DAYS * 86_400_000).toISOString();
  const rows = await sql.all<SignEvent>(`SELECT at, kind, tenant_id AS tenant, actor, json_extract(detail_json, '$.country') AS country, route FROM security_log
    WHERE at >= ? AND tenant_id IS NOT NULL AND actor IS NOT NULL AND (kind IN ('data.export', 'passkey.success') OR (kind = 'access.denied' AND at >= ?) OR (kind = 'data.access' AND actor GLOB 'k????????????' AND json_extract(detail_json, '$.country') IS NOT NULL))
    ORDER BY seq DESC LIMIT ?`, [from, new Date(now.getTime() - (SHOWN_HOURS + 1) * 3_600_000).toISOString(), SIGNS_MAX]);
  return { signs: signsIn(rows.filter((r) => !isDemoTenant(r.tenant!) && !isTryTenant(r.tenant!)), now.toISOString()), partial: rows.length === SIGNS_MAX };
}

// ---- The company's side -----------------------------------------------------------------------------------------------

const READERS: ReadonlySet<string> = new Set(["owner", "cfo", "accountant"]);
function reader(c: DeskCtx): TenantDb {
  if (c.caller?.kind !== "session") throw no(403, "incident_person_only", "a signed-in person reads this, never a key: a leaked key must not read about its own leak");
  if (!READERS.has(c.caller.role ?? "")) throw no(403, "incident_role", "the owner, the CFO or the accountant of your company reads this: ask one of them");
  return c.db!;
}
/** Whether Purser told this company of a data leak, here or by notice (../incidents.ts), for the line at the top of its portal; false for who may not read it. */
export async function hasIncident(sql: Sql, db: TenantDb, caller: Caller): Promise<boolean> {
  if (caller.kind !== "session" || !READERS.has(caller.role ?? "")) return false;
  // Every signed-in page asks this: code that is live before its migration (0099, 0067) must not take the portal down. No table: no notice.
  const has = async (f: () => Promise<boolean>) => { try { return await f(); } catch (e) { if (/no such table: (?:breach_notices|incident_entries)/.test(String(e))) return false; throw e; } };
  return await has(async () => (await db.count("breach_notices")) > 0) || has(async () => (await sql.first("SELECT 1 AS n FROM incident_entries WHERE tenant_id = ? AND source = 'purser' LIMIT 1", [caller.tenantId])) !== null);
}

// ---- The routes -------------------------------------------------------------------------------------------------------

export function breachRoutes<C extends DeskCtx>(kit: Kit<C>): DeskRoute<C>[] {
  const guarded = (f: (c: C) => Promise<Response>) => async (c: C) => { try { return await f(c); } catch (e) { if (e instanceof BreachRefused) return kit.json(e.status, { error: e.message, code: e.code }); throw e; } };
  return [
    { method: "GET", path: "/v1/admin/breach", summary: "The breach desk (a named admin with a fresh passkey step-up, in every deployment): the newest 50 cases with their one next step, the early signs of the last 72 hours in the security log, whether the platform is frozen, and the companies to pick from.", need: "platform", run: guarded(async (c) => {
      const at = c.now.toISOString(), items = [];
      for (const id of await caseIds(c.env.sql)) { const { state: s, intact } = await load(c.env.sql, id); items.push({ id, drill: s.drill, kind: s.answers.kind, opened_at: s.opened_at, closed_at: s.closed?.at ?? null, companies: s.companies.length, own_data: s.own_data, next: nextStep(s, at), clocks: clocksOf(s, at), intact }); }
      const list = await companies(c.env.sql), names = new Map(list.map((t) => [t.id, t.name])), early = await readSigns(c.env.sql, c.now), f = await freezeState(c.env.sql);
      return kit.json(200, { items, signs: early.signs.map((s) => ({ ...s, company: names.get(s.tenant) ?? null })), signs_partial: early.partial, frozen: f.on ? { since: f.since } : null, companies: list, now: at });
    }) },
    { method: "POST", path: "/v1/admin/breach", summary: "Something may have leaked: { kind, since (or null: unknown), companies ([ids], all, or null: unknown), own_data, ongoing, key_id? }. Opens a case, seals the security log of the period with a fingerprint and freezes what the answers call for (sessions, keys, the platform). { preview: true } only says what that would be; { practice: true } keeps the case apart and freezes nothing. It pays and approves nothing and tells nobody.", need: "platform", run: guarded(async (c) => { const r = await open(c, await kit.body(c, OpenBody, 40_000)); return kit.json(r.status, r.body); }) },
    { method: "GET", path: "/v1/admin/breach/{id}", summary: "One case: its state, the clocks the law starts (a due moment only where the law gives one), the one next step, every line on record and whether the chain of hashes is intact; and whom to call at each touched company, or null where nobody is on file.", need: "platform", run: guarded(async (c) => kit.json(200, await view(c.env.sql, c.params[0]!, c.now))) },
    { method: "POST", path: "/v1/admin/breach/{id}", summary: "Adds one line to a case: a fact, a company, a count, a decision with its reason (not reporting too), who was told and when, a freeze tried again or lifted, the notice shown to a company, closing. Nothing on record is changed. Refused: personal data or a key in the words, a moment in the future, not reporting while a risk is likely, closing with an open end.", need: "platform", run: guarded(async (c) => kit.json(200, await add(c, c.params[0]!, await kit.body(c, NoteBody, 5000)))) },
    { method: "GET", path: "/v1/admin/breach/{id}/papers", summary: "The papers of a case as drafts, in English and Dutch: ?tenant= for one company (the notice to it, the fields of the AP's form for its own report, a message to its people), without it for Purser's own data. What only a person can fill in is marked and counted. Nothing is sent.", need: "platform", run: guarded(async (c) => kit.json(200, await papers(c, c.params[0]!))) },
    { method: "GET", path: "/v1/incident", summary: "What Purser told your company about a data leak that touched your data, newest version of each: what happened, which data and how much, what is unknown, what you must do. For the owner, CFO or accountant, signed in; a key is refused. in_records: what Purser told it by e-mail only, by number and time; the words stand in GET /v1/incidents. Both empty when nothing was.", need: "read", run: guarded(async (c) => kit.json(200, { items: (await noticesOf(reader(c))).map(({ case_id, version, at, body }) => ({ case_id, version, at, drill: body.drill, ongoing: body.ongoing, words: body.words })), in_records: await toldInRecords(c.env.sql, c.caller!.tenantId) })) },
    { method: "GET", path: "/v1/incident/{id}/register.csv", summary: "One such leak as a file for your own register of data breaches (?lang=nl or en): the facts from Purser, and marked places for what only your company can write.", need: "read", run: guarded(async (c) => {
      const n = (await noticesOf(reader(c))).find((x) => x.case_id === c.params[0]), l: Lang = c.url.searchParams.get("lang") === "en" ? "en" : "nl";
      if (!n) throw no(404, "incident_none", "nothing with this reference for your company");
      return new Response(registerCsv(n.body, l, n.at), { status: 200, headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="purser-${n.case_id}-${l}.csv"`, "cache-control": "no-store", "x-content-type-options": "nosniff" } });
    }) },
  ];
}
