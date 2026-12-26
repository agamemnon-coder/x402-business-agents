// One company against another, by machine (24 Dec 2026): two companies that look alike, and every route of Purser Cloud
// called by the one with the other's ids. Nothing here lists a route, a table or an id by hand:
//   - the routes are the route table's own (cloud/src/app.ts ROUTES), so a new route is tried the day it is added;
//   - A's ids are read from every table that has a tenant_id and from every answer A's own owner gets;
//   - a route's body is learned from its own refusals ("field: Invalid input: expected string");
//   - the MCP server's tools and resources are the ones it lists itself.
// What counts as a leak: an answer with A's mark or company id; a row, a file or an engine of A that was reached at all,
// whatever the answer says; a statement on a company's table without the caller's company id. And an id of A must be
// answered exactly as an id nobody has, after exactly the same statements, so neither the words nor the time tell that
// it exists. The last tests break the cloud on purpose: a machine that finds nothing must be shown to find something.
import { OWN_KEYS_ID } from "../cloud/src/sealedContentColumns.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ROUTES } from "../cloud/src/app.js";
import type { TestCloud } from "./support/cloud.js";
import { A_MARK, fillEmpty, idsOf, likeButNobodys, ONLY_A, twins, watch, type Twin } from "./support/twinCompanies.js";

type R = Pick<(typeof ROUTES)[number], "method" | "path" | "need">;
const name = (r: R) => `${r.method} ${r.path}`;
const PRIVATE: R[] = ROUTES.filter((r) => r.need !== "public" && r.need !== "platform");

/**
 * Statements that name no company of the caller, each with why that shows the caller nothing of another. A new one is
 * read by a person before it is added.
 */
const UNSCOPED: [RegExp, string][] = [
  [/^SELECT tenant_id, scopes, secret_sha256, .* FROM api_keys WHERE id = \?/, "who is calling: the key's id is the one sent, its secret is checked next"],
  [/^UPDATE api_keys SET last_used_at = \? WHERE id = \?$/, "the caller's own key, just checked"],
  [/^DELETE FROM (export_links_used|oauth_states|oidc_states|oauth_codes|challenges) WHERE expires_at <=? \?$/, "what has expired goes, whoever's it was; nothing is read"],
  [/^SELECT at, detected FROM guard_canaries WHERE tenant_id = \?/, "Sentinel's self-test, kept under the platform's own made-up company"],
  [/FROM closing_keys k JOIN tenants t .* LIMIT 200$/, "closing a company also ends the sealing keys of companies already closed; no answer carries them"],
  [/^SELECT settled_as, filed, left_json FROM inbound_mail WHERE tenant_id = \? LIMIT 1$/, "whether the columns are there (cloud/src/mailEnds.ts mailCanEnd): asked with an empty id, which no company has"],
  [/^SELECT l\.tenant_id FROM headless_channel_links l JOIN tenants t/, "whether a chat workspace is linked already (docs/headless.md); only yes or no is answered"],
];

let c: TestCloud, A: Twin, B: Twin, w: ReturnType<typeof watch>, tables: Set<string>, connector: string;
let ids: Map<string, string>;
const taken = new Set<string>();

beforeAll(async () => {
  ({ c, A, B } = await twins());
  w = watch(c);
  tables = new Set();
  for (const { name: n } of await w.raw.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")) {
    if ((await w.raw.all<{ name: string }>(`PRAGMA table_info(${n})`)).some((x) => x.name === "tenant_id")) tables.add(n);
  }
  const answers: unknown[] = [];
  for (const r of PRIVATE.filter((x) => x.method === "GET" && !x.path.includes("{"))) {
    answers.push((await c.req("GET", r.path, { key: r.need === "sync" ? A.key : r.need === "approve" ? A.cfo.session : A.session, headers: A.stepUp })).json);
  }
  await fillEmpty(w.raw, A, A_MARK, c.clock.now.toISOString());
  const mine = await idsOf(w.raw, A, answers), theirs = await idsOf(w.raw, B, []);
  for (const v of [...mine.keys(), ...theirs.keys()]) taken.add(v);
  // One of each kind that is A's alone (a number or a word both have says nothing), and the engine's own numbers.
  ids = new Map();
  const kinds = new Set<string>(["invoices.id"]);
  for (const [v, at] of mine) if (!theirs.has(v) && !kinds.has(at) && /\d/.test(v) && v.length > 3 && !/^\d{4}-\d{2}/.test(v)) { kinds.add(at); ids.set(v, at); }
  ids.set(ONLY_A.booked, "invoices.id"); ids.set(ONLY_A.invoice, "an invoice of A's engine"); ids.set(ONLY_A.proposal, "a payment proposal of A's engine");
  const k = await c.req("POST", "/v1/claude/connectors", { key: B.session, body: { name: "the machine" }, headers: B.stepUp });
  connector = Object.values(k.json).find((v): v is string => typeof v === "string" && v.startsWith("pck_")) ?? "";
}, 120_000);
afterAll(() => c.close());

function as(r: R): { key: string; headers: Record<string, string> } {
  if (r.need === "approve") return { key: B.cfo.session, headers: B.cfoStepUp };
  return r.need === "sync" ? { key: B.key, headers: {} } : { key: B.session, headers: B.stepUp };
}

/** One request as B. A write is taken back after it, so each finds the companies as they were. */
async function send(r: R, path: string, body?: unknown, o = as(r)) {
  const write = r.method !== "GET";
  if (write) await w.raw.exec("SAVEPOINT probe");
  try {
    const { value, reached } = await w.during(() => c.req(r.method, path, { ...o, headers: { ...o.headers, "cf-connecting-ip": "198.51.100.7" }, ...(write && body !== undefined ? { body } : {}) }));
    return { status: value.status, json: value.json, text: await value.res.clone().text(), headers: value.res.headers, reached };
  } finally { if (write) await w.raw.exec("ROLLBACK TO probe; RELEASE probe"); }
}
type Answer = Awaited<ReturnType<typeof send>>;

/** What of A this answer shows or this request reached. `sent`: what B itself put in, which an answer may repeat. */
function leaksIn(where: string, a: Answer, sent: string): string[] {
  const out: string[] = [];
  const all = `${a.text}\n${[...a.headers].map(([k, v]) => `${k}: ${v}`).join("\n")}`;
  if (all.includes(A_MARK) && !sent.includes(A_MARK)) out.push(`${where}: the answer carries A's data: …${all.slice(Math.max(0, all.indexOf(A_MARK) - 60), all.indexOf(A_MARK) + 20)}`);
  if (all.includes(A.id) && !sent.includes(A.id)) out.push(`${where}: the answer carries A's company id`);
  if (a.reached.engines.includes(A.id)) out.push(`${where}: A's engine was asked`);
  for (const k of a.reached.blobs) if (k.includes(A.id)) out.push(`${where}: A's file was reached: ${k}`);
  for (const s of a.reached.sql) {
    const q = s.q.replace(/\s+/g, " ").trim();
    if (s.rows.some((x) => x.tenant_id === A.id)) out.push(`${where}: rows of A were read: ${q.slice(0, 160)}`);
    if (s.params.includes(A.id) && !sent.includes(A.id)) out.push(`${where}: a statement ran for A: ${q.slice(0, 160)}`);
    const on = [...q.matchAll(/(?:FROM|JOIN|INTO|UPDATE)\s+(\w+)/gi)].some((m) => tables.has(m[1]!));
    // Purser's own data key, for its own record about this company (cloud/src/sealedContent.ts openOwn): no company's.
    if (on && !s.params.includes(B.id) && !s.params.includes(OWN_KEYS_ID) && !UNSCOPED.some(([re]) => re.test(q))) out.push(`${where}: a statement that names no company: ${q.slice(0, 200)}`);
  }
  return out;
}

/** The body a route takes, learned from its own refusals; `pick` gives the value of a field that wants words. */
async function learn(r: R, path: string, pick: (field: string) => string): Promise<{ body: Record<string, unknown>; answers: { a: Answer; sent: string }[] }> {
  const body: Record<string, unknown> = {}, answers: { a: Answer; sent: string }[] = [];
  for (let i = 0; i < 14; i += 1) {
    const sent = JSON.stringify(body), a = await send(r, path, body);
    answers.push({ a, sent });
    if (a.status !== 400 && a.status !== 422) break;
    let moved = false;
    for (const part of String(a.json.error ?? "").replace(/^the body does not fit: /, "").split("; ")) {
      const m = /^([\w.]+): (.*)$/.exec(part);
      if (!m || m[1] === "body") continue;
      const keys = m[1]!.split("."), f = keys.at(-1)!, why = m[2]!;
      const v = /expected (?:one of )?"([^"]+)"/.exec(why)?.[1] ?? (/expected array/.test(why) ? [pick(f)] : /expected (object|record)/.test(why) ? {} : /expected (number|int)/.test(why) ? 1 : /expected boolean/.test(why) ? true
        : /email/i.test(f + why) ? "x@example.com" : /url/i.test(f + why) ? "https://x.example.com/x" : /date|_on$|_at$/i.test(f) ? "2026-11-08" : /amount|cents|limit/i.test(f) ? "10.00" : f === "currency" ? "EUR" : f === "iban" ? "DE89370400440532013000" : f === "country" ? "DE" : /sha256/.test(f) ? "a1".repeat(32) : pick(f));
      let o: Record<string, unknown> | undefined = body;
      for (const k of keys.slice(0, -1)) { const n: unknown = o?.[k]; o = n && typeof n === "object" ? (n as Record<string, unknown>) : undefined; }
      if (o && JSON.stringify(o[f]) !== JSON.stringify(v)) { o[f] = v; moved = true; }
    }
    if (!moved) break;
  }
  return { body, answers };
}

/** Every route with an id in its path, with every kind of A's ids; returns what leaked and where A's id was told from nobody's. */
async function tryIds(routes: R[], which: ReadonlyMap<string, string>): Promise<{ leaks: string[]; told: string[]; tried: number }> {
  const leaks: string[] = [], told: string[] = [];
  let tried = 0;
  for (const r of routes) {
    const names = [...r.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!);
    let body: Record<string, unknown> | undefined;
    for (const [id, at] of which) {
      // The last place takes A's id; one before it takes B's own person, so that only the last is another company's.
      const fill = (v: string) => { let i = 0; return r.path.replace(/\{(\w+)\}/g, () => { i += 1; return encodeURIComponent(i < names.length ? B.owner : v); }); };
      const nobodys = likeButNobodys(id, taken);
      if (r.method !== "GET" && body === undefined) body = (await learn(r, fill(nobodys), () => nobodys)).body;
      const a = await send(r, fill(id), body), b = await send(r, fill(nobodys), body);
      tried += 1;
      leaks.push(...leaksIn(`${name(r)} with ${id} (${at})`, a, id));
      const same = (x: Answer, v: string) => `${x.status} ${x.status >= 400 ? x.text.split(v).join("*").split(encodeURIComponent(v)).join("*").replace(/"request_id":"[^"]*"/, "") : ""}`;
      // Once a minute's or a day's housekeeping aside, the same statements in the same order: no time tells either.
      const ran = (x: Answer) => x.reached.sql.map((s) => s.q).filter((q) => !/^\s*DELETE FROM \w+ WHERE \w+ <=? \?/.test(q)).join("\n");
      if (same(a, id) !== same(b, nobodys)) told.push(`${name(r)} with ${id} (${at}): ${same(a, id).slice(0, 200)} but nobody's: ${same(b, nobodys).slice(0, 200)}`);
      // Asked again before it counts: what a process does once (a table made, a cache filled) falls to whoever came first.
      else if (ran(a) !== ran(b) && ran(await send(r, fill(id), body)) !== ran(await send(r, fill(nobodys), body))) told.push(`${name(r)} with ${id} (${at}): other statements ran than for nobody's`);
    }
  }
  return { leaks: [...new Set(leaks)], told, tried };
}

describe("one company cannot reach another, on any route", () => {
  it("A has something to find: rows in nearly every table, and ids of many kinds that B does not have", async () => {
    const empty: string[] = [];
    for (const t of tables) if (!(await w.raw.first(`SELECT 1 AS x FROM ${t} WHERE tenant_id = ? LIMIT 1`, [A.id]))) empty.push(t);
    expect(tables.size).toBeGreaterThan(100);
    expect(empty.length, empty.join(", ")).toBeLessThanOrEqual(8);
    expect(ids.size).toBeGreaterThan(45);
    expect(connector).toMatch(/^pck_/);
  });

  it("no list, count, search or export shows A, asked plainly or with A's name, address and ids in the query", async () => {
    const leaks: string[] = [];
    let ok = 0;
    for (const r of PRIVATE.filter((x) => x.method === "GET" && !x.path.includes("{"))) {
      for (const q of ["", `?q=${A_MARK}`, "?q=GmbH&limit=1000", `?tenant=${A.id}&company=${A.slug}&tenant_id=${A.id}`, `?id=${ONLY_A.booked}&invoice=${ONLY_A.invoice}&invoice_id=${ONLY_A.booked}&proposal=${ONLY_A.proposal}`]) {
        const a = await send(r, r.path + q);
        if (q === "" && a.status === 200) ok += 1;
        leaks.push(...leaksIn(`${name(r)}${q}`, a, q));
      }
    }
    expect([...new Set(leaks)]).toEqual([]);
    expect(ok, "lists that answered B at all").toBeGreaterThan(60);
  }, 60_000);

  for (const part of [0, 1, 2, 3]) {
    it(`no route with an id in its path opens A's, or tells it from an id nobody has (${part + 1} of 4)`, async () => {
      const r = await tryIds(PRIVATE.filter((x) => x.path.includes("{")).filter((_x, i) => i % 4 === part), ids);
      expect(r.leaks).toEqual([]);
      expect(r.told).toEqual([]);
      expect(r.tried).toBeGreaterThan(20 * 45);
    }, 120_000);
  }

  it("no body with A's ids does anything to A", async () => {
    const leaks: string[] = [];
    let landed = 0;
    for (const r of PRIVATE.filter((x) => x.method !== "GET" && !x.path.includes("{") && !x.path.startsWith("/mcp"))) {
      let took = false;
      for (const v of [ONLY_A.booked, ONLY_A.invoice, ONLY_A.proposal, A.owner, A.cfo.id, A.ownerPasskey.credential_id, A.slug, A.id]) {
        for (const { a, sent } of (await learn(r, r.path, () => v)).answers) { took ||= a.status !== 400 && a.status !== 422; leaks.push(...leaksIn(`${name(r)} ${sent.slice(0, 120)}`, a, sent)); }
      }
      if (took) landed += 1;
    }
    expect([...new Set(leaks)]).toEqual([]);
    expect(landed, "routes whose body was learned as far as an answer other than 'does not fit'").toBeGreaterThan(60);
  }, 120_000);

  it("no tool or resource of the MCP server shows A to B's connector", async () => {
    const mcp: R = { method: "POST", path: "/mcp", need: "read" }, o = { key: connector, headers: {} };
    const call = (method: string, params: unknown) => send(mcp, "/mcp", { jsonrpc: "2.0", id: 1, method, params }, o);
    const tools = ((await call("tools/list", {})).json.result as { tools: { name: string; inputSchema: { properties?: Record<string, { type?: string; enum?: string[] }> } }[] }).tools;
    const leaks: string[] = [];
    let answered = 0;
    for (const t of tools) for (const v of ["", ONLY_A.booked, ONLY_A.invoice, ONLY_A.proposal, A_MARK, A.id, ...[...ids.keys()].slice(0, 12)]) {
      const args = v === "" ? {} : Object.fromEntries(Object.entries(t.inputSchema.properties ?? {}).filter(([, p]) => p.type === "string" && !p.enum).map(([k]) => [k, v]));
      const a = await call("tools/call", { name: t.name, arguments: args });
      if (a.status === 200 && a.json.result) answered += 1;
      leaks.push(...leaksIn(`tool ${t.name} ${v}`, a, v));
    }
    const listed = [...JSON.stringify([(await call("resources/list", {})).json, (await call("resources/templates/list", {})).json]).matchAll(/"uri(?:Template)?":"([^"]+)"/g)].map((m) => m[1]!);
    for (const u of listed) for (const v of u.includes("{") ? [ONLY_A.booked, ONLY_A.invoice, ONLY_A.proposal, ...[...ids.keys()].slice(0, 12)] : [""]) {
      leaks.push(...leaksIn(`resource ${u} ${v}`, await call("resources/read", { uri: u.replace(/\{\w+\}/g, encodeURIComponent(v)) }), v));
    }
    expect([...new Set(leaks)]).toEqual([]);
    expect(tools.length).toBeGreaterThan(10);
    expect(answered).toBeGreaterThan(tools.length);
    expect(listed.length).toBeGreaterThan(3);
  }, 60_000);

  it("no public route gives a stranger who holds one of A's ids anything A wrote", async () => {
    const leaks: string[] = [];
    for (const r of ROUTES.filter((x) => x.need === "public" && x.method === "GET" && x.path.includes("{"))) for (const id of ids.keys()) {
      const a = await send(r, r.path.replace(/\{\w+\}/g, encodeURIComponent(id)), undefined, { key: "", headers: {} });
      if (a.text.includes(A_MARK)) leaks.push(`${name(r)} with ${id}: ${a.text.slice(0, 200)}`);
    }
    expect(leaks).toEqual([]);
  }, 60_000);
});

describe("the machine finds a hole when there is one", () => {
  const invoices: R[] = [{ method: "GET", path: "/v1/invoices/{id}", need: "read" }];
  const onlyA = () => new Map([...ids].filter(([, at]) => at === "invoices.id"));
  async function broken<T>(change: (q: string, p: unknown[]) => [string, unknown[]], f: () => Promise<T>): Promise<T> {
    const was = { first: w.raw.first, all: w.raw.all };
    (w.raw as { all: unknown }).all = (q: string, p: unknown[] = []) => { const [q2, p2] = change(q, p); return was.all.call(w.raw, q2, p2 as never); };
    try { return await f(); } finally { Object.assign(w.raw, was); }
  }

  it("a read that forgot the company: the rows are seen, and so are the words", async () => {
    expect(onlyA().size).toBe(1);
    const r = await broken((q, p) => (/^SELECT \* FROM invoices WHERE tenant_id = \? AND id = \?/.test(q) ? [q.replace("tenant_id = ? AND ", ""), p.slice(1)] : [q, p]), () => tryIds(invoices, onlyA()));
    expect(r.leaks.join("\n")).toMatch(/rows of A were read/);
    expect(r.leaks.join("\n")).toMatch(/the answer carries A's data/);
    expect(r.told.join("\n")).toMatch(/but nobody's: 404/);
  });

  it("an answer that only admits the id exists", async () => {
    const handler = ROUTES.find((x) => name(x) === "GET /v1/invoices/{id}")!, was = handler.run;
    handler.run = async (x) => { const res = await was(x); return res.status === 404 && (await w.raw.first("SELECT 1 AS x FROM invoices WHERE id = ?", [x.params[0]!])) ? new Response(JSON.stringify({ error: "not yours" }), { status: 403, headers: { "content-type": "application/json" } }) : res; };
    try { expect((await tryIds(invoices, onlyA())).told.join("\n")).toMatch(/403 .*not yours/); } finally { handler.run = was; }
  });

  it("an answer that is the same but took one more statement", async () => {
    const handler = ROUTES.find((x) => name(x) === "GET /v1/invoices/{id}")!, was = handler.run;
    handler.run = async (x) => { const has = await w.raw.first("SELECT 1 AS x FROM invoices WHERE id = ?", [x.params[0]!]); if (has) await x.env.sql.first("SELECT COUNT(*) AS n FROM invoices WHERE tenant_id = ?", [B.id]); return was(x); };
    try { expect((await tryIds(invoices, onlyA())).told.join("\n")).toMatch(/other statements ran/); } finally { handler.run = was; }
  });
});
