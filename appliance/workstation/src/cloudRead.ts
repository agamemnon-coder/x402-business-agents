/**
 * Purser Cloud as this laptop reads it (X-591-119): its MCP server's reading tools, with the sealed device key, which
 * can read and never approve. Two things hold that, on two sides: Purser Cloud gives the key the reading tools only
 * (cloud/src/auth.ts DEVICE_READ_PREFIX), and this laptop asks for the key's own list of tools before it uses it. A key
 * whose list has one tool that is not marked read only (a token that may propose, for one) is not used at all.
 *
 * An answer that is an error, or that is not what the tool answers, throws: it is never handed on as "nothing". The
 * money agents' decisions keep their last good answer with the time it was read, and `stale` is true as soon as a newer
 * read failed or the answer grew old, so the page never shows an old decision as the newest.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import type { Http } from "./claude.js";
import type { ConnectorHealth } from "./connectorHealth.js";

const Rpc = z.object({ result: z.unknown().optional(), error: z.object({ message: z.string().max(2000).catch("") }).optional() });
const Tools = z.object({ tools: z.array(z.object({ name: z.string().max(120), annotations: z.object({ readOnlyHint: z.boolean().optional(), destructiveHint: z.boolean().optional() }).optional() })).max(200), nextCursor: z.string().min(1).max(200).optional() });
const Called = z.object({ isError: z.boolean().optional(), structuredContent: z.unknown().optional(), content: z.array(z.object({ type: z.string(), text: z.string().optional() })).max(50).optional() });
const Decisions = z.object({ items: z.array(z.object({ at: z.string().max(40), who: z.string().max(80), text: z.string().max(400), by: z.enum(["agent", "cfo", "code", "rail"]) })).max(100) });
export type Decision = z.infer<typeof Decisions>["items"][number];

/** A key that names a write: the tools whose own mark does not say read only. Empty when the key only reads. */
export const writesOf = (list: z.infer<typeof Tools>["tools"]): string[] => list.filter((t) => t.annotations?.readOnlyHint !== true || t.annotations.destructiveHint === true).map((t) => t.name);

export const TOO_WIDE = "the sealed key can do more than read, so this laptop does not use it: make a read-only key for this laptop in Purser Cloud";
const CHECK_MS = 60 * 60_000;

export interface DecisionsView { items: Decision[]; read_at: string | null; stale: boolean; line: string }

export function cloudReader(o: { http: Http; host: () => string | null; token: () => string | null; health: Pick<ConnectorHealth, "note" | "usable">; now: () => number }) {
  let checked: { key: string; at: number } | null = null, checking: { key: string; done: Promise<void> } | null = null;
  let last: { items: Decision[]; at: number; key: string } | null = null;
  async function rpc(host: string, token: string, method: string, params: unknown): Promise<unknown> {
    const r = await o.http({ method: "POST", url: `https://${host}/mcp`, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    if (r.status === 401) throw new Error("Purser Cloud refused this laptop's key: it was revoked or it ended");
    if (r.status !== 200) throw new Error(`Purser Cloud answered HTTP ${r.status}`);
    const p = Rpc.safeParse((() => { try { return JSON.parse(r.body) as unknown; } catch { return null; } })());
    if (!p.success || (p.data.result === undefined && !p.data.error)) { o.health.note("cloud", "unreadable"); throw new Error("Purser Cloud's answer could not be read"); }
    if (p.data.error) { o.health.note("cloud", "unreadable"); throw new Error("Purser Cloud answered with an error"); }
    return p.data.result;
  }
  async function check(host: string, token: string, key: string): Promise<void> {
    // Every page of the list, not only the first: a tool that writes can stand on the last one.
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const t = Tools.safeParse(await rpc(host, token, "tools/list", cursor ? { cursor } : {}));
      if (!t.success) break;
      if (writesOf(t.data.tools).length) { checked = null; o.health.note("cloud", "too_wide"); throw new Error(TOO_WIDE); }
      cursor = t.data.nextCursor;
      if (!cursor) { checked = { key, at: o.now() }; return; }
    }
    checked = null; o.health.note("cloud", "unreadable"); throw new Error("Purser Cloud's answer could not be read");
  }
  /** The host and the key, after the key's own list of tools was read: only reading tools, or it is not used. */
  async function ready(): Promise<{ host: string; token: string; key: string }> {
    const host = o.host(), token = o.token();
    if (!host) throw new Error("no Purser Cloud host is set (Welcome, step 1)");
    if (!token) throw new Error("no Purser Cloud key is sealed (Settings, Purser Cloud)");
    const key = createHash("sha256").update(`${host}\n${token}`).digest("hex"), now = o.now();
    if (checked?.key !== key || now < checked.at || now - checked.at > CHECK_MS) {
      // Asked once for the several reads one page makes together.
      if (checking?.key !== key) checking = { key, done: check(host, token, key).finally(() => { checking = null; }) };
      await checking.done;
    }
    return { host, token, key };
  }
  async function call(tool: string): Promise<unknown> {
    const { host, token } = await ready();
    const c = Called.safeParse(await rpc(host, token, "tools/call", { name: tool, arguments: {} }));
    const value = !c.success || c.data.isError ? undefined : c.data.structuredContent ?? (() => { try { return JSON.parse(c.data.content?.find((x) => x.type === "text")?.text ?? "") as unknown; } catch { return undefined; } })();
    if (value === undefined || value === null) { o.health.note("cloud", "unreadable"); throw new Error("Purser Cloud's answer could not be read"); }
    return value;
  }
  /** One read of the /v1 API that the laptop's key may make (cloud/src/auth.ts DEVICE_READ_ROUTES). */
  async function get(path: string): Promise<unknown> {
    const { host, token } = await ready();
    const r = await o.http({ method: "GET", url: `https://${host}${path}`, headers: { authorization: `Bearer ${token}`, accept: "application/json" } });
    const payment = path.startsWith("/v1/engine/proposals/");
    if (r.status === 404) throw new Error(payment ? "Purser Cloud has no such payment request" : "Purser Cloud does not check laptops for this company");
    if (r.status === 403) throw new Error(payment ? "this laptop's key may not read these; look at them on the phone, or make a new key for this laptop in Purser Cloud" : "this laptop's key may not read this; make a new key for this laptop in Purser Cloud");
    if (r.status !== 200) throw new Error(r.status === 401 ? "Purser Cloud refused this laptop's key: it was revoked or it ended" : `Purser Cloud answered HTTP ${r.status}`);
    try { return JSON.parse(r.body) as unknown; } catch { o.health.note("cloud", "unreadable"); throw new Error("Purser Cloud's answer could not be read"); }
  }
  const keyNow = (): string | null => { const host = o.host(), token = o.token(); return host && token ? createHash("sha256").update(`${host}\n${token}`).digest("hex") : null; };
  return {
    call, get,
    /** The money agents' newest decisions. Never throws: a failed read shows the last good list as stale, or none. */
    async decisions(): Promise<DecisionsView> {
      let why = "";
      const asked = keyNow();
      try {
        const d = Decisions.safeParse(await call("agent_decisions"));
        if (!d.success) { o.health.note("cloud", "unreadable"); throw new Error("Purser Cloud's answer could not be read"); }
        last = { items: d.data.items, at: o.now(), key: asked! };
      } catch (e) { why = (e as Error).message.slice(0, 200); }
      // Another company's key never shows the former one's decisions (CLAUDE.md invariant 4).
      if (last && last.key !== keyNow()) last = null;
      if (!last) return { items: [], read_at: null, stale: true, line: `Not read: ${why || "nothing was asked yet"}.` };
      const stale = !!why || !o.health.usable("cloud", last.at);
      return { items: last.items, read_at: new Date(last.at).toISOString(), stale, line: stale ? `These are old: ${why || "Purser Cloud was not asked lately"}.` : last.items.length ? "Read from Purser Cloud's own record. This laptop can read it, never approve." : "Purser Cloud has no decision of an agent yet." };
    },
  };
}
