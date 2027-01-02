// "Ask for the key" (1 Jan 2027; docs/ask-for-the-key.md): somebody in a call claims to be the CFO and wants money sent. Whoever is asked presses
// one button, and the real CFO answers with their own passkey. Others try to hear whether a voice is made up; this asks for a key.
//
//   asking     a signed-in person of any role asks a colleague. Two digits stand on the asker's screen, to be said or shown in the call.
//   answering  the colleague gets a message on what they already have (phone, e-mail, Teams on a host that has it), on a page of Purser's own
//              (./askKeyPage.ts). There they type the two digits and use their passkey, or say "that is not me", with their passkey too.
//   the end    here: this person, with this key, knew what was said in this call. not_me: every owner is told. none: nobody answered in three
//              minutes, or the digits were wrong three times. That is never called a fake: silence proves nothing.
//   and after  whoever opens the message too late can still say "that is not me", for a day: in a real attack the real person is often elsewhere.
//              It changes the end and warns as it would have in time. A key never comes late, and nothing changes a key that came.
//
// What the passkey signs is under a tag of its own (src/lib/challengeDomain.ts ITS_ME_TAG): it says "I am here" and nothing else. It approves no
// payment, signs nobody in and stops nothing, and no approval or sign-in is ever this. NO FILE THAT DECIDES A PAYMENT MAY IMPORT THIS ONE
// (test/ask-key.test.ts holds that): a payment asked for in a call still needs the CFO's signature over its exact terms, key or no key.
//
// The digits are why a habit does not help an attacker: the real CFO, asked while they are somewhere else, does not know them. They never stand in
// the message. What this does not stop: somebody who has the real person on the phone at the same time and reads them the digits. So a key that came is
// never called a proof of the voice in the call, here or on any page.
//
// Nobody is worn down by questions: one at a time for one person, three an hour from the same asker and six an hour from everybody; and one
// asker asks six times an hour in all.
import { z } from "zod";
import { verifyAssertion, type AssertionB64 } from "../../worker/src/webauthn.js";
import { itsMeChallengeOf } from "../../src/lib/challengeDomain.js";
import { plain } from "./alertWords.js";
import type { AlertProviders } from "./alerts.js";
import { bankSaid } from "./billState.js";
import { AuthError, withinRate, type Caller, type Role } from "./auth.js";
import { fromB64, randomToken, toB64u } from "./crypto.js";
import { isDemoTenant } from "./guest/guest.js";
import { pushTo, type PushEnv } from "./headless/push.js";
import { logEvent } from "./log.js";
import type { Outbound } from "./monitor.js";
import { edgeKey } from "./netKey.js";
import { noticeEvent, tellEveryOwner } from "./ownerNotice.js";
import { isDeactivated } from "./people.js";
import type { Audit } from "./securityAudit.js";
import { ON_ITS_WAY, standsOf } from "./stands.js";
import type { Sql } from "./store.js";
import { TenantDb, WriteConflict } from "./tenant.js";
import { within } from "./within.js";

/** How long a question stands, how often the digits may be wrong, and how often one person may be asked in an hour. */
export const KEY_CHECK_MS = 3 * 60_000, KEY_TRIES = 3, ASKS_BY_ONE = 3, ASKS_OF_ONE = 6, ASKS_IN_ALL = 6;
/** How long "that is not me" is still heard after no key came, how long a key counts as new, and how long the page for the meeting says how it ended. */
export const NOT_ME_MS = 86_400_000, NEW_KEY_MS = 86_400_000, STAGE_MS = 10 * 60_000;
/** So long after the question nobody is in that call any more: "hang up" is not said then. */
const CALL_MS = 3_600_000, longAgo = (r: Row): boolean => r.state === "not_me" && Date.parse(r.ended_at!) - Date.parse(r.asked_at) >= CALL_MS;
/** Kept this long; that it was asked and how it ended stays in the company's security log. */
const KEPT_MS = 30 * 86_400_000;
/** How long the channels are waited for: the digits are on the asker's screen by then, whatever the mail does. */
const TELL_MS = 5_000;

export type KeyState = "open" | "here" | "not_me" | "none";
interface Row { tenant_id: string; id: string; answer_id: string; stage_id: string; asked_by: string; asked_of: string; code: string; amount: string | null; currency: string | null; asked_at: string; ends_at: string; tries: number; state: KeyState; ended_at: string | null; why: "time" | "digits" | "back" | null; key_made: string | null; warned: string | null; seen_at: string | null; told: string }
interface Person { id: string; name: string; role: Role; /** Another colleague has this name too: then also since when this one is in Purser. */ same: boolean; since: string }
/** Who heard of a "not me": of the owners and the CFO besides the two people it is about, and the asker on a phone or by e-mail. */
export interface Warned { owners: "all" | "some" | "none" | "nobody"; asker: boolean }
/** A way to somebody that this cloud does not have itself: the bot in Teams on a host of its own (cloud/node-host/azure/). Answers whether it went out. */
export type KeyChannel = (a: { tenantId: string; person: string; asks: string; url: string; ends: string; now: Date }) => Promise<boolean>;
export const KEY_CHANNELS: Record<string, KeyChannel> = {};

const ID = /^[A-Za-z0-9_-]{16,300}$/;
/**
 * The two addresses that need no sign-in. Each says which company's question it is, sealed with this cloud's own secret, so that every look binds the
 * company, and the address itself names none. What the page for the meeting reads names none either; the page of whoever is asked reads the company's
 * id, as it is part of what they sign. What makes it one question's and nobody else's is its random part, as the row has it.
 */
const sealKey = async (secret: string): Promise<CryptoKey> => crypto.subtle.importKey("raw", await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`purser/key-address/v1\0${secret}`)), "AES-GCM", false, ["encrypt", "decrypt"]);
async function addressOf(secret: string, tenantId: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12)), shut = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await sealKey(secret), new TextEncoder().encode(tenantId))), out = new Uint8Array(iv.length + shut.length);
  out.set(iv); out.set(shut, iv.length);
  return toB64u(out) + randomToken(18);
}
async function companyIn(secret: string, address: string): Promise<string | null> {
  try { const b = fromB64(address.slice(0, -24)); return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b.slice(0, 12) }, await sealKey(secret), b.slice(12))); } catch { return null; }
}
const Ask = z.object({ person: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/), amount: z.string().regex(/^\d{1,9}(?:\.\d{1,2})?$/).optional(), currency: z.string().regex(/^[A-Z]{3}$/).default("EUR") }).strict();
const Press = z.object({ do: z.enum(["seen", "back"]) }).strict();
const Answer = z.object({ answer: z.enum(["here", "not_me"]), code: z.string().regex(/^(?:\d{2})?$/), credential_id: z.string().min(1).max(400),
  assertion: z.object({ authenticatorData: z.string().max(4_000), clientDataJSON: z.string().max(8_000), signature: z.string().max(400) }).strict() }).strict();
export const KEY_CHECK_BODIES: Record<string, z.ZodType> = { "POST /v1/its-me": Ask, "POST /v1/its-me/{id}": Press, "POST /v1/its-me/answer/{id}": Answer };

/** What is signed, word for word: the page makes the same text from the same facts (./askKeyPage.ts), and it is kept with the answer. */
export const keyStatement = (s: { company: string; check: string; asked_by: string; asked_of: string; asked_at: string; ends_at: string; answer: string; code: string }): string =>
  JSON.stringify({ purpose: "purser/its-me", says: "I am here. This approves and pays nothing.", company: s.company, check: s.check, asked_by: s.asked_by, asked_of: s.asked_of, asked_at: s.asked_at, ends_at: s.ends_at, answer: s.answer, code: s.code });

export interface KeyCtx { db: TenantDb | null; now: Date; req: Request; params: string[]; caller: Caller | null; audit: Audit; env: { sql: Sql; origin: string; rpId: string; sessionSecret: string; alerts?: AlertProviders | undefined; outbound?: Outbound | undefined; headless?: { vapid?: PushEnv["vapid"] } | undefined } }
/** The one answer for what is not there, and for what is another person's or another company's. */
/** 10 to 99, each as likely as the other: a byte's seven bits, and drawn again above the ninetieth. */
export function twoDigits(byte: () => number = () => crypto.getRandomValues(new Uint8Array(1))[0]!): string {
  for (;;) { const n = byte() & 127; if (n < 90) return String(10 + n); }
}
const GONE = { error: "there is no such question" };

async function people(sql: Sql, tenantId: string): Promise<Person[]> {
  const rows = await sql.all<{ id: string; display_name: string; role: Role; created_at: string }>(`SELECT u.id, u.display_name, u.role, u.created_at FROM users u JOIN tenants t ON t.id = u.tenant_id AND t.closed_at IS NULL WHERE u.tenant_id = ? AND u.erased_at IS NULL
    AND EXISTS (SELECT 1 FROM credentials c WHERE c.tenant_id = u.tenant_id AND c.user_id = u.id) AND NOT EXISTS (SELECT 1 FROM people_access p WHERE p.tenant_id = u.tenant_id AND p.user_id = u.id AND p.deactivated_at IS NOT NULL)
    ORDER BY CASE u.role WHEN 'cfo' THEN 0 WHEN 'owner' THEN 1 ELSE 2 END, u.display_name, u.id LIMIT 200`, [tenantId]);
  // As a reader sees them: capitals, accents, spaces and letters of another alphabet that look the same aside.
  // Loaded here and not at the top: the Worker starts without the engine's rules (test/cloud-engine-bundle.test.ts).
  const { skeleton } = await import("../../src/policy/fraudCore.js"), names = rows.map((r) => skeleton(r.display_name));
  return rows.map((r, i) => ({ id: r.id, name: plain(r.display_name, 60), role: r.role, same: names.some((n, k) => k !== i && n === names[i]), since: r.created_at }));
}
const nameOf = async (sql: Sql, tenantId: string, id: string): Promise<string> => plain((await sql.first<{ display_name: string }>("SELECT display_name FROM users WHERE tenant_id = ? AND id = ?", [tenantId, id]))?.display_name ?? "", 60) || "?";
/** Of a name as people write it here, what everybody in a meeting may see. */
const firstName = (name: string): string => name.split(" ")[0]!;

/** Every end is in the company's security log, once: whoever ends it, or the first who looks after its time. */
async function log(sql: Sql, tenantId: string, kind: string, actor: string, detail: Record<string, string | null>, now: Date): Promise<void> {
  const db = new TenantDb(sql, tenantId);
  await db.apply([db.insert("security_events", { ...await noticeEvent(sql, tenantId, { kind, actor, detail }, now) })]);
}
/** Once: whoever comes second finds it ended. `from` "none": a "not me" that comes after no key came. */
async function endIt(sql: Sql, r: Row, state: Exclude<KeyState, "open">, now: Date, more: Record<string, string | null> = {}, from: "open" | "none" = "open"): Promise<boolean> {
  const db = new TenantDb(sql, r.tenant_id);
  return (await db.change(db.update("key_checks", { id: r.id, state: from }, { state, ended_at: now.toISOString(), ...more }))) === 1;
}
/** A question whose time is over ends here, whoever looks first. */
async function settled(sql: Sql, r: Row, now: Date): Promise<Row> {
  if (r.state !== "open" || Date.parse(r.ends_at) > now.getTime()) return r;
  const at = new Date(r.ends_at);
  if (await endIt(sql, r, "none", at, { why: "time" })) await log(sql, r.tenant_id, "key_check.none", r.asked_by, { person: r.asked_of, check: r.id, why: "time" }, now);
  return (await sql.first<Row>("SELECT * FROM key_checks WHERE tenant_id = ? AND id = ?", [r.tenant_id, r.id])) ?? r;
}
/** The guard's look (./worker.ts): what nobody looked at any more ends too, and what is old goes. */
export async function keyCheckClock(sql: Sql, now: Date): Promise<void> {
  const all = (await sql.all<{ id: string }>("SELECT id FROM tenants ORDER BY id")).map((t) => t.id), old = new Date(now.getTime() - KEPT_MS).toISOString();
  for (let i = 0; i < all.length; i += 90) {
    const some = all.slice(i, i + 90), q = some.map(() => "?").join(", ");
    for (const r of await sql.all<Row>(`SELECT * FROM key_checks WHERE tenant_id IN (${q}) AND state = 'open' AND ends_at <= ? ORDER BY ends_at LIMIT 200`, [...some, now.toISOString()])) await settled(sql, r, now);
    await sql.run(`DELETE FROM key_checks WHERE tenant_id IN (${q}) AND state <> 'open' AND ends_at < ?`, [...some, old]);
  }
}

/** What the records say of a payment of this amount: nothing of whoever asks is taken for true. Only read, and never a reason to pay. */
export type Records = "nothing" | "waits" | "on_its_way" | "paid" | "look" | "stopped" | "rejected" | "sent_back" | "unsure";
/** What is still open goes before what is done with: a company that paid this sum many times still hears that one waits. */
const OPEN_BILLS = ["waiting_cfo", "ready", "bank_file", "needs_review", "needs_vendor", "blocked"], PAID_BILLS = ["paid", "paid_elsewhere"];
/** `rejected`: one of exactly this sum was rejected, whatever `says` says of another: who tries a refused invoice again, by phone, asks for the same sum. */
export async function recordsOf(db: TenantDb, amount: string, currency: string): Promise<{ says: Records; n: number; rejected: boolean }> {
  const [w, c = ""] = amount.split("."), total = `${Number(w)}.${c.padEnd(2, "0")}`;
  const of_ = (statuses: string[], limit: number) => db.select<{ id: string; status: string; body_json: string }>("invoices", { total, currency, status: { in: statuses } }, { order: ["id"], limit }), open = [...await of_(OPEN_BILLS, 200), ...await of_(["rejected"], 200), ...await of_(PAID_BILLS, 1)];
  if (!open.length) return { says: "nothing", n: 0, rejected: false };
  const of = (raw: string): { proposal_id?: unknown; own_bank?: unknown; unmatched_lines?: unknown } => { try { const v = JSON.parse(raw) as unknown; return v && typeof v === "object" ? v : {}; } catch { return {}; } }, bodies = new Map(open.map((r) => [r.id, of(r.body_json)]));
  const stands = await standsOf(db, open.map((r) => { const { proposal_id: p, own_bank, unmatched_lines } = bodies.get(r.id)!; return { id: r.id, status: r.status, proposal_id: typeof p === "string" ? p : null, own_bank, unmatched_lines }; }));
  const said = open.map((r): Records => {
    const s = stands.get(r.id)?.stand;
    if (r.status === "paid" || r.status === "paid_elsewhere" || bankSaid({ ...bodies.get(r.id)!, status: r.status }) === "paid") return "paid";
    if (r.status === "rejected") return s === "unfinished" ? "unsure" : "rejected";
    if (s) return ON_ITS_WAY.has(s) ? "on_its_way" : s === "unfinished" ? "unsure" : s === "sent_back" ? "sent_back" : s === "no_channel" || s === "nothing_out" ? "look" : "stopped";
    return r.status === "bank_file" ? "on_its_way" : r.status === "waiting_cfo" || r.status === "ready" ? "waits" : r.status === "blocked" ? "stopped" : "look";
  });
  const order: Records[] = ["unsure", "sent_back", "on_its_way", "waits", "look", "stopped", "rejected", "paid"], says = order.find((k) => said.includes(k))!;
  return { says, n: said.filter((x) => x === says).length, rejected: said.includes("rejected") };
}

const left = (r: Row, now: Date): number => (r.state === "open" ? Math.max(0, Date.parse(r.ends_at) - now.getTime()) : 0);
const warnedOf = (r: Row): Warned | null => { if (r.state !== "not_me" || !r.warned) return null; const [owners, asker] = r.warned.split(" "); return { owners: owners as Warned["owners"], asker: asker === "asker" }; };
/** "Not me" is still heard: while the question stands, and a day after no key came. Never once a key came. */
const hearsNotMe = (r: Row, now: Date): boolean => r.state === "open" || (r.state === "none" && now.getTime() - Date.parse(r.ended_at!) < NOT_ME_MS);
/** A "not me" this asker did not say they saw: about this person, or about anybody. */
const unseen = (sql: Sql, tenantId: string, by: string, of?: string): Promise<Row | null> => sql.first<Row>(`SELECT * FROM key_checks WHERE tenant_id = ? AND asked_by = ? AND state = 'not_me' AND seen_at IS NULL${of ? " AND asked_of = ?" : ""} ORDER BY ended_at DESC LIMIT 1`, [tenantId, by, ...(of ? [of] : [])]);
/** For the asker: everything but the address the other one answers at. `bare`: for an account that only asks, without the amount. */
async function asked(sql: Sql, r: Row, now: Date, bare = false) {
  const u = await sql.first<{ role: string }>("SELECT role FROM users WHERE tenant_id = ? AND id = ?", [r.tenant_id, r.asked_of]), all = r.state === "here" ? await people(sql, r.tenant_id) : [];
  return { id: r.id, state: r.state, person: await nameOf(sql, r.tenant_id, r.asked_of), role: u?.role ?? null, person_id: r.asked_of, code: r.state === "open" ? r.code : null, left_ms: left(r, now), ended_at: r.ended_at, why: r.state === "none" ? r.why : null, told: r.told ? r.told.split(" ") : [], stage: `/key/s/${r.stage_id}`,
    same: all.some((x) => x.id === r.asked_of && x.same), new_key: r.state === "here" && !!r.key_made && Date.parse(r.asked_at) - Date.parse(r.key_made) < NEW_KEY_MS, warned: warnedOf(r), late: longAgo(r), not_me: r.state === "not_me" ? null : (await unseen(sql, r.tenant_id, r.asked_by, r.asked_of))?.id ?? null,
    money: r.amount && !bare ? { amount: r.amount, currency: r.currency!, ...await recordsOf(new TenantDb(sql, r.tenant_id), r.amount, r.currency!) } : null };
}

/** Tells the person who is asked, on what they have. In none of it do the digits stand, or the amount. */
async function tell(c: KeyCtx, r: Row, asks: string): Promise<string[]> {
  const { sql, alerts, outbound, origin, headless } = c.env, url = `/key/a/${r.answer_id}`, went: string[] = [], on = async (way: string, run: () => Promise<boolean>) => { try { if (await run()) went.push(way); } catch (e) { logEvent("warn", "key_check_untold", { tenant: r.tenant_id, way, error: e instanceof Error ? e.message.slice(0, 120) : "unknown" }, c.now); } };
  const to = await sql.first<{ email: string | null; lang: string | null }>("SELECT u.email, COALESCE(u.language, t.language) AS lang FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE u.tenant_id = ? AND u.id = ?", [r.tenant_id, r.asked_of]), nl = to?.lang === "nl";
  const all = Promise.all([
    on("push", async () => (await pushTo({ sql, ...(outbound ? { outbound } : {}), ...(headless?.vapid ? { vapid: headless.vapid } : {}) }, r.tenant_id, r.asked_of, { title: "Purser", body: nl ? "Een collega vraagt: ben jij dit, nu, in dit gesprek?" : "A colleague asks: is this you, now, in this call?", url, ttl: KEY_CHECK_MS / 1000 }, c.now)) > 0),
    on("email", async () => !!to?.email && !!alerts?.email && (await alerts.email.send({ to: to.email, tenant: r.tenant_id, idempotencyKey: `key-check:${r.id}`, subject: nl ? `[Purser] ${asks} vraagt: ben jij dit?` : `[Purser] ${asks} asks: is this you?`,
      text: nl ? `${asks} zit in een gesprek met iemand die zegt dat hij of zij jou is.\n\nBen jij dat? Of ben jij dat niet? Zeg het hier, binnen drie minuten:\n${origin}${url}\n\nJe typt de twee cijfers die in het gesprek staan en gebruikt je passkey. Weet je die cijfers niet, of las iemand ze je voor aan de telefoon? Kies dan "Dat ben ik niet". Dat kan een dag lang, ook als de drie minuten voorbij zijn.\n\nDit keurt niets goed en betaalt niets.`
        : `${asks} is in a call with somebody who claims to be you.\n\nIs it you? Or is it not? Say so here, within three minutes:\n${origin}${url}\n\nYou type the two digits that stand in the call and use your passkey. You do not know those digits, or somebody read them to you on the phone? Then choose "That is not me". You can for a day, also when the three minutes are over.\n\nThis approves nothing and pays nothing.` })).ok),
    ...Object.entries(KEY_CHANNELS).map(([way, send]) => on(way, () => send({ tenantId: r.tenant_id, person: r.asked_of, asks, url: `${origin}${url}`, ends: r.ends_at, now: c.now }))),
  ]);
  try { await within(TELL_MS, () => all); } catch { /* what went out by then is what is said */ }
  return went;
}

/** Tells whoever asked, while they still have access, that it was not their colleague, unless the notice to the owners reached them already: they may have closed the page long ago. */
async function tellAsker(c: KeyCtx, r: Row, who: string, had: boolean): Promise<boolean> {
  const { sql, alerts, outbound, headless } = c.env, to = await sql.first<{ email: string | null; lang: string | null }>("SELECT u.email, COALESCE(u.language, t.language) AS lang FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE u.tenant_id = ? AND u.id = ? AND u.erased_at IS NULL", [r.tenant_id, r.asked_by]), nl = to?.lang === "nl", late = longAgo(r), at = `${r.asked_at.slice(0, 16).replace("T", " ")} UTC`;
  if (!to || (await isDeactivated(sql, r.tenant_id, r.asked_by))) return false;
  const tried = await Promise.allSettled([
    pushTo({ sql, ...(outbound ? { outbound } : {}), ...(headless?.vapid ? { vapid: headless.vapid } : {}) }, r.tenant_id, r.asked_by, { title: "Purser", body: nl ? `Dat was niet je collega. ${late ? "Betaal niets." : "Hang op en betaal niets."}` : `That was not your colleague. ${late ? "Pay nothing." : "Hang up and pay nothing."}`, url: "/key", ttl: 86_400 }, c.now).then((n) => n > 0),
    !had && to.email && alerts?.email ? alerts.email.send({ to: to.email, tenant: r.tenant_id, idempotencyKey: `key-check-not-me:${r.id}`, subject: nl ? `[Purser] ${who} zegt: dat ben ik niet` : `[Purser] ${who} says: that is not me`,
      text: nl ? `${who} zegt: dat ben ik niet. Je vroeg om de sleutel op ${at}.\n\n${late ? "Dat was niet je collega. Betaal niets." : "Hang op als je nog in dat gesprek zit."} Bel ${who} op een nummer dat je al had. Betaal niets van wat er in dat gesprek is gevraagd.\n\nDeze vraag betaalde niets. Dit bericht keurt niets goed en bevat geen link.`
        : `${who} says: that is not me. You asked for the key at ${at}.\n\n${late ? "That was not your colleague. Pay nothing." : "Hang up if you are still in that call."} Call ${who} on a number you already had. Pay nothing that was asked for in that call.\n\nThis question paid nothing. This notice approves nothing and carries no link.` }).then((x) => x.ok) : Promise.resolve(had),
  ]);
  return tried.some((x) => x.status === "fulfilled" && x.value);
}

/** Only a person who signed in themselves: a key, an agent and a visitor of the demo get the same answer as for what is not there. */
const person = (c: KeyCtx): { tenantId: string; user: string } | null => (c.caller?.kind === "session" && c.caller.user && !isDemoTenant(c.caller.tenantId) ? { tenantId: c.caller.tenantId, user: c.caller.user } : null);

interface Kit<C> { json(status: number, body: unknown): Response; body<T>(c: C, schema: z.ZodType<T>, maxBytes?: number): Promise<T> }
export interface KeyRoute<C> { method: "GET" | "POST"; path: string; summary: string; need: "read" | "public"; run: (c: C) => Promise<Response> }
export function keyRoutes<C extends KeyCtx>(kit: Kit<C>): KeyRoute<C>[] {
  const bare = (c: C): boolean => c.caller?.asksOnly === true;
  const mine = async (c: C, id: string): Promise<Row | null> => { const p = person(c), r = p && ID.test(id) ? await c.env.sql.first<Row>("SELECT * FROM key_checks WHERE tenant_id = ? AND id = ? AND asked_by = ?", [p.tenantId, id, p.user]) : null; return r && settled(c.env.sql, r, c.now); };
  /** By one of the two addresses that need no sign-in: whoever has it may look, a limited number of times. */
  // Each of the three has a count of its own: an office behind one address that looks at the meeting's page does not stop the answer.
  const by = async (c: C, col: "answer_id" | "stage_id", what: "stage" | "look" | "answer"): Promise<Row | Response> => {
    const id = c.params[0]!;
    if (!(await withinRate(c.env.sql, `its-me-${what}:${edgeKey(c.req.headers.get("cf-connecting-ip") ?? "unknown")}`, c.now, { windowSec: 60, max: what === "answer" ? 60 : 240 }))) return kit.json(429, { error: "too many requests; wait a minute" });
    const company = ID.test(id) ? await companyIn(c.env.sessionSecret, id) : null;
    const r = company ? await c.env.sql.first<Row>(`SELECT k.* FROM key_checks k JOIN tenants t ON t.id = k.tenant_id AND t.closed_at IS NULL WHERE k.tenant_id = ? AND k.${col} = ?`, [company, id]) : null;
    return r ? settled(c.env.sql, r, c.now) : kit.json(404, GONE);
  };
  return [
    { method: "GET", path: "/v1/its-me", need: "read", summary: "Ask for the key: { people: the colleagues who can be asked (id, name, role; same: another one has that name, and since when this one is here), amount: whether one may be named, asks: this person's own question: one that ended as not_me until they say they saw it, else the open one, or null, asked: who asks this person now, or null, with the page to answer on }. A signed-in person of any role; no key may call it.",
      run: async (c) => {
        const p = person(c); if (!p) return kit.json(404, GONE);
        const open = (who: "asked_by" | "asked_of") => c.env.sql.first<Row>(`SELECT * FROM key_checks WHERE tenant_id = ? AND ${who} = ? AND state = 'open' AND ends_at > ? ORDER BY asked_at DESC LIMIT 1`, [p.tenantId, p.user, c.now.toISOString()]);
        const own = await unseen(c.env.sql, p.tenantId, p.user) ?? await open("asked_by"), of = await open("asked_of");
        return kit.json(200, { people: (await people(c.env.sql, p.tenantId)).filter((x) => x.id !== p.user).map(({ same, since, ...x }) => (same ? { ...x, same, since } : x)), amount: !bare(c), asks: own && await asked(c.env.sql, own, c.now, bare(c)), asked: of && { by: await nameOf(c.env.sql, p.tenantId, of.asked_by), left_ms: left(of, c.now), page: `/key/a/${of.answer_id}` } });
      } },
    { method: "POST", path: "/v1/its-me", need: "read", summary: `Ask a colleague for their key: { person, amount?, currency? }. Answers the two digits to say or show in the call, how long it stands (three minutes), on what the other one was told, the page for the meeting, and for an amount what the records say of it. One question at a time for one person; ${ASKS_BY_ONE} an hour from the same asker, ${ASKS_OF_ONE} from everybody, and ${ASKS_IN_ALL} by one asker in all. It approves and pays nothing. A signed-in person of any role; no key may call it.`,
      run: async (c) => {
        const p = person(c); if (!p) return kit.json(404, GONE);
        const b = await kit.body(c, Ask, 1_000), { sql } = c.env, to = (await people(sql, p.tenantId)).find((x) => x.id === b.person);
        if (!to) return kit.json(404, GONE);
        if (to.id === p.user) return kit.json(400, { error: "you cannot ask yourself", code: "self" });
        const was = await sql.first<Row>("SELECT * FROM key_checks WHERE tenant_id = ? AND asked_of = ? AND state = 'open'", [p.tenantId, to.id]);
        if (was && (await settled(sql, was, c.now)).state === "open") return kit.json(409, { error: "this person is being asked now: wait until that ends", code: "busy" });
        // One's own counts first, so that whoever asks too often takes nobody else's turn.
        if (!(await withinRate(sql, `its-me-all:${p.tenantId}:${p.user}`, c.now, { windowSec: 3_600, max: ASKS_IN_ALL }))) return kit.json(429, { error: "you asked often enough this hour: call a number you already had", code: "often_you" });
        if (!(await withinRate(sql, `its-me:${p.tenantId}:${p.user}:${to.id}`, c.now, { windowSec: 3_600, max: ASKS_BY_ONE })) || !(await withinRate(sql, `its-me-of:${p.tenantId}:${to.id}`, c.now, { windowSec: 3_600, max: ASKS_OF_ONE }))) return kit.json(429, { error: "this person was asked often enough this hour: call a number you already had", code: "often" });
        const db = new TenantDb(sql, p.tenantId), id = randomToken(16), amount = bare(c) ? null : b.amount ?? null;
        const row = { id, answer_id: await addressOf(c.env.sessionSecret, p.tenantId), stage_id: await addressOf(c.env.sessionSecret, p.tenantId), asked_by: p.user, asked_of: to.id, code: twoDigits(), amount, currency: amount ? b.currency : null, asked_at: c.now.toISOString(), ends_at: new Date(c.now.getTime() + KEY_CHECK_MS).toISOString(), tries: 0, state: "open", ended_at: null, why: null, key_made: null, warned: null, seen_at: null, told: "" };
        try { await db.apply([db.insert("key_checks", row), db.insert("security_events", { ...await noticeEvent(sql, p.tenantId, { kind: "key_check.asked", actor: p.user, detail: { person: to.id, check: id } }, c.now) })]); } catch (e) {
          // Two at the same moment: the table takes one.
          if (e instanceof WriteConflict || /UNIQUE/i.test(e instanceof Error ? e.message : "")) return kit.json(409, { error: "this person is being asked now: wait until that ends", code: "busy" });
          throw e;
        }
        const r = { ...row, tenant_id: p.tenantId } as Row, told = await tell(c, r, await nameOf(sql, p.tenantId, p.user));
        if (told.length) await db.change(db.update("key_checks", { id }, { told: told.join(" ") }));
        return kit.json(201, await asked(sql, { ...r, told: told.join(" ") }, c.now, bare(c)));
      } },
    { method: "GET", path: "/v1/its-me/{id}", need: "read", summary: "One's own question: { state: open, here, not_me or none, ... } as POST /v1/its-me answers it. none: nobody answered in time, or the digits were wrong three times; that proves nothing. Anybody else gets 404.", run: async (c) => { const r = await mine(c, c.params[0]!); return r ? kit.json(200, await asked(c.env.sql, r, c.now, bare(c))) : kit.json(404, GONE); } },
    { method: "POST", path: "/v1/its-me/{id}", need: "read", summary: "Of one's own question: { do: back } takes it back while it is open (the other one can still say \"not me\" for a day, and it counts as asked), { do: seen } says that one saw a \"not me\", which GET /v1/its-me answers until then. 409 where there is nothing to take back or to see; anybody else gets 404.", run: async (c) => {
      const r = await mine(c, c.params[0]!); if (!r) return kit.json(404, GONE);
      const b = await kit.body(c, Press, 200), db = new TenantDb(c.env.sql, r.tenant_id);
      if (b.do === "seen") return r.state === "not_me" ? (await db.change(db.update("key_checks", { id: r.id, state: "not_me" }, { seen_at: c.now.toISOString() })), kit.json(200, { state: r.state })) : kit.json(409, { error: "there is no \"not me\" here", code: "not_this" });
      if (!(await endIt(c.env.sql, r, "none", c.now, { why: "back" }))) return kit.json(409, { error: "this ended already", code: "answered" });
      await log(c.env.sql, r.tenant_id, "key_check.none", r.asked_by, { person: r.asked_of, check: r.id, why: "back" }, c.now);
      return kit.json(200, { state: "none" });
    } },
    { method: "GET", path: "/v1/its-me/stage/{id}", need: "public", summary: "What everybody in the meeting may see of one question, by its own address: { state, name (a first name), code while it is open, left_ms, ended_at }. No company, no amount and nobody else's name. Ten minutes after the end only { state: over, ended_at }: how a question ended says nothing in another call.", run: async (c) => {
      const r = await by(c, "stage_id", "stage"); if (r instanceof Response) return r;
      if (r.ended_at && c.now.getTime() - Date.parse(r.ended_at) >= STAGE_MS) return kit.json(200, { state: "over", name: null, code: null, left_ms: 0, ended_at: r.ended_at });
      return kit.json(200, { state: r.state, name: firstName(await nameOf(c.env.sql, r.tenant_id, r.asked_of)), code: r.state === "open" ? r.code : null, left_ms: left(r, c.now), ended_at: r.ended_at, ...(longAgo(r) ? { late: true } : {}) });
    } },
    { method: "GET", path: "/v1/its-me/answer/{id}", need: "public", summary: "What the person who is asked sees, by the address only they were sent: who asks, how long it stands, and the facts that go into what they sign; not_me: whether \"that is not me\" is still heard, which it is for a day after no key came. Never the digits. It answers nothing by itself: that takes their passkey.", run: async (c) => {
      const r = await by(c, "answer_id", "look"); if (r instanceof Response) return r;
      return kit.json(200, { state: r.state, not_me: hearsNotMe(r, c.now), why: r.why, warned: warnedOf(r), by: await nameOf(c.env.sql, r.tenant_id, r.asked_by), name: firstName(await nameOf(c.env.sql, r.tenant_id, r.asked_of)), left_ms: left(r, c.now), ended_at: r.ended_at, sign: { company: r.tenant_id, check: r.id, asked_by: r.asked_by, asked_of: r.asked_of, asked_at: r.asked_at, ends_at: r.ends_at } });
    } },
    { method: "POST", path: "/v1/its-me/answer/{id}", need: "public", summary: "Answer it: { answer: here with the two digits of the call, or not_me; credential_id, assertion }, the asked person's own sign-in passkey over SHA-256(\"purser/its-me/v1\" || SHA-256 of the statement). \"not_me\" tells every owner, the CFO and the asker, answers in warned how far that went, and is heard for a day after no key came. 401 for any other passkey, 409 once it is answered, 410 when its time is over (for \"here\" after three minutes), 422 for other digits than those of the call. It signs nobody in, and approves and pays nothing.", run: async (c) => {
      const r = await by(c, "answer_id", "answer"); if (r instanceof Response) return r;
      const b = await kit.body(c, Answer, 16_000), { sql, origin, rpId } = c.env, no = () => new AuthError(401, "this takes the passkey of the person who is asked");
      c.audit.tenant = r.tenant_id; c.audit.detail = { check: r.id };
      if (!(await withinRate(sql, `its-me-try:${r.id}`, c.now, { windowSec: 600, max: 12 }))) return kit.json(429, { error: "too many requests; wait a minute" });
      if (r.state !== "open" && !(b.answer === "not_me" && hearsNotMe(r, c.now))) return r.state === "none" ? kit.json(410, { error: "the time for this is over", code: "late" }) : kit.json(409, { error: "this was answered already", code: "answered" });
      if ((b.answer === "here") !== (b.code !== "")) return kit.json(400, { error: "the two digits go with \"here\", and only with that" });
      const db = new TenantDb(sql, r.tenant_id), key = await db.one<{ user_id: string; x: string; y: string; counter: number; created_at: string }>("credentials", { credential_id: b.credential_id });
      // Their own, and one they had before they were asked: a key that somebody adds now says nothing about who is in the call.
      if (!key || key.user_id !== r.asked_of || key.created_at >= r.asked_at || !(await people(sql, r.tenant_id)).some((x) => x.id === r.asked_of) || (await isDeactivated(sql, r.tenant_id, r.asked_of))) throw no();
      const statement = keyStatement({ company: r.tenant_id, check: r.id, asked_by: r.asked_by, asked_of: r.asked_of, asked_at: r.asked_at, ends_at: r.ends_at, answer: b.answer, code: b.code });
      const v = await verifyAssertion(b.assertion as AssertionB64, { x: key.x, y: key.y }, { challenge: await itsMeChallengeOf(statement), origin, rpId, lastCounter: key.counter });
      if (!v.ok || !(await db.takeCounter(b.credential_id, v.counter))) throw no();
      c.audit.actor = r.asked_of;
      const proof = { statement, credential_id: b.credential_id, signature: JSON.stringify(b.assertion) }, over = () => kit.json(409, { error: "this was answered already", code: "answered" });
      if (b.answer === "not_me") {
        // In time, or after no key came; also when the one became the other just now.
        if (!(await endIt(sql, r, "not_me", c.now, proof)) && !(await endIt(sql, r, "not_me", c.now, proof, "none"))) return over();
        // As it is now: `why` says how it had ended before this answer, if it had.
        const now = (await sql.first<Row>("SELECT * FROM key_checks WHERE tenant_id = ? AND id = ?", [r.tenant_id, r.id])) ?? r;
        const who = await nameOf(sql, r.tenant_id, r.asked_of), asks = await nameOf(sql, r.tenant_id, r.asked_by);
        const out = await tellEveryOwner(c.env, r.tenant_id, { kind: "key_check.not_me", actor: r.asked_of, hook: "security.key_check_not_me", deciders: true, detail: { person: r.asked_by, check: r.id },
          say: `${who} says: that is not me. ${asks} was in a call with somebody who claimed to be ${who}, and asked for the key at ${r.asked_at.slice(0, 16).replace("T", " ")} UTC.${now.why === "back" ? ` ${asks} took the question back before this answer: perhaps the wrong person was asked.` : ""}\n\nWhat to do now: call ${asks} on a number you already had. Pay nothing that was asked for in that call, and look in Purser whether anything waits that nobody here knows.\nThis question paid nothing. An owner or the CFO can stop all payments in Purser, in Settings.\n\nThis notice approves nothing and carries no link.` }, c.now);
        // Only what went out is said to have gone: to the others who decide here, and to whoever asked.
        const went = new Set(out.emails.filter((x) => x.status === "sent").map((x) => x.owner)), others = out.owners.filter((x) => x !== r.asked_of && x !== r.asked_by), n = others.filter((x) => went.has(x)).length;
        const warned: Warned = { owners: !others.length ? "nobody" : n === others.length ? "all" : n ? "some" : "none", asker: await tellAsker(c, now, who, went.has(r.asked_by)) };
        await db.change(db.update("key_checks", { id: r.id }, { warned: `${warned.owners}${warned.asker ? " asker" : ""}` }));
        return kit.json(200, { state: "not_me", why: now.why, warned });
      }
      if (b.code !== r.code) {
        // The signature was theirs, and the digits were not those of the call. Counted in one write, so that several at once are not one.
        const n = (await sql.run("UPDATE key_checks SET tries = tries + 1 WHERE tenant_id = ? AND id = ? AND state = 'open'", [r.tenant_id, r.id])).changes, tries = (await sql.first<{ tries: number }>("SELECT tries FROM key_checks WHERE tenant_id = ? AND id = ?", [r.tenant_id, r.id]))?.tries ?? KEY_TRIES;
        if (n && tries >= KEY_TRIES && await endIt(sql, r, "none", c.now, { why: "digits" })) await log(sql, r.tenant_id, "key_check.none", r.asked_of, { person: r.asked_of, check: r.id, why: "digits" }, c.now);
        return kit.json(422, { error: "those are not the digits of this call", code: "digits", left: Math.max(0, KEY_TRIES - tries) });
      }
      if (!(await endIt(sql, r, "here", c.now, { ...proof, key_made: key.created_at }))) return over();
      await log(sql, r.tenant_id, "key_check.here", r.asked_of, { person: r.asked_by, check: r.id }, c.now);
      return kit.json(200, { state: "here" });
    } },
  ];
}
