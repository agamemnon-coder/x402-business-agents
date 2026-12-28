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
import { checkShippedLog } from "../src/ops/logCheck.js";
import { CHAIN_START, ndjson, SHIP_BATCH, sinkFrom } from "../src/ops/logShip.js";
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
  const got: { url: string; headers: Headers; text: string; lines: Record<string, unknown>[] }[] = [];
  const fetchFn = async (url: string, init: RequestInit) => {
    const body = Buffer.from(await (init.body as Blob).arrayBuffer());
    const text = gunzipSync(body).toString("utf8");
    // The batch's own last line is looked at in "the chain" below; here the events.
    got.push({ url, headers: new Headers(init.headers), text, lines: text.trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l.Event !== "log_shipping.batch") });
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
    expect(await ndjson("x", [])).toEqual({ text: "", head: CHAIN_START });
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

describe("the chain (P20-004): a copy that can be checked by itself", () => {
  /** Rows shipped in batches of 2, 1 and 2; `answers`: what the sink says to each try. */
  async function shipped(answers: number[] = [200, 200, 200]) {
    const sql = withSecLog(0), text: string[] = [], heads: string[] = [];
    const add = (n: number) => { for (let i = 0; i < n; i++) sql.exec("INSERT INTO sec_log (at, kind, ip, route, status, detail_json) VALUES ('2026-12-26T09:00:00.000Z', 'rate.limited', '203.0.113.0/24', 'POST /x', 429, ?)", JSON.stringify({ b: i, a: { z: 1, y: [2] } })); };
    for (const [i, status] of answers.entries()) {
      add([2, 1, 2][i % 3]!);
      const s = sink(status);
      // A new desk each time: a Worker that started again.
      const st = await new LogShipDesk(sql, { env: SINK, fetch: s.fetchFn, log: () => {} }).run();
      text.push(s.got[0]!.text); heads.push(st.head ?? CHAIN_START);
    }
    return { text, heads };
  }
  const lines = (t: string[]) => t.join("").trim().split("\n");

  it("whole over three batches and a restart in between; the end is what the Worker's state holds", async () => {
    const { text, heads } = await shipped();
    expect(await checkShippedLog(text.join(""))).toEqual({ problems: [], sources: [{ source: "kit11", events: 5, repeated: 0, batches: 3, head: heads[2] }] });
    expect(JSON.parse(lines(text)[0]!)).toMatchObject({ RowId: 1, Prev: CHAIN_START });
  });
  it("a batch whose answer was lost is sent again with what came since: the same lines twice, no error", async () => {
    const { text } = await shipped([503, 200, 200]);
    expect(await checkShippedLog(text.join(""))).toMatchObject({ problems: [], sources: [{ events: 5, repeated: 2, batches: 3 }] });
  });
  it("a sink that stores the fields in another order changes nothing", async () => {
    const back = (v: unknown): unknown => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, back(x)])) : v);
    const { text } = await shipped();
    expect((await checkShippedLog(lines(text).map((l) => JSON.stringify(back(JSON.parse(l)))).join("\n"))).problems).toEqual([]);
  });
  it("a line changed, taken out, swapped or made up is found; so is a batch's own line, and an end cut off", async () => {
    const { text } = await shipped(), all = lines(text);
    const problems = async (l: string[], o = {}) => (await checkShippedLog(l.join("\n"), o)).problems;
    expect(await problems(all.map((l, i) => (i === 1 ? l.replace('"Status":429', '"Status":200') : l)))).toContain("line 2 was changed: its hash is another");
    // Lines 0 1 [batch] 3 [batch] 5 6 [batch].
    for (const i of [0, 1, 3, 5, 6]) expect((await problems(all.filter((_, k) => k !== i))).length, `without line ${i}`).toBeGreaterThan(0);
    expect(await problems([all[1]!, all[0]!, ...all.slice(2)])).toContain("kit11: a line is missing or out of place before row 2");
    expect(await problems(all.slice(0, 6))).toEqual(["kit11: the last lines have no batch line behind them, so what followed is missing"]);
    const forged = JSON.parse(all[3]!) as Record<string, unknown>;
    expect((await problems([...all, JSON.stringify({ ...forged, RowId: 99 })])).join()).toMatch(/line 9 was changed/);
    expect(await problems([...all, "{}", "nonsense"])).toEqual(["line 9 carries no source or hash", "line 10 is not JSON"]);
  });
  it("a copy that begins later is whole after the hash it begins at, and only then", async () => {
    const { text, heads } = await shipped(), later = text.slice(1).join("");
    expect((await checkShippedLog(later)).problems).toEqual(["kit11: a line is missing or out of place before row 3"]);
    expect((await checkShippedLog(later, { after: heads[0]! })).problems).toEqual([]);
  });
  it("a state from before the chain starts one, and a refused batch moves it nowhere", async () => {
    const { heads } = await shipped([503, 503, 200]);
    expect(heads.slice(0, 2)).toEqual([CHAIN_START, CHAIN_START]);
    expect(heads[2]).toMatch(/^[0-9a-f]{64}$/);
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
