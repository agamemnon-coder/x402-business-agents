// Security log shipping (src/ops/logShip.ts, worker/src/logShipDesk.ts, cloud/src/logShip.ts): refusals first. With no
// sink, or one set wrongly, nothing is sent, the backlog stays and the reason is logged and shown; a sink that refuses
// keeps the cursor where it was, so the batch goes again; a 2xx moves it. The body is gzip NDJSON, Logpush-style, with no
// secret and the address cut to its network; the token travels only in the Authorization header.
import Database from "better-sqlite3";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { ensureSchema } from "../cloud/src/app.js";
import { shipSecurityLog } from "../cloud/src/logShip.js";
import { sqliteSql } from "../cloud/src/node.js";
import { recordSecurityEvent } from "../cloud/src/securityLog.js";
import { ndjson, SHIP_BATCH, sinkFrom } from "../src/ops/logShip.js";
import type { Sql } from "../worker/src/core.js";
import { LogShipDesk } from "../worker/src/logShipDesk.js";

function memorySql(): Sql {
  const db = new Database(":memory:");
  return { exec(query, ...bindings) { const st = db.prepare(query); const rows = st.reader ? st.all(...bindings) : (st.run(...bindings), []); return { toArray: () => rows }; } };
}
function withSecLog(n: number): Sql {
  const sql = memorySql();
  sql.exec("CREATE TABLE sec_log (at TEXT NOT NULL, kind TEXT NOT NULL, ip TEXT NOT NULL, route TEXT, status INTEGER, detail_json TEXT NOT NULL)");
  for (let i = 0; i < n; i++) sql.exec("INSERT INTO sec_log (at, kind, ip, route, status, detail_json) VALUES (?, ?, ?, ?, ?, ?)", `2026-12-05T09:00:${String(i % 60).padStart(2, "0")}.000Z`, i % 2 ? "rate.limited" : "tamper.alarm", "203.0.113.0/24", "POST /api/x", 429, JSON.stringify({ n: i }));
  return sql;
}
const SINK = { LOG_SINK_URL: "https://logs.example.test/ingest?header_X=1", LOG_SINK_TOKEN: "tk_sink_s3cr3t" };
const sink = (status = 200) => {
  const got: { url: string; headers: Headers; lines: Record<string, unknown>[] }[] = [];
  const fetchFn = async (url: string, init: RequestInit) => {
    const body = Buffer.from(await (init.body as Blob).arrayBuffer());
    got.push({ url, headers: new Headers(init.headers), lines: gunzipSync(body).toString("utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>) });
    return new Response(null, { status });
  };
  return { got, fetchFn };
};

describe("refused, visibly", () => {
  it("no sink, a token without its URL, http, or a password in the URL: not ok, with the reason (no value)", () => {
    expect(sinkFrom({})).toEqual({ ok: false, problem: "no log sink is set: set LOG_SINK_URL (and LOG_SINK_TOKEN)" });
    expect(sinkFrom({ LOG_SINK_TOKEN: "x" })).toMatchObject({ ok: false, problem: "LOG_SINK_TOKEN is set without LOG_SINK_URL" });
    expect(sinkFrom({ LOG_SINK_URL: "http://logs.example.test/" })).toMatchObject({ ok: false, problem: "LOG_SINK_URL is not https" });
    expect(sinkFrom({ LOG_SINK_URL: "https://u:p@logs.example.test/" })).toMatchObject({ ok: false });
    expect(JSON.stringify(sinkFrom({ LOG_SINK_URL: "https://u:p@logs.example.test/" }))).not.toContain("u:p");
  });

  it("unset: nothing sent, the backlog kept, an error line on every run", async () => {
    const s = sink();
    const logs: string[] = [];
    const desk = new LogShipDesk(withSecLog(3), { env: {}, fetch: s.fetchFn, log: (l) => logs.push(l) });
    const st = await desk.run();
    await desk.run();
    expect(st).toMatchObject({ ok: false, cursor: 0, backlog: 3, shipped_total: 0 });
    expect(s.got).toEqual([]);
    expect(logs.filter((l) => l.includes('"log_shipping.off"'))).toHaveLength(2);
  });

  it("a sink that refuses: the cursor stays, the same batch goes again, then moves on a 2xx", async () => {
    const sql = withSecLog(4);
    const bad = sink(503);
    const logs: string[] = [];
    let st = await new LogShipDesk(sql, { env: SINK, fetch: bad.fetchFn, log: (l) => logs.push(l) }).run();
    expect(st).toMatchObject({ ok: false, problem: "the sink answered HTTP 503", cursor: 0, backlog: 4 });
    expect(logs.join("")).not.toContain("s3cr3t");
    const good = sink(202);
    st = await new LogShipDesk(sql, { env: SINK, fetch: good.fetchFn }).run();
    expect(st).toMatchObject({ ok: true, cursor: 4, backlog: 0, shipped_total: 4 });
    expect(good.got[0]!.lines.map((l) => l.RowId)).toEqual([1, 2, 3, 4]);
  });
});

describe("shipped", () => {
  it("gzip NDJSON, Logpush-style, the token in the header only, in batches", async () => {
    const sql = withSecLog(SHIP_BATCH + 3);
    const s = sink();
    const desk = new LogShipDesk(sql, { env: SINK, fetch: s.fetchFn });
    await desk.run();
    const st = await desk.run();
    expect(s.got.map((g) => g.lines.length)).toEqual([SHIP_BATCH, 3]);
    expect(st).toMatchObject({ ok: true, backlog: 0, shipped_total: SHIP_BATCH + 3 });
    const g = s.got[0]!;
    expect(g.headers.get("authorization")).toBe("Bearer tk_sink_s3cr3t");
    expect(g.headers.get("content-encoding")).toBe("gzip");
    expect(g.headers.get("content-type")).toBe("application/x-ndjson");
    expect(g.lines[0]).toMatchObject({ Source: "kit11", RowId: 1, Event: "security.tamper.alarm", Ip: "203.0.113.0/24", Status: 429, Detail: { n: 0 } });
    expect(typeof g.lines[0]!.EventTimestampMs).toBe("number");
    expect(JSON.stringify(s.got.map((x) => x.lines))).not.toContain("s3cr3t");
    expect(ndjson("x", [])).toBe("");
  });

  it("Purser Cloud's security log, every company's events, from its cron", async () => {
    const sql = sqliteSql(":memory:");
    await ensureSchema(sql);
    const now = new Date("2026-12-05T09:00:00Z");
    await recordSecurityEvent(sql, { kind: "rate.limited", tenant: "t1", actor: "key:k1", ip: "198.51.100.7", route: "POST /v1/x", status: 429 }, now);
    await recordSecurityEvent(sql, { kind: "webhook.signature_failure", tenant: "t2", ip: "2001:db8::1", route: "POST /hooks/airwallex", status: 401 }, now);
    const s = sink();
    let st = await shipSecurityLog(sql, {}, s.fetchFn, now, () => {});
    expect(st).toMatchObject({ ok: false, backlog: 2 });
    st = await shipSecurityLog(sql, SINK, s.fetchFn, now);
    expect(st).toMatchObject({ ok: true, backlog: 0, shipped_total: 2 });
    const lines = s.got[0]!.lines;
    expect(lines.map((l) => [l.Source, l.Kind, l.Tenant])).toEqual([["purser-cloud", "rate.limited", "t1"], ["purser-cloud", "webhook.signature_failure", "t2"]]);
    expect(JSON.stringify(lines)).not.toMatch(/198\.51\.100\.7|2001:db8::1\b(?!\/)/);
    sql.close();
  });
});

// The platform-log exception to tenant scope (docs/assurance.md, "Tenant scope"): shipSecurityLog reads every company's
// security_log, so no HTTP route may reach it: only the scheduled handler calls it (money-path review, 5 Dec).
describe("no HTTP route reaches the cross-company read", () => {
  it("only cloud/src/worker.ts imports it, and only its scheduled handler calls it", () => {
    const dir = new URL("../cloud/src/", import.meta.url);
    const importers: string[] = [];
    const walk = (u: URL, rel: string) => {
      for (const n of readdirSync(u)) {
        const p = new URL(n, u);
        if (statSync(p).isDirectory()) walk(new URL(`${n}/`, u), `${rel}${n}/`);
        else if (n.endsWith(".ts") && /logShip\.js|shipSecurityLog/.test(readFileSync(p, "utf8")) && `${rel}${n}` !== "logShip.ts") importers.push(`${rel}${n}`);
      }
    };
    walk(dir, "");
    expect(importers).toEqual(["worker.ts"]);
    const w = readFileSync(new URL("worker.ts", dir), "utf8");
    const scheduled = w.indexOf("async scheduled(");
    const calls = [...w.matchAll(/shipSecurityLog\(/g)].map((m) => m.index!);
    expect(calls).toHaveLength(1);
    expect(scheduled).toBeGreaterThan(-1);
    expect(calls[0]!).toBeGreaterThan(scheduled);
    // The fetch handler (and the route table it serves) comes before scheduled and never names it.
    expect(w.slice(0, scheduled)).not.toContain("shipSecurityLog(");
    expect(readFileSync(new URL("app.ts", dir), "utf8")).not.toMatch(/logShip|shipSecurityLog/);
  });
});
