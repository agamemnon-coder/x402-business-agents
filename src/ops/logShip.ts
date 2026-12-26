// Security log shipping (5 Dec): the security events both Workers already keep (rate limits, refusals, failed
// signatures, tamper and integrity alarms: src/lib/securityEvents.ts; the kit11 relay's sec_log, Purser Cloud's
// security_log) shipped to a sink the owner sets, so they outlive the Worker's own store and reach the owner's SIEM.
// The sink is a Logpush-compatible HTTP endpoint: a POST of gzip-compressed newline-delimited JSON, one event per line,
// as Cloudflare Logpush's HTTP destination sends (any receiver of Logpush takes it). Its URL and token are the owner's
// secrets (LOG_SINK_URL, LOG_SINK_TOKEN), never in the repository.
//
// Shipping reads the stored rows after a cursor, in order, at most a batch per run, on the Workers' crons; the cursor
// moves only when the sink answered 2xx, so a refused or lost batch is sent again next time (the sink may see a line
// twice; each carries its source and row id to drop the repeat), never skipped. Unset or wrong, it fails closed and
// visibly: nothing is sent, the backlog stays, an error line says why on every run, and kit11's /status/uptime.json
// shows log_shipping.ok false. The rows hold no secret and no full address already (cleanDetail, truncatedIp).
//
// Since 26 December each line also carries the hash of the line before it (Prev) and its own (Hash), and each batch ends with
// a line that says how many went and where the chain stands (Head), so the copy can be checked by itself: a line changed,
// taken out or put elsewhere shows (npm run log:check, src/ops/logCheck.ts). The place in the chain moves with the cursor, so
// a batch sent twice is the same lines twice, and a restart goes on where it was. Each batch's Head is also in the Worker's
// own log: whoever holds the copy could write a whole new chain, but not one that ends there.
// No imports: both Workers bundle this file.

export const LOG_SINK_ENV = { url: "LOG_SINK_URL", token: "LOG_SINK_TOKEN" } as const;
export const SHIP_BATCH = 500;

export interface Sink { url: string; token: string | null }
export type SinkConfig = { ok: true; sink: Sink } | { ok: false; problem: string };

/** The sink the owner set: https, no user or password in the URL; else not ok with the reason (names, never values). */
export function sinkFrom(env: Record<string, unknown>): SinkConfig {
  const raw = typeof env[LOG_SINK_ENV.url] === "string" ? (env[LOG_SINK_ENV.url] as string).trim() : "";
  const token = typeof env[LOG_SINK_ENV.token] === "string" && (env[LOG_SINK_ENV.token] as string).trim() ? (env[LOG_SINK_ENV.token] as string).trim() : null;
  if (!raw) return { ok: false, problem: token ? `${LOG_SINK_ENV.token} is set without ${LOG_SINK_ENV.url}` : `no log sink is set: set ${LOG_SINK_ENV.url} (and ${LOG_SINK_ENV.token})` };
  let u: URL;
  try { u = new URL(raw); } catch { return { ok: false, problem: `${LOG_SINK_ENV.url} is not a URL` }; }
  if (u.protocol !== "https:") return { ok: false, problem: `${LOG_SINK_ENV.url} is not https` };
  if (u.username || u.password) return { ok: false, problem: `${LOG_SINK_ENV.url} carries a user name or password: use ${LOG_SINK_ENV.token}` };
  return { ok: true, sink: { url: u.toString(), token } };
}

export interface ShipRow { id: number; at: string; kind: string; ip: string; route: string | null; status: number | null; tenant?: string | null; actor?: string | null; detail_json: string }

/** Where a chain begins. */
export const CHAIN_START = "0".repeat(64);
export const BATCH_EVENT = "log_shipping.batch";

/** A value as text with its keys in order, so a sink that stores a line's fields in another order changes no hash. */
function ordered(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(ordered).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => `${JSON.stringify(k)}:${ordered(x)}`).join(",")}}`;
  return JSON.stringify(v) ?? "null";
}
/** The hash of a line: SHA-256 of all its fields but Hash itself, Prev among them. */
export async function lineHash(line: Record<string, unknown>): Promise<string> {
  const { Hash: _, ...rest } = line;
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`purser/shipped-log/v1\n${ordered(rest)}`));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** One NDJSON line per event, Logpush-style field names first (EventTimestampMs), then the event as stored, then its place
 *  in the chain after `prev`; the last line is the batch's own, with its count and where the chain stands now. */
export async function ndjson(source: string, rows: readonly ShipRow[], prev: string = CHAIN_START): Promise<{ text: string; head: string }> {
  const lines: string[] = [];
  let head = prev;
  for (const r of rows) {
    let detail: unknown;
    try { detail = JSON.parse(r.detail_json); } catch { detail = {}; }
    const line: Record<string, unknown> = { EventTimestampMs: Date.parse(r.at), Source: source, RowId: r.id, Event: `security.${r.kind}`, Kind: r.kind, Ip: r.ip, Route: r.route, Status: r.status, ...(r.tenant !== undefined ? { Tenant: r.tenant } : {}), ...(r.actor !== undefined ? { Actor: r.actor } : {}), Detail: detail };
    line.Prev = head;
    head = line.Hash = await lineHash(line);
    lines.push(JSON.stringify(line));
  }
  if (rows.length) {
    const end: Record<string, unknown> = { EventTimestampMs: Date.parse(rows.at(-1)!.at), Source: source, Event: BATCH_EVENT, Count: rows.length, Head: head };
    lines.push(JSON.stringify({ ...end, Hash: await lineHash(end) }));
  }
  return { text: lines.length ? `${lines.join("\n")}\n` : "", head };
}

async function gzip(text: string): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;
export interface ShipStore {
  cursor(): Promise<number>;
  rowsAfter(id: number, limit: number): Promise<ShipRow[]>;
  backlog(id: number): Promise<number>;
  saved(state: ShipState): Promise<void>;
}
export interface ShipState { ok: boolean; problem: string | null; cursor: number; shipped_total: number; last_ok_at: string | null; last_attempt_at: string; backlog: number; /** Where the chain stands after the last batch the sink took; absent before 26 December. */ head?: string }

/** One run: the next batch after the cursor, to the sink; the cursor moves only on a 2xx. */
export async function shipOnce(o: { source: string; env: Record<string, unknown>; store: ShipStore; fetch: Fetch; now: Date; prev: ShipState | null; log?: (line: string) => void; timeoutMs?: number }): Promise<ShipState> {
  const log = o.log ?? ((l: string) => console.error(l));
  const at = o.now.toISOString();
  const cursor = await o.store.cursor();
  const base = { cursor, shipped_total: o.prev?.shipped_total ?? 0, last_ok_at: o.prev?.last_ok_at ?? null, last_attempt_at: at, ...(o.prev?.head ? { head: o.prev.head } : {}) };
  const cfg = sinkFrom(o.env);
  if (!cfg.ok) {
    const state: ShipState = { ...base, ok: false, problem: cfg.problem, backlog: await o.store.backlog(cursor) };
    log(JSON.stringify({ ts: at, level: "error", event: "log_shipping.off", source: o.source, problem: cfg.problem, backlog: state.backlog }));
    await o.store.saved(state);
    return state;
  }
  const rows = await o.store.rowsAfter(cursor, SHIP_BATCH);
  if (!rows.length) {
    const state: ShipState = { ...base, ok: true, problem: null, last_ok_at: at, backlog: 0 };
    await o.store.saved(state);
    return state;
  }
  const batch = await ndjson(o.source, rows, o.prev?.head);
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), o.timeoutMs ?? 15_000);
  let problem: string | null = null;
  try {
    const res = await o.fetch(cfg.sink.url, { method: "POST", headers: { "content-type": "application/x-ndjson", "content-encoding": "gzip", ...(cfg.sink.token ? { authorization: `Bearer ${cfg.sink.token}` } : {}) }, body: new Blob([new Uint8Array(await gzip(batch.text))]), redirect: "manual", signal: ac.signal });
    await res.body?.cancel().catch(() => undefined);
    if (res.status < 200 || res.status >= 300) problem = `the sink answered HTTP ${res.status}`;
  } catch (e) {
    problem = ac.signal.aborted ? "the sink did not answer within 15 s" : `network error (${(e as Error)?.name ?? "Error"})`;
  } finally { clearTimeout(timer); }
  const moved = problem ? cursor : rows.at(-1)!.id;
  const state: ShipState = { ok: !problem, problem, cursor: moved, shipped_total: base.shipped_total + (problem ? 0 : rows.length), last_ok_at: problem ? base.last_ok_at : at, last_attempt_at: at, backlog: await o.store.backlog(moved), ...(problem ? (base.head ? { head: base.head } : {}) : { head: batch.head }) };
  if (problem) log(JSON.stringify({ ts: at, level: "error", event: "log_shipping.failed", source: o.source, problem, backlog: state.backlog }));
  else log(JSON.stringify({ ts: at, level: "info", event: "log_shipping.sent", source: o.source, count: rows.length, head: batch.head }));
  await o.store.saved(state);
  return state;
}
