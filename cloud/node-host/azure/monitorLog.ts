// The security log to Azure Monitor: the cloud's security_log (../../src/securityLog.ts), row by row, into the table
// PurserSecurity_CL through the Logs Ingestion API, with a token of the managed identity and no key.
//
// How it is sent is the shipper Purser has already (../../../src/ops/logShip.ts shipOnce): at most 500 rows a run, in order,
// and the cursor moves only when all of them were taken, so a row is sent twice rather than never. Only the last step
// is Azure's own: a JSON array instead of lines, cut into calls of less than a megabyte. The cursor is a row of its own, so
// the owner's other sink (LOG_SINK_URL) and this one do not wait for each other.
//
// Each record carries the shipped line as it was hashed (Line), beside the columns made from it: npm run log:check reads those
// lines and says whether one was changed, taken out or moved. What Azure answers is a status; its words are not read.
import { gunzipSync } from "node:zlib";
import { z } from "zod";
import { redact } from "../../src/log.js";
import { securityLogTable } from "../../src/securityLog.js";
import type { Sql } from "../../src/store.js";
import { cleanDetail } from "../../../src/lib/securityEvents.js";
import { LOG_SINK_ENV, shipOnce, type Fetch, type ShipRow, type ShipState } from "../../../src/ops/logShip.js";
import type { TokenSource } from "../managedIdentity.js";

export const MONITOR_RESOURCE = "https://monitor.azure.com";
/** As infra/azure/services/monitor.bicep declares it. */
export const STREAM = "Custom-PurserSecurity";
/** In every line, and so in what log:check reports: the Azure sandbox's log, not the live cloud's. */
export const SOURCE = "purser-azure";
const API_VERSION = "2023-01-01";
/** A call takes 1 MB, packed or not (learn.microsoft.com/azure/azure-monitor/fundamentals/service-limits, 29 Dec 2026). */
const MAX_CALL_BYTES = 900_000;
const STATE = "CREATE TABLE IF NOT EXISTS azure_log_state (id INTEGER PRIMARY KEY CHECK (id = 1), state_json TEXT NOT NULL)";

const Detail = z.record(z.string(), z.unknown());

export interface LogTarget { endpoint: string; rule: string }

/**
 * A text as it leaves: through the rules of the cloud's own log (../../src/log.ts redact), and then through the security log's
 * (../../../src/lib/securityEvents.ts cleanDetail). Both, because each knows what the other does not: the first a phone number
 * and other services' keys, the second the platform admin's key. The second also cuts it at 120, as the security log does with
 * every text it keeps: one record can then never be too large for a call, and hold up all that come after it.
 */
const text = (s: string): string => String(cleanDetail({ text: redact(s) }).text);

/**
 * A row as it leaves: every text of it once more through both rules, and no field named like a secret. The security log cleans
 * a row when it is written; this is the last place before the row is outside.
 */
function cleaned(r: ShipRow): ShipRow {
  const maybe = (s: string | null | undefined): string | null => (s ? text(s) : null);
  let detail: Record<string, unknown>;
  try { detail = Detail.parse(JSON.parse(r.detail_json)); } catch { detail = { unreadable: true }; }
  const kept = cleanDetail(Object.fromEntries(Object.entries(detail).map(([k, v]) => [k, typeof v === "string" ? text(v) : v])));
  return { ...r, kind: text(r.kind), ip: text(r.ip), route: maybe(r.route), tenant: maybe(r.tenant), actor: maybe(r.actor), detail_json: JSON.stringify(kept) };
}

/** A shipped line as the table's columns. TimeGenerated is written over by Azure for a row older than two days; At is not. */
function record(raw: string): string {
  const l = JSON.parse(raw) as Record<string, unknown>, at = new Date(Number(l.EventTimestampMs)).toISOString();
  return JSON.stringify({
    TimeGenerated: at, At: at, Source: l.Source, Event: l.Event, RowId: l.RowId ?? null, Kind: l.Kind ?? null, Ip: l.Ip ?? null, Route: l.Route ?? null,
    Status: l.Status ?? null, Company: l.Tenant ?? null, Actor: l.Actor ?? null, Detail: l.Detail ?? null, Line: raw,
  });
}

/** JSON arrays of these records, each small enough for one call. */
export function calls(records: readonly string[], max = MAX_CALL_BYTES): string[] {
  const out: string[] = [];
  let part: string[] = [], bytes = 2;
  for (const r of records) {
    const n = Buffer.byteLength(r) + 1;
    if (part.length && bytes + n > max) { out.push(`[${part.join(",")}]`); part = []; bytes = 2; }
    part.push(r);
    bytes += n;
  }
  if (part.length) out.push(`[${part.join(",")}]`);
  return out;
}

/** shipOnce says only what kind of error it was, so this one has a name of its own: the identity, and not the way to Azure. */
const got = (token: TokenSource): Promise<string> => token.get().catch((e: unknown) => { throw Object.assign(new Error("no token", { cause: e }), { name: "the managed identity gave no token" }); });

/** The sink shipOnce sends to: answers 204 when Azure took every part, else the first answer that was no yes. */
function toAzure(token: TokenSource, fetchFn: Fetch): Fetch {
  return async (url, init) => {
    const lines = gunzipSync(Buffer.from(await (init.body as Blob).arrayBuffer())).toString("utf8").split("\n").filter(Boolean);
    for (const body of calls(lines.map(record))) {
      const r = await fetchFn(url, { method: "POST", redirect: "manual", signal: init.signal ?? null, headers: { authorization: `Bearer ${await got(token)}`, "content-type": "application/json" }, body });
      await r.body?.cancel().catch(() => undefined);
      if (r.status === 401) token.forget();
      if (r.status < 200 || r.status >= 300) return new Response(null, { status: r.status >= 300 && r.status <= 599 ? r.status : 502 });
    }
    return new Response(null, { status: 204 });
  };
}

const Shipped = z.object({ ok: z.boolean(), last_ok_at: z.string().datetime().nullable(), last_attempt_at: z.string().datetime(), backlog: z.number().int().min(0) });
/** How the last run went and when, for the page about the sandbox (./about.ts); null: there was none yet. Throws when what is kept is not what this program writes. */
export async function lastShipped(sql: Sql): Promise<z.infer<typeof Shipped> | null> {
  const row = await sql.first<{ state_json: string }>("SELECT state_json FROM azure_log_state WHERE id = 1");
  if (!row) return null;
  let read: ReturnType<typeof Shipped.safeParse> | null = null;
  try { read = Shipped.safeParse(JSON.parse(row.state_json)); } catch { /* said below */ }
  if (!read?.success) throw new Error("what is kept of the last run is not what this program writes");
  return read.data;
}

/** One run: the next rows after the cursor. Its outcome is kept, and is in the server's log (log_shipping.sent, log_shipping.failed). */
export async function shipToAzure(o: { target: LogTarget; token: TokenSource; sql: Sql; fetch: Fetch; now: Date }): Promise<ShipState> {
  const { sql } = o;
  await securityLogTable(sql);
  await sql.run(STATE);
  const kept = await sql.first<{ state_json: string }>("SELECT state_json FROM azure_log_state WHERE id = 1");
  const prev = kept ? (JSON.parse(kept.state_json) as ShipState) : null;
  const url = `${o.target.endpoint}/dataCollectionRules/${o.target.rule}/streams/${STREAM}?api-version=${API_VERSION}`;
  return shipOnce({
    source: SOURCE, env: { [LOG_SINK_ENV.url]: url }, fetch: toAzure(o.token, o.fetch), now: o.now, prev,
    store: {
      cursor: async () => prev?.cursor ?? 0,
      rowsAfter: async (id, limit) => (await sql.all<ShipRow>("SELECT seq AS id, at, kind, ip, route, status, tenant_id AS tenant, actor, detail_json FROM security_log WHERE seq > ? ORDER BY seq LIMIT ?", [id, limit])).map(cleaned),
      backlog: async (id) => (await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM security_log WHERE seq > ?", [id]))?.n ?? 0,
      saved: async (s) => { await sql.run("INSERT INTO azure_log_state (id, state_json) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET state_json = excluded.state_json", [JSON.stringify(s)]); },
    },
  });
}
