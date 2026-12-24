// The hosts a supplier's agent may be nudged at (./push.ts): a list each company keeps. A Worker cannot pin a connection to an
// address it looked up and still have the certificate checked against the host's name (Cloudflare's documentation of TCP
// sockets, startTls({ expectedServerHostname }): not supported; fetch takes no address). So a name is not trusted for what
// it resolved to a moment ago: Purser calls only a host that an owner of the company added here.
//
// Exact names, never a pattern. An owner, signed in, with a fresh passkey assertion adds and removes; each route checks
// that itself, whatever the router's lists (../stepUp.ts) say. Taking one off stops the nudges to it at the next run.
import { z } from "zod";
import { randomToken } from "../crypto.js";
import { egressProblem } from "../egress.js";
import type { Caller } from "../auth.js";
import { freshPasskey } from "../stepUp.js";
import type { Stmt, TenantDb } from "../tenant.js";
import type { FrontCtx } from "./serve.js";

/** Hosts one company may hold. */
export const PUSH_HOSTS_MAX = 50;
type Obj = Record<string, unknown>;
interface HostRow { host: string; added_by: string; added_at: string }
export interface PushHostCtx extends FrontCtx { params: string[]; env: FrontCtx["env"] & { sessionSecret: string } }
interface HostKit<C> { json(status: number, body: unknown): Response; body<T>(c: C, schema: z.ZodType<T>, max?: number): Promise<T> }
interface HostRoute<C> { method: "GET" | "POST" | "DELETE"; path: string; summary: string; need: "admin"; run: (c: C) => Promise<Response> }

/** As long as the router reads back from a path (../app.ts match): what is added can be taken off. */
const HOST_CHARS = 120;
const HostIn = z.object({ host: z.string().min(4).max(HOST_CHARS) }).strict();
/** What adding one takes, for the OpenAPI document (../app.ts BODIES). */
export const PUSH_HOST_BODIES: Record<string, z.ZodType> = { "POST /v1/a2a/push-hosts": HostIn };

/** Whether this company added this host (as the URL parser gives it, in lower case). */
export const hostListed = async (db: TenantDb, host: string): Promise<boolean> => (await db.one("a2a_push_hosts", { host })) !== null;

/** The name as it is kept, or null when it is not one exact public host name, or Purser's own. */
function hostName(raw: string, origin: string): string | null {
  const host = raw.toLowerCase(), own = new URL(origin).hostname.toLowerCase();
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host) || egressProblem(`https://${host}/`) !== null || new URL(`https://${host}/`).hostname !== host) return null;
  return host === own || host.endsWith(`.${own}`) ? null : host;
}
/** The signed-in owner behind a change, with a passkey assertion of the last five minutes; never a key or an agent. */
async function owner(c: PushHostCtx): Promise<Caller | null> {
  const w = c.caller;
  return w?.kind === "session" && w.user && !w.via && w.role === "owner" && (await freshPasskey(c.env.sessionSecret, c.req, w, c.now, { signIn: false })) ? w : null;
}
/** Room for one more, and not there yet. */
const ROOM = "(SELECT COUNT(*) FROM a2a_push_hosts WHERE tenant_id = ?) < ? AND NOT EXISTS (SELECT 1 FROM a2a_push_hosts h WHERE h.tenant_id = ? AND h.host = ?)";
const event = (db: TenantDb, now: Date, kind: string, by: string, host: string): Stmt => db.insert("security_events", { id: `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, at: now.toISOString(), kind, actor: by, detail_json: JSON.stringify({ host }) });

export function pushHostRoutes<C extends PushHostCtx>(kit: HostKit<C>): HostRoute<C>[] {
  const refused = () => kit.json(403, { error: "an owner changes this list, signed in and with a fresh passkey check; a key or an agent cannot", code: "owner_only" });
  return [
    { method: "GET", path: "/v1/a2a/push-hosts", need: "admin", summary: "The hosts a supplier's agent may ask to be nudged at (a signed-in owner): { items: [{ host, added_by, added_at }], max }. Purser calls no other host for a supplier.", run: async (c) => {
      if (c.caller?.kind !== "session" || c.caller.role !== "owner") return kit.json(403, { error: "this list is for a signed-in owner of the company", code: "owner_only" });
      return kit.json(200, { items: await c.db!.select<HostRow>("a2a_push_hosts", {}, { order: ["host"], limit: PUSH_HOSTS_MAX }) as unknown as Obj[], max: PUSH_HOSTS_MAX });
    } },
    { method: "POST", path: "/v1/a2a/push-hosts", need: "admin", summary: `Adds a host a supplier's agent may be nudged at (an owner, signed in, with a fresh passkey assertion; never a key): { host (one exact public name, such as agent.supplier.com; no pattern, port or path) }. At most ${PUSH_HOSTS_MAX}. The address there must still answer the challenge.`, run: async (c) => {
      const who = await owner(c);
      if (!who) return refused();
      const db = c.db!, host = hostName((await kit.body(c, HostIn, 1_000)).host, c.env.origin);
      if (host === null) return kit.json(400, { error: "host: one exact public host name, such as agent.supplier.com; not an address, a local name, a pattern, or Purser's own", code: "invalid_host" });
      if (await hostListed(db, host)) return kit.json(200, { host });
      // The cap holds in the writes themselves, and the change and its record are one transaction.
      const add = db.insert("a2a_push_hosts", { host, added_by: who.user!, added_at: c.now.toISOString() });
      await db.apply([event(db, c.now, "a2a.push_host_added", who.user!, host), add].map((s) => ({ sql: s.sql.replace(/^INSERT(.*) VALUES \((.*)\)$/s, `INSERT$1 SELECT $2 WHERE ${ROOM}`), params: [...s.params, db.tenantId, PUSH_HOSTS_MAX, db.tenantId, host] })));
      if (!(await hostListed(db, host))) return kit.json(409, { error: `at most ${PUSH_HOSTS_MAX} hosts: remove one first`, code: "too_many" });
      return kit.json(200, { host });
    } },
    { method: "DELETE", path: "/v1/a2a/push-hosts/{host}", need: "admin", summary: "Takes a host off the list (an owner, signed in, with a fresh passkey assertion; never a key): nothing is sent to it any more.", run: async (c) => {
      const who = await owner(c);
      if (!who) return refused();
      const db = c.db!, host = (c.params[0] ?? "").toLowerCase();
      if (!(await hostListed(db, host))) return kit.json(404, { error: "no such host on this list", code: "not_found" });
      const gone = event(db, c.now, "a2a.push_host_removed", who.user!, host);
      // Two at once: the one that takes it off is the one on record.
      await db.apply([{ sql: gone.sql.replace(/^INSERT(.*) VALUES \((.*)\)$/s, "INSERT$1 SELECT $2 WHERE EXISTS (SELECT 1 FROM a2a_push_hosts WHERE tenant_id = ? AND host = ?)"), params: [...gone.params, db.tenantId, host] }, db.delete("a2a_push_hosts", { host })]);
      return kit.json(200, { host, removed: true });
    } },
  ];
}
