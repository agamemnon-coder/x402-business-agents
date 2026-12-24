// The `tenant_id = ?` of a query, one by one (invariant 4; scripts/mutation-guards.ts, 24 Dec 2026). test/cloud-tenancy-
// matrix.test.ts asks every route for another company's objects by their ids; a query on a row every company has under
// the same id (a setting's "main", a month, an agent's name) or on no id at all (every key of the company revoked when
// it closes) needs another question: does the answer, or the write, stay the same when a second company holds the very
// same rows? Here company A is filled, asked, and given a twin: every row A has in every table, copied under another
// tenant id that sorts first, its words and numbers changed. A's answers must not change by one character, and whatever
// A does afterwards (it erases a person, ends sessions, leaves, is purged) the twin keeps every row as it was.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ROUTES } from "../cloud/src/app.js";
import { purgeExpired } from "../cloud/src/privacy.js";
import type { SqlValue } from "../cloud/src/store.js";
import { seedTreasury } from "../src/agents/euroBill.js";
import { ingestDocument } from "../src/ap/inbox.js";
import type { Asker } from "../src/ap/read.js";
import { pushToCloud } from "../src/cloudsync/client.js";
import { openDb } from "../src/db/open.js";
import { postEntry } from "../src/ledger/core.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { addPerson, signIn, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
/** The twin: its id sorts before every real one, so a query that lost its tenant finds the twin's row first. */
const TWIN = "t_00000000twin";
type Row = Record<string, SqlValue>;

/** Every table with a company's id, and its columns. */
async function tables(c: TestCloud): Promise<{ table: string; by: string; cols: { name: string; type: string; pk: number }[]; sql: string }[]> {
  const out = [];
  for (const { name, sql } of await c.env.sql.all<{ name: string; sql: string }>("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")) {
    const cols = await c.env.sql.all<{ name: string; type: string; pk: number }>(`SELECT name, type, pk FROM pragma_table_info('${name}')`);
    const by = cols.find((x) => x.name === "tenant_id" || x.name === "tenant")?.name;
    if (by) out.push({ table: name, by, cols, sql });
  }
  return out;
}

/** What a table says in words or counts, or when: changed in the twin, so that a row of it read by mistake shows. */
const SAYS = /name|reason|detail|url|text|email|mask|cents|amount|total|count|bytes|files|(^|_)(n|ms|by)$|model|head|wrapped/;
const other = (v: unknown): unknown => typeof v === "string" ? `twin ${v}` : typeof v === "number" ? v + 7 : Array.isArray(v) ? v.map(other) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, other(x)])) : v;
/** The twin's own value for one column: its words say "twin", its numbers are 7 more, its times a century later. */
function changed(col: string, v: SqlValue): SqlValue {
  if (typeof v === "string" && /^\d{4}-\d\d-\d\dT/.test(v)) return `${Number(v.slice(0, 4)) + 100}${v.slice(4)}`;
  if (typeof v === "string" && /json/.test(col)) { try { return JSON.stringify(other(JSON.parse(v))); } catch { return v; } }
  return SAYS.test(col) ? other(v) as SqlValue : v;
}
/** What A's log does not hold and the twin's does: a query for one of these kinds must not find it for A. */
const LOGGED = { security_events: ["approval_key.added", "emergency_stop.on", "payments.stopped", "payment.cancelled", "callback.recorded", "security.checkpoint", "sealed.unopened"], security_log: ["passkey.failure", "tamper.alarm", "integrity.alarm", "rate.limited", "data.export"], audit_rows: ["erp.exported", "policy.changed", "proposal.approved", "proposal.executed"] };

const put = (c: TestCloud, table: string, r: Row) => c.env.sql.run(`INSERT INTO ${table} (${Object.keys(r).join(", ")}) VALUES (${Object.keys(r).map(() => "?").join(", ")})`, Object.values(r));

/**
 * Copies every row of A under the twin's id (an id that must be unique everywhere gets a 0 in front), and puts one made
 * up row in each table where A has none. Answers the tables where the twin has rows.
 */
async function addTwin(c: TestCloud, a: string): Promise<string[]> {
  const t = (await c.env.sql.first<Row>("SELECT * FROM tenants WHERE id = ?", [a]))!, now = c.clock.now.toISOString();
  await put(c, "tenants", { ...t, id: TWIN, slug: "twin", name: "Twin company" });
  const filled: string[] = [];
  for (const { table, by, cols, sql } of await tables(c)) {
    const rows = await c.env.sql.all<Row>(`SELECT * FROM ${table} WHERE ${by} = ? ORDER BY 1`, [a]);
    // Before every other row in the table's own order too: its rowid, or the whole number that is its key.
    const own = cols.find((x) => x.pk === 1 && x.type.toUpperCase() === "INTEGER" && cols.filter((y) => y.pk).length === 1);
    for (const [i, row] of rows.entries()) {
      const r: Row = { ...row, [by]: TWIN };
      if (!/WITHOUT ROWID/i.test(sql)) r[own?.name ?? "rowid"] = -1000 + i;
      for (let tries = 0; ; tries++) {
        try { await put(c, table, r); break; } catch (e) {
          const clash = /UNIQUE constraint failed: (.+)$/.exec((e as Error).message)?.[1]?.split(", ").map((x) => x.split(".")[1]!).filter((x) => x !== by).at(-1);
          if (!clash || tries > 4) throw new Error(`${table}: ${(e as Error).message}`, { cause: e });
          r[clash] = typeof r[clash] === "number" ? r[clash] - 5000 : `0${String(r[clash])}`;
        }
      }
    }
    if (rows.length === 0) {
      // A column that takes only some words (CHECK (state IN ('a', 'b'))) gets the first of them.
      const words = (n: string) => new RegExp(`\\b${n} IN \\(\\s*'([^']*)'`).exec(sql)?.[1];
      const value = (x: { name: string; type: string }): SqlValue => words(x.name) ?? (/INT|REAL|NUM/i.test(x.type) ? 1 : /(^|_)at$|^ts$|since|until/.test(x.name) ? now : /json/.test(x.name) ? "{}" : x.name === "id" ? "main" : "twin");
      // A rule of the table's own that refuses the made up row: that table stays empty for the twin too.
      const ok = await put(c, table, { ...(own || /WITHOUT ROWID/i.test(sql) ? {} : { rowid: -1000 }), ...Object.fromEntries(cols.map((x) => [x.name, x.name === by ? TWIN : value(x)])) }).then(() => true, () => false);
      if (!ok) continue;
    }
    filled.push(table);
    for (const row of await c.env.sql.all<Row>(`SELECT ${/WITHOUT ROWID/i.test(sql) ? "" : "rowid AS _r, "}* FROM ${table} WHERE ${by} = ?`, [TWIN])) {
      const keys = cols.filter((x) => x.pk && x.name !== by), where = row._r !== undefined && row._r !== null ? "rowid = ?" : [`${by} = ?`, ...keys.map((k) => `${k.name} = ?`)].join(" AND ");
      const at = row._r !== undefined && row._r !== null ? [row._r] : [TWIN, ...keys.map((k) => row[k.name]!)];
      for (const x of cols.filter((y) => !y.pk && y.name !== by && row[y.name] !== null)) {
        // A CHECK or a unique index that refuses the changed value: that column stays as copied.
        const v = changed(x.name, row[x.name]!);
        if (v !== row[x.name]) await c.env.sql.run(`UPDATE ${table} SET ${x.name} = ? WHERE ${where}`, [v, ...at]).catch(() => undefined);
      }
    }
  }
  for (const [table, kinds] of Object.entries(LOGGED)) {
    const like = (await c.env.sql.first<Row>(`SELECT * FROM ${table} WHERE tenant_id = ? LIMIT 1`, [TWIN]))!, col = "event" in like ? "event" : "kind";
    for (const [i, kind] of kinds.entries()) await put(c, table, { ...like, ...("seq" in like ? { seq: 90_000 + i } : { id: `twin_${i}` }), ...("subject" in like ? { subject: "moneybird:twin 1" } : {}), [col]: kind });
  }
  return filled;
}

/** Every row a company holds, table by table. */
async function rowsOf(c: TestCloud, id: string): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const { table, by } of await tables(c)) {
    const rows = await c.env.sql.all<Row>(`SELECT * FROM ${table} WHERE ${by} = ?`, [id]);
    if (rows.length) out[table] = rows.map((r) => JSON.stringify(r)).sort();
  }
  const own = await c.env.sql.first<Row>("SELECT * FROM tenants WHERE id = ?", [id]);
  return { ...out, tenants: [JSON.stringify(own)] };
}

let c: TestCloud, dir: string, A: TestTenant, clerk: TestPerson;
let twin: Record<string, string[]>;
beforeAll(async () => {
  c = testCloud({ engine: true });
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "cloud-twin-"));
  A = await c.tenant("alpha");
  clerk = await addPerson(c, "alpha", A.session, "clerk", "Alpha clerk");
  const db = openDb(":memory:"), awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  await ingestDocument(db, { dir: join(dir, "a"), reader: parserOnly, now: () => c.clock.now }, { bytes: await pdfOf(EN), filename: "a.pdf", source: "upload" });
  postEntry(db, { date: "2026-11-01", description: "alpha sale", created_by: "t", lines: [{ account: "1200", debit: 500, currency: "EUR" }, { account: "4000", credit: 500, currency: "EUR" }] }, c.clock.now);
  await pushToCloud(db, { url: "https://cloud.test", key: A.key, fetch: c.fetch }, c.clock.now);
  // From here on also a pilot, so that the pilot's own routes answer (one that starts as a pilot has no runner's books).
  await c.env.sql.run("INSERT INTO company_modes (tenant_id, id, sandbox, pilot, set_at, set_by) VALUES (?, 'main', 1, 1, ?, 'test')", [A.id, c.clock.now.toISOString()]);
}, 120_000);
afterAll(() => { c?.close(); rmSync(dir, { recursive: true, force: true }); });

const up = () => stepUpHeaders(c, A.session, A.ownerPasskey);
/** What the twin holds must be what it held, table by table. */
const twinKept = async (after: string) => {
  const now = await rowsOf(c, TWIN);
  expect(Object.keys(twin).filter((t) => JSON.stringify(now[t]) !== JSON.stringify(twin[t])), `the twin's tables changed by ${after}`).toEqual([]);
};

describe("a second company with the very same rows", () => {
  it("changes no answer of A's, on any route that reads", async () => {
    // The public routes answer for the platform (GET /v1/health counts every company's waiting mail), never for A.
    const query: Record<string, string> = { "/v1/search": "?q=alpha", "/v1/engine/vault/file": "?path=x" };
    const reads = ROUTES.filter((r) => r.method === "GET" && r.need !== "platform" && r.need !== "public" && !r.path.includes("{"));
    const headers = await up();
    // Six minutes between two asks: a verdict or a list the cloud keeps for five minutes is read again.
    const ask = async () => {
      c.clock.now = new Date(c.clock.now.getTime() + 6 * 60_000);
      const out: Record<string, string> = {};
      for (const r of reads) for (const [who, key] of [["owner", A.session], ["key", A.key]] as const) {
        const res = await c.req("GET", r.path + (query[r.path] ?? ""), { key, ...(who === "owner" ? { headers } : {}) });
        out[`${who} ${r.path}`] = `${res.status} ${(await res.res.text()).replace(/"request_id":"[^"]*"/g, "").replace(/20\d\d-\d\d-\d\dT[\d:.]+Z/g, "time")}`;
      }
      return out;
    };
    await ask(); // the first read of some makes their tables, or notes that it was read
    const one = await ask(), two = await ask();
    // An answer that counts up (a report of who read, a file made anew) differs by itself; few do, and those are read
    // for the twin's marks alone.
    const same = Object.keys(one).filter((k) => one[k] === two[k]);
    expect(same.filter((k) => one[k]!.startsWith("200")).length).toBeGreaterThan(100);
    const filled = await addTwin(c, A.id);
    expect(filled.length).toBeGreaterThan(60);
    twin = await rowsOf(c, TWIN);
    const three = await ask();
    expect(same.filter((k) => three[k] !== one[k])).toEqual([]);
    expect(Object.keys(three).filter((k) => three[k]!.includes(TWIN) || /twin /i.test(three[k]!))).toEqual([]);
  }, 300_000);

  it("keeps every row whatever A changes, removes or ends", async () => {
    const act = async (method: string, path: string, body?: unknown, key = A.session) => {
      const r = await c.req(method, path, { key, headers: await up(), ...(body !== undefined ? { body } : {}) });
      expect(r.status, `${method} ${path}: ${JSON.stringify(r.json).slice(0, 300)}`).toBeLessThan(300);
      await twinKept(`${method} ${path}`);
      return r.json;
    };
    await act("POST", "/v1/webhook", { url: "https://hooks.example/purser" });
    await act("DELETE", "/v1/webhook");
    const target = await act("POST", "/v1/alerts/targets", { channel: "email", target: "ops@alpha.example" });
    await act("DELETE", `/v1/alerts/targets/${String((target.target as { id: string } | undefined)?.id ?? target.id)}`);
    await act("POST", "/v1/chat-hooks/slack", { url: "https://hooks.slack.com/services/T000/B000/XXXXXXXX" });
    await act("DELETE", "/v1/chat-hooks/slack");
    await act("POST", "/v1/me/language", { language: "nl" });
    await act("POST", "/v1/me/name", { display_name: "Another Name" });
    const other = await signIn(c, "alpha", clerk.passkey);
    const mine = (await c.req("GET", "/v1/sessions", { key: other })).json as { items: { id: string }[] };
    expect((await c.req("DELETE", `/v1/sessions/${mine.items[0]!.id}`, { key: other })).status).toBe(200);
    await twinKept("DELETE /v1/sessions/{id}");
    await act("POST", `/v1/users/${clerk.id}/role`, { role: "viewer" });
    await act("POST", `/v1/users/${clerk.id}/deactivate`, {});
    await act("POST", `/v1/users/${clerk.id}/reactivate`, {});
    await act("POST", `/v1/users/${clerk.id}/erase`);
  }, 120_000);

  it("keeps every row when A leaves, and when what A left is purged", async () => {
    const s = await c.req("POST", "/v1/export/staged", { key: A.session, headers: await up() });
    expect(s.status, JSON.stringify(s.json).slice(0, 300)).toBeLessThan(300);
    await twinKept("the staged export");
    const manifest = await c.req("GET", String(s.json.manifest_url).replace("https://cloud.test", ""));
    expect(manifest.status).toBe(200);
    for (const p of manifest.json.parts as { url: string }[]) expect((await c.req("GET", p.url.replace("https://cloud.test", ""))).status).toBe(200);
    const left = await c.req("POST", "/v1/offboarding", { key: A.session, headers: await up(), body: { confirm: "alpha", export_id: s.json.id } });
    expect(left.status, JSON.stringify(left.json).slice(0, 300)).toBe(200);
    await twinKept("POST /v1/offboarding");
    c.clock.now = new Date(c.clock.now.getTime() + 60 * 86_400_000);
    // The daily job also drops every company's spent challenges and old counters, by their age: not A's doing.
    delete twin.challenges;
    expect(await purgeExpired(c.env.sql, c.env.blobs, c.clock.now)).toEqual([A.id]);
    await twinKept("the purge");
    expect(Object.keys(await rowsOf(c, A.id)).length).toBeLessThan(10);
  }, 120_000);
});
