// Push notifications for a supplier's agent (A2A 1.0 3.1.7 to 3.1.10, 4.3 and 13.2; tasks/pushNotificationConfig/* in 0.3).
// A nudge, no news: it names the task and says nothing of how it stands (its state is "unspecified"), so an address that
// leaks learns nothing, and the agent asks GetTask with its key. It goes out when the state its supplier may see changes:
// never when an invoice is held, cleared or sent to the CFO.
//
// An address is called only when
//   - an owner of the company added its host to the company's own list (./pushHosts.ts says why), asked again before each call.
//   - it is https, port 443, a public name (../egress.ts), and every address that name resolves to is public, asked again
//     before each call; a redirect is never followed.
//   - it proved that it wants this: it answered a challenge with an HMAC under the token its agent chose. An address
//     that cannot is told to nobody: every such refusal is the same sentence, so this is no way to probe a network.
// The token is the signing key and never travels: each call carries x-purser-signature, as the company's own webhook does
// (../monitor.ts). A failed call is tried again later and later, and the address is off after PUSH_OFF_AFTER in a row.
import { z } from "zod";
import { liveKey, supplierOfA2aKey, withinRate } from "../auth.js";
import { randomToken, sha256Hex } from "../crypto.js";
import { egressProblem } from "../egress.js";
import type { EngineApi } from "../engine/api.js";
import { logEvent } from "../log.js";
import type { Outbound } from "../monitor.js";
import { FieldKeyMissing, openFieldOrNull, sealField } from "../sealedFields.js";
import type { Sql } from "../store.js";
import { TenantDb } from "../tenant.js";
import { hostListed } from "./pushHosts.js";
import { A2aFault, type Supplier } from "./serve.js";
import { seen, type PartCtx, type SeenState, type SeenTask, type TaskRow } from "./tasks.js";
import { askedVersion, V1_ERRORS, type A2aVersion } from "./v1.js";

/** Live addresses a key may hold; addresses it may offer an hour; failures in a row before one is off. */
export const PUSH_PER_KEY = 20;
export const PUSH_OFF_AFTER = 8;
const OFFERS_PER_HOUR = 10;
const TIMEOUT_MS = 10_000;
const MAX_ANSWER = 2_000;
const FIRST_WAIT_MS = 5 * 60_000, LONGEST_WAIT_MS = 12 * 3_600_000;
/** In one run: configs looked at a company, calls at once, and how long until no new company is begun. */
const PER_RUN = 200, AT_ONCE = 8, RUN_MS = 60_000;
const KEEP_OFF_MS = 30 * 86_400_000;

type Obj = Record<string, unknown>;
export interface PushCtx extends PartCtx { env: PartCtx["env"] & { outbound?: Outbound } }
interface Config { id: string; given_id: string; version: A2aVersion; counterparty: string; key_id: string; task_id: string; url: string; secret: string; state: "live" | "off"; told_state: string; failures: number; next_at: string; created_at: string }
interface Secret { token: string; bearer?: string }
const TERMINAL: ReadonlySet<SeenState> = new Set(["completed", "rejected", "failed"]);

// --- Addresses ------------------------------------------------------------------------------------------------------

const V4_NOT_PUBLIC: readonly [number, number][] = ([["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3]] as const).map(([a, bits]) => [v4(a)!, bits]);
function v4(a: string): number | null {
  const p = a.split(".");
  if (p.length !== 4 || !p.every((x) => /^(?:0|[1-9]\d{0,2})$/.test(x) && Number(x) < 256)) return null;
  return p.reduce((n, x) => n * 256 + Number(x), 0);
}
function v6(a: string): number[] | null {
  if (!/^[0-9a-f:]{2,39}$/i.test(a)) return null;
  const halves = a.split("::");
  if (halves.length > 2) return null;
  const read = (h: string) => (h === "" ? [] : h.split(":"));
  const [head, tail] = [read(halves[0]!), read(halves[1] ?? "")];
  const gap = 8 - head.length - tail.length;
  if (halves.length === 2 ? gap < 1 : gap !== 0) return null;
  const all = [...head, ...Array<string>(halves.length === 2 ? gap : 0).fill("0"), ...tail];
  return all.every((x) => /^[0-9a-f]{1,4}$/i.test(x)) ? all.map((x) => parseInt(x, 16)) : null;
}
/** Whether an address as DNS gives it is a public one: of IPv6 only global unicast, without what maps, tunnels or documents. */
export function publicAddress(a: string): boolean {
  const n = v4(a);
  if (n !== null) return !V4_NOT_PUBLIC.some(([net, bits]) => Math.floor(n / 2 ** (32 - bits)) === Math.floor(net / 2 ** (32 - bits)));
  const g = v6(a);
  if (!g) return false;
  const [x, y] = [g[0]!, g[1]!];
  return x >= 0x2000 && x < 0x4000 && !(x === 0x2001 && (y < 0x200 || y === 0xdb8)) && x !== 0x2002 && !(x === 0x3fff && y < 0x1000);
}

const Dns = z.object({ Status: z.number().int(), Answer: z.array(z.object({ type: z.number().int(), data: z.string().max(4_000) })).max(200).optional() });
/** Whether every address this name has now is public. DNS over HTTPS: a Worker has no resolver of its own to ask. */
async function resolvesPublic(host: string, out: Outbound): Promise<boolean> {
  const ask = async (type: "A" | "AAAA"): Promise<string[] | null> => {
    const r = await out(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`, { method: "GET", headers: { accept: "application/dns-json" }, redirect: "manual", signal: AbortSignal.timeout(5_000) });
    const d = r.status === 200 ? Dns.safeParse(JSON.parse(await capped(r, 100_000) ?? "null")) : null;
    return d?.success && d.data.Status === 0 ? (d.data.Answer ?? []).filter((x) => x.type === (type === "A" ? 1 : 28)).map((x) => x.data) : null;
  };
  try {
    const [a, aaaa] = await Promise.all([ask("A"), ask("AAAA")]);
    return a !== null && aaaa !== null && a.length + aaaa.length > 0 && [...a, ...aaaa].every(publicAddress);
  } catch { return false; }
}

/** An answer's text, or null when it is longer than this: never more than that is read. */
async function capped(r: Response, max: number): Promise<string | null> {
  const reader = r.body?.getReader();
  if (!reader) return "";
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > max) { await reader.cancel().catch(() => undefined); return null; }
    parts.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(parts));
}

async function hmacHex(key: string, message: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return Buffer.from(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(message))).toString("hex");
}

/** One signed POST to a supplier's address, checked first; null when it may not be called or did not answer. */
async function call(url: string, secret: Secret, body: string, type: string, out: Outbound, origin: string | null, now: Date): Promise<Response | null> {
  const host = ((): string | null => { try { return new URL(url).hostname.toLowerCase(); } catch { return null; } })();
  if (host === null || egressProblem(url) !== null || host === origin || !(await resolvesPublic(host, out))) return null;
  const t = Math.floor(now.getTime() / 1000);
  try {
    return await out(url, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS), body, headers: {
      "content-type": type, "user-agent": "PurserCloud-A2A/1", "x-purser-signature": `t=${t},v1=${await hmacHex(secret.token, `${t}.${body}`)}`, ...(secret.bearer ? { authorization: `Bearer ${secret.bearer}` } : {}),
    } });
  } catch { return null; }
}
const took = (r: Response | null): r is Response & { ok: true } => r !== null && r.status >= 200 && r.status < 300;

/** The challenge: a random text, answered { "response": HMAC-SHA256(token, "challenge.<text>") in hex }. */
async function answersChallenge(url: string, secret: Secret, out: Outbound, origin: string, now: Date): Promise<boolean> {
  const challenge = randomToken(32);
  const r = await call(url, secret, JSON.stringify({ type: "challenge", challenge }), "application/json", out, origin, now);
  if (!took(r)) { await r?.body?.cancel().catch(() => undefined); return false; }
  try {
    const p = z.object({ response: z.string().max(200) }).safeParse(JSON.parse(await capped(r, MAX_ANSWER) ?? "null"));
    return p.success && p.data.response === await hmacHex(secret.token, `challenge.${challenge}`);
  } catch { return false; }
}

// --- The four methods, in 0.3's words -------------------------------------------------------------------------------

const TASK = z.string().regex(/^tsk_[0-9a-f]{32}$/);
const ID = z.string().regex(/^[A-Za-z0-9._:-]{1,64}$/);
/** Characters a header may carry as they are: no space, no line break. */
const visible = (min: number, max: number) => z.string().min(min).max(max).regex(/^[\x21-\x7e]+$/);
const NOT_TAKEN_URL = "the address was not taken: it must be https on port 443 at a host the company has added for you (ask your contact there), resolve only to public addresses, not redirect, and answer the challenge with an HMAC under your token";
const SetIn = z.object({
  taskId: TASK,
  pushNotificationConfig: z.object({
    // As typed it reads one way only: plain visible characters, no backslash, nothing before the host.
    url: z.string().max(500).regex(/^https:\/\/[a-z0-9][a-z0-9.:-]*(?:[/?#][\x21-\x5b\x5d-\x7e]*)?$/i, NOT_TAKEN_URL), token: visible(32, 200), id: ID.optional(),
    authentication: z.object({ schemes: z.array(z.string().regex(/^bearer$/i)).length(1), credentials: visible(1, 1_000) }).strict().optional(),
  }).strict(),
}).strict();
const RefIn = z.object({ id: TASK, pushNotificationConfigId: ID.optional() }).strict();

const badParams = (m: string) => new A2aFault(V1_ERRORS.invalidParams, "invalid_params", m);
const noTask = () => new A2aFault(V1_ERRORS.taskNotFound, "task_not_found", "no such task for this key");

async function ownRow(c: PushCtx, who: Supplier, id: string): Promise<TaskRow> {
  const row = await c.db!.one<TaskRow>("a2a_tasks", { id, counterparty: who.binding });
  if (!row) throw noTask();
  return row;
}
const shown = (x: { task_id: string; given_id: string; url: string }): Obj => ({ taskId: x.task_id, pushNotificationConfig: { id: x.given_id, url: x.url } });

async function setConfig(c: PushCtx, who: Supplier, params: unknown): Promise<Obj> {
  const p = SetIn.safeParse(params);
  if (!p.success) throw badParams("a push config takes url, token (yours, 32 to 200 visible characters: it signs each call and is never sent), and optionally id and authentication { scheme: Bearer, credentials }");
  const { taskId, pushNotificationConfig: q } = p.data, db = c.db!, out = c.env.outbound, origin = new URL(c.env.origin).hostname;
  const row = await ownRow(c, who, taskId);
  const engine = c.env.engine?.(who.tenantId);
  const now = (await seen(db, [row], engine ? await engine.invoices() : [], c.now))[0]!;
  if (TERMINAL.has(now.state)) throw new A2aFault(V1_ERRORS.unsupportedOperation, "task_finished", "this task is finished; it will not change again");
  if (egressProblem(q.url) !== null || new URL(q.url).hostname.toLowerCase() === origin) throw badParams(NOT_TAKEN_URL);
  // The supplier's own names for its configs live under its supplier and task: one name never meets another supplier's.
  const givenId = q.id ?? `push_${randomToken(12).replace(/[^A-Za-z0-9]/g, "x")}`;
  const id = `psh_${(await sha256Hex(`${who.binding}\u0000${taskId}\u0000${givenId}`)).slice(0, 32)}`;
  const had = await db.one<Config>("a2a_push_configs", { id });
  const tooMany = () => badParams(`at most ${PUSH_PER_KEY} live push configs a key: delete one first`);
  if (had?.state !== "live" && (await db.count("a2a_push_configs", { key_id: who.keyId, state: "live" })) >= PUSH_PER_KEY) throw tooMany();
  if (!(await withinRate(c.env.sql, `a2a-push-set:${who.tenantId}:${who.keyId}`, c.now, { windowSec: 3600, max: OFFERS_PER_HOUR }))) throw new A2aFault(V1_ERRORS.invalidRequest, "rate_limited", `at most ${OFFERS_PER_HOUR} addresses an hour`);
  // After the caps, so a guess at a host costs what any other address does, and is answered in the same words.
  if (!(await hostListed(db, new URL(q.url).hostname.toLowerCase()))) throw badParams(NOT_TAKEN_URL);
  const secret: Secret = { token: q.token, ...(q.authentication ? { bearer: q.authentication.credentials } : {}) };
  if (!out || !(await answersChallenge(q.url, secret, out, origin, c.now))) throw badParams(NOT_TAKEN_URL);

  const at = c.now.toISOString(), v = askedVersion(c.req);
  let sealed: string;
  try { sealed = await sealField("a2a_push_configs", who.tenantId, id, JSON.stringify(secret)); } catch (e) {
    if (e instanceof FieldKeyMissing) throw new A2aFault(V1_ERRORS.pushNotSupported, "push_not_supported", "push notifications cannot be kept safely here right now; ask with GetTask");
    throw e;
  }
  const config = { given_id: givenId, version: v.ok ? v.version : "0.3", key_id: who.keyId, url: q.url, secret: sealed, state: "live", told_state: now.state, failures: 0, next_at: at, created_at: at, last_attempt_at: null, last_status: null, off_reason: null };
  if (had?.state === "live") await db.apply([db.update("a2a_push_configs", { id }, config)]);
  else {
    // The cap holds in the write itself: of two asked at once, the one past it writes nothing.
    if (had) await db.apply([db.delete("a2a_push_configs", { id, state: "off" })]);
    const s = db.insert("a2a_push_configs", { id, counterparty: who.binding, task_id: taskId, ...config });
    const n = await db.change({ sql: s.sql.replace(/^INSERT(.*) VALUES \((.*)\)$/s, "INSERT OR IGNORE$1 SELECT $2 WHERE (SELECT COUNT(*) FROM a2a_push_configs WHERE tenant_id = ? AND key_id = ? AND state = 'live') < ?"), params: [...s.params, who.tenantId, who.keyId, PUSH_PER_KEY] });
    if (n !== 1) throw tooMany();
  }
  return shown({ task_id: taskId, given_id: givenId, url: q.url });
}

/** The live configs of one of the supplier's own tasks. */
async function configsOf(c: PushCtx, who: Supplier, params: unknown): Promise<{ rows: Config[]; name: string | undefined }> {
  const p = RefIn.safeParse(params);
  if (!p.success) throw badParams("a push config is named by its task's id and its own");
  await ownRow(c, who, p.data.id);
  const rows = await c.db!.select<Config>("a2a_push_configs", { counterparty: who.binding, task_id: p.data.id, state: "live" }, { order: ["created_at", "id"], limit: 100 });
  return { rows, name: p.data.pushNotificationConfigId };
}

/** The methods, for ./serve.ts's parts. What they give back never holds the token or the credentials. */
export function pushMethods<C extends PushCtx>(): Record<string, (c: C, who: Supplier, params: unknown) => Promise<unknown>> {
  return {
    "tasks/pushNotificationConfig/set": setConfig,
    "tasks/pushNotificationConfig/get": async (c, who, params) => {
      const { rows, name } = await configsOf(c, who, params);
      const x = name === undefined ? rows[0] : rows.find((r) => r.given_id === name);
      if (!x) throw new A2aFault(V1_ERRORS.taskNotFound, "config_not_found", "no such push config for this task: one that failed too often is off, set it again");
      return shown(x);
    },
    "tasks/pushNotificationConfig/list": async (c, who, params) => (await configsOf(c, who, params)).rows.map(shown),
    // 3.1.10: again is no error.
    "tasks/pushNotificationConfig/delete": async (c, who, params) => {
      const { rows, name } = await configsOf(c, who, params);
      const x = rows.find((r) => r.given_id === name);
      if (x) await c.db!.apply([c.db!.delete("a2a_push_configs", { id: x.id, counterparty: who.binding })]);
      return null;
    },
  };
}

// --- The nudges, on the cron ----------------------------------------------------------------------------------------

/** The body: 1.0's StreamResponse (4.3.3), or 0.3's Task. The state is the protocol's own "unspecified": ask with GetTask. */
export function nudgeBody(version: A2aVersion, taskId: string): Obj {
  const contextId = `ctx_${taskId.slice(4)}`;
  return version === "1.0" ? { statusUpdate: { taskId, contextId, status: { state: "TASK_STATE_UNSPECIFIED" } } } : { kind: "task", id: taskId, contextId, status: { state: "unknown" } };
}

export interface PushEnv { sql: Sql; engine?: (tenantId: string) => EngineApi; outbound?: Outbound }
/** One run: every live config whose task changed for its supplier since it was last told is nudged once. Never throws. */
export async function runA2aPushes(env: PushEnv, now: Date): Promise<{ companies: number; sent: number; failed: number }> {
  const total = { companies: 0, sent: 0, failed: 0 }, began = Date.now();
  if (!env.engine || !env.outbound) return total;
  // The one query across companies: which have a config due, the longest waiting first. Every query after it names its company.
  const due = await env.sql.all<{ tenant_id: string }>("SELECT tenant_id FROM a2a_push_configs WHERE state = 'live' AND next_at <= ? GROUP BY tenant_id ORDER BY MIN(next_at) LIMIT 500", [now.toISOString()]);
  for (const { tenant_id } of due) {
    if (Date.now() - began > RUN_MS) break;
    total.companies++;
    try {
      const r = await runCompany(env.sql, env.engine(tenant_id), env.outbound, tenant_id, now, began + RUN_MS);
      total.sent += r.sent; total.failed += r.failed;
    } catch (e) {
      logEvent("error", "a2a_push_failed", { tenant: tenant_id, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
      // Behind the others for a while: a company that cannot be asked does not hold up the rest.
      await env.sql.run("UPDATE a2a_push_configs SET next_at = ? WHERE tenant_id = ? AND state = 'live' AND next_at <= ?", [new Date(now.getTime() + FIRST_WAIT_MS).toISOString(), tenant_id, now.toISOString()]).catch(() => undefined);
    }
  }
  return total;
}

async function runCompany(sql: Sql, engine: EngineApi, out: Outbound, tenantId: string, now: Date, until: number): Promise<{ sent: number; failed: number }> {
  const db = new TenantDb(sql, tenantId), at = now.toISOString();
  const old = await db.select<{ id: string }>("a2a_push_configs", { state: "off", created_at: { op: "<", v: new Date(now.getTime() - KEEP_OFF_MS).toISOString() } }, { limit: PER_RUN });
  if (old.length) await db.apply(old.map((x) => db.delete("a2a_push_configs", { id: x.id, state: "off" })));
  const configs = await db.select<Config>("a2a_push_configs", { state: "live", next_at: { op: "<=", v: at } }, { order: ["next_at", "id"], limit: PER_RUN });
  const tasks = new Map<string, SeenTask>();
  const ids = [...new Set(configs.map((x) => x.task_id))], invoices = await engine.invoices();
  for (let i = 0; i < ids.length; i += 80) for (const t of await seen(db, await db.select<TaskRow>("a2a_tasks", { id: { in: ids.slice(i, i + 80) } }), invoices, now)) tasks.set(t.row.id, t);

  const count = { sent: 0, failed: 0 };
  const one = async (x: Config): Promise<void> => {
    const state = tasks.get(x.task_id)?.state;
    // Taken by this run before anything is sent: another run at the same time finds it taken, or not due.
    const wait = Math.min(LONGEST_WAIT_MS, FIRST_WAIT_MS * 2 ** x.failures), changed = state !== undefined && state !== x.told_state;
    const mine = { id: x.id, state: "live", next_at: x.next_at, secret: x.secret };
    if ((await db.change(db.update("a2a_push_configs", mine, { next_at: changed ? new Date(now.getTime() + wait).toISOString() : at }))) !== 1 || !changed) return;
    const secret = (await hostListed(db, new URL(x.url).hostname.toLowerCase())) ? await secretOf(sql, tenantId, x, now) : "the company took its host off the list";
    if (typeof secret === "string") { await db.change(db.update("a2a_push_configs", { id: x.id, secret: x.secret }, { state: "off", off_reason: secret })); return; }
    const r = await call(x.url, secret, JSON.stringify(nudgeBody(x.version, x.task_id)), x.version === "1.0" ? "application/a2a+json" : "application/json", out, null, now);
    await r?.body?.cancel().catch(() => undefined);
    const still = { id: x.id, secret: x.secret };
    if (took(r)) {
      count.sent++;
      // 3.1.7: a config lasts until its task is finished.
      await db.change(TERMINAL.has(state) ? db.delete("a2a_push_configs", still) : db.update("a2a_push_configs", still, { told_state: state, failures: 0, next_at: at, last_attempt_at: at, last_status: r.status }));
      return;
    }
    count.failed++;
    const failures = x.failures + 1, off = failures >= PUSH_OFF_AFTER;
    await db.change(db.update("a2a_push_configs", still, { failures, last_attempt_at: at, last_status: r?.status ?? 0, ...(off ? { state: "off", off_reason: "failed too often" } : {}) }));
    logEvent("warn", "a2a_push_delivery", { tenant: tenantId, config: x.id, status: r?.status ?? 0, failures, ...(off ? { off: true } : {}) });
  };
  for (let i = 0; i < configs.length && Date.now() < until; i += AT_ONCE) await Promise.all(configs.slice(i, i + AT_ONCE).map(one));
  return count;
}

/** The config's secret, or why it is used no more: its key no longer speaks for its supplier, or it does not open. */
async function secretOf(sql: Sql, tenantId: string, x: Config, now: Date): Promise<Secret | string> {
  try {
    const k = await liveKey(sql, x.key_id, null, now);
    if (k.tenantId !== tenantId || supplierOfA2aKey(k.purpose) !== x.counterparty) return "its key is another's";
  } catch { return "its key no longer works"; }
  const text = await openFieldOrNull("a2a_push_configs", tenantId, x.id, x.secret, sql);
  return text === null ? "its secret does not open" : JSON.parse(text) as Secret;
}
