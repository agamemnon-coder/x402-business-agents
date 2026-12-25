// "Stop all payments" through Purser Cloud's routes (22 Dec 2026; src/policy/personStop.ts, cloud/src/engine/stopsKept.ts,
// docs/security/person-stop.md). Refusals first: nothing but an approval passkey over exactly this stop starts payments
// again; then who may stop, that it survives a restart and a restored ledger, and that it locks nobody out of making or
// recovering a signing key. No network.
import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { nodeEngines } from "../cloud/src/engine/node.js";
import { reapplyKeptStops, stopMirroring, STOPS_TABLE } from "../cloud/src/engine/stopsKept.js";
import type { Sql } from "../cloud/src/store.js";
import type { DocStore } from "../src/ap/docStore.js";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { PERSON_STOP_EVENTS, setPersonStop } from "../src/policy/personStop.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { addPerson, listedSession, ORIGIN, RP, TEST_CLOUD_DEFAULTS, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

interface Proposal { id: string; status: string; terms_sha256: string; challenge: string }
interface World { c: TestCloud; t: TestTenant; db: () => DB; d1: { silent: boolean }; restart(copy?: Buffer): void }
let open: TestCloud | null = null, counter = 0;
afterEach(() => { open?.close(); open = null; });

async function world(): Promise<World> {
  const c = testCloud({ engine: true });
  open = c;
  const real = c.env.sql, d1 = { silent: false };
  const say = <T>(q: string, f: () => Promise<T>): Promise<T> => (d1.silent && /payment_stops/.test(q) ? Promise.reject(new Error("D1 timed out")) : f());
  const sql: Sql = { ...real, run: (q, p) => say(q, () => real.run(q, p)), first: (q, p) => say(q, () => real.first(q, p)), all: (q, p) => say(q, () => real.all(q, p)), exec: (q) => say(q, () => real.exec(q)) };
  const ledgers = new Map<string, DB>(), kept = new Map<string, Buffer>();
  let copy: DB | null = null;
  const docs: DocStore = { put: (sha, b) => { kept.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => kept.get(p)! };
  const engines = () => nodeEngines({ sql, blobs: c.env.blobs, rpId: RP, origin: ORIGIN, now: () => c.clock.now, companyDefaults: TEST_CLOUD_DEFAULTS, onLedger: (id, l) => { ledgers.set(id, l); }, ledgerFor: () => copy, docsFor: () => docs });
  c.env.engine = engines();
  const t = await c.tenant("northwind");
  return { c, t, db: () => ledgers.get(t.id)!, d1, restart: (b) => { copy = new Database(b ?? (ledgers.get(t.id) as unknown as { serialize(): Buffer }).serialize()) as unknown as DB; c.env.engine = engines(); } };
}
const snapshot = (w: World) => (w.db() as unknown as { serialize(): Buffer }).serialize();
const call = (w: World, on: boolean, key = w.t.session) => w.c.req("POST", "/v1/engine/payment-stop", { key, body: { on } });
const standing = async (w: World, key = w.t.session) => (await w.c.req("GET", "/v1/engine", { key })).json.person_stop as { id: string; at: string; by: string; sent: number; waiting: number } | undefined;
async function signingKey(w: World, session = w.t.session): Promise<FakeAuthenticator> {
  const phone = new FakeAuthenticator("platform");
  const s = await w.c.req("POST", "/v1/engine/passkey/start", { key: session });
  const f = await w.c.req("POST", "/v1/engine/passkey/finish", { key: session, body: { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
  expect(f.status, JSON.stringify(f.json)).toBe(200);
  return phone;
}
const credential = (phone: FakeAuthenticator, p: Proposal) => phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter });
const approve = (w: World, p: Proposal, cred: unknown, key = w.t.session) => w.c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key, body: { terms_sha256: p.terms_sha256, credential: cred } });
const askStart = async (w: World): Promise<Proposal> => { const r = await call(w, false); expect(r.status, JSON.stringify(r.json)).toBe(200); return r.json.proposal as Proposal; };
const bill = async (w: World) => ((await w.c.req("POST", "/v1/engine/samples/clean", { key: w.t.session })).json.invoice as { id: string }).id;
const kept = (w: World) => w.c.env.sql.all<{ stop_id: string; lifted_at: string | null }>("SELECT stop_id, lifted_at FROM payment_stops WHERE tenant_id = ?", [w.t.id]);

describe("starting payments again, refused", { timeout: 60_000 }, () => {
  it("with a session only, an API key, an agent, a stranger's or a reused signature, or a signature for another stop", async () => {
    const w = await world();
    const phone = await signingKey(w);
    expect((await call(w, true)).status).toBe(200);
    const first = (await standing(w))!;
    // A session only asks: nothing changes until the approval passkey signs.
    const p = await askStart(w);
    expect((await standing(w))?.id).toBe(first.id);
    expect((await w.c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: w.t.session, body: { terms_sha256: p.terms_sha256, credential: {} } })).json.status).not.toBe("approved");
    // An API key, whatever its scopes, neither stops nor starts; the policy routes take no such key either.
    expect((await call(w, false, w.t.key)).status).toBe(403);
    expect((await call(w, true, w.t.key)).status).toBe(403);
    expect((await approve(w, p, credential(phone, p), w.t.key)).status).toBe(403);
    expect((await w.c.req("POST", "/v1/engine/policy/security", { key: w.t.session, body: { changes: [{ key: "person_stop", to: "off" }] } })).status).toBeGreaterThanOrEqual(400);
    // A stranger's passkey.
    expect((await approve(w, p, credential(new FakeAuthenticator("platform"), p))).json).toMatchObject({ status: "refused" });
    expect((await standing(w))?.id).toBe(first.id);
    // The real one starts payments again, once.
    const good = credential(phone, p);
    const other = await askStart(w);
    expect((await approve(w, p, good)).json).toMatchObject({ status: "approved" });
    expect(await standing(w)).toBeUndefined();
    // A second stop: the used signature, and one made for the first stop, lift nothing.
    expect((await call(w, true)).json).toMatchObject({ already: false });
    const second = (await standing(w))!;
    expect(second.id).not.toBe(first.id);
    expect((await approve(w, p, good)).json.status).not.toBe("approved");
    await approve(w, other, credential(phone, other));
    expect((await standing(w))?.id).toBe(second.id);
  });

  it("another company's owner sees no stop, and neither stops nor starts this company", async () => {
    const w = await world();
    const B = await w.c.tenant("southwind");
    await signingKey(w);
    const theirs = await signingKey(w, B.session);
    await call(w, true);
    expect(await standing(w, B.session)).toBeUndefined();
    const p = await askStart(w);
    expect((await approve(w, p, credential(theirs, p), B.session)).status).toBe(404);
    expect((await call(w, false, B.session)).status).toBe(409);
    expect(await standing(w)).toBeDefined();
  });

  it("an approved payment is not sent while it stands, and starting again sends nothing by itself", async () => {
    const w = await world();
    const phone = await signingKey(w);
    const id = await bill(w);
    const pay = (await w.c.req("POST", `/v1/engine/invoices/${id}/pay`, { key: w.t.session })).json.proposal as Proposal;
    await call(w, true);
    expect((await approve(w, pay, credential(phone, pay))).json).toMatchObject({ status: "approved", settled: { error: expect.stringMatching(/stopped_by_person/) } });
    expect((await w.c.req("POST", `/v1/engine/proposals/${pay.id}/retry`, { key: w.t.session })).json.settled ?? {}).not.toMatchObject({ paid: expect.anything() });
    const sent = () => w.db().prepare("SELECT COUNT(*) AS n FROM transfers WHERE transfer_id IS NOT NULL").get() as { n: number };
    expect(sent()).toEqual({ n: 0 });
    expect(await standing(w)).toMatchObject({ sent: 0, waiting: 1 });
    const p = await askStart(w);
    expect((await approve(w, p, credential(phone, p))).json).toMatchObject({ status: "approved" });
    expect(sent()).toEqual({ n: 0 });
    expect((await w.c.req("POST", `/v1/engine/proposals/${pay.id}/retry`, { key: w.t.session })).json).toMatchObject({ status: "retried" });
    expect(sent()).toEqual({ n: 1 });
  });
});

describe("who stops, and what they hear", { timeout: 60_000 }, () => {
  it("an owner and the CFO, at once and with no signing key; twice is one stop; every owner is told once who it was", async () => {
    const w = await world();
    const cfo = await addPerson(w.c, "northwind", w.t.session, "cfo", "Carla");
    // The company has a CFO now: its owner may stop, though only the CFO signs.
    const r = await call(w, true);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ already: false, sent: 0, waiting: 0 });
    expect((await call(w, true, cfo.session)).json).toMatchObject({ already: true, stop: r.json.stop });
    const told = ((await w.c.req("GET", "/v1/security/events", { key: w.t.session })).json.items as { kind: string; detail: Record<string, string> }[]).filter((e) => e.kind === "payments.stopped");
    expect(told).toHaveLength(1);
    expect(told[0]!.detail).toMatchObject({ name: (r.json.stop as { by: string }).by });
    // The owner may not start them again, and with no signing key nobody can: the answer says to make one.
    expect((await call(w, false)).status).toBe(403);
    expect((await call(w, false, cfo.session)).json).toMatchObject({ code: "no_approval_key" });
    // The stop makes no key easier or harder: the CFO makes theirs as always, then starts payments again.
    const phone = await signingKey(w, cfo.session);
    const lift = (await call(w, false, cfo.session)).json.proposal as Proposal;
    expect((await approve(w, lift, credential(phone, lift), cfo.session)).json).toMatchObject({ status: "approved" });
    expect(await standing(w)).toBeUndefined();
  });

  it("nobody else: a viewer, the clerk, or a Google sign-in", async () => {
    const w = await world();
    for (const role of ["viewer", "clerk", "accountant"] as const) expect((await call(w, true, (await addPerson(w.c, "northwind", w.t.session, role)).session)).status, role).toBe(403);
    const me = (await w.c.req("GET", "/v1/me", { key: w.t.session })).json.user as { id: string };
    const oidc = await listedSession(w.c, { tenantId: w.t.id, userId: me.id, role: "owner", via: "oidc" });
    expect((await call(w, true, oidc)).status).toBe(403);
    expect(await standing(w)).toBeUndefined();
  });

  it("every signing key gone: the existing recovery still makes one while payments are stopped", async () => {
    const w = await world();
    await signingKey(w);
    await call(w, true);
    // Every key revoked, as a completed owner recovery leaves them (src/engine/host.ts passkeyFinish, "restart").
    w.db().prepare("UPDATE passkeys SET status = 'REVOKED'").run();
    expect((await call(w, false)).json).toMatchObject({ code: "no_approval_key" });
    // The next key is made as with no stop, cools off as with no stop, and only then starts payments again.
    const next = await signingKey(w);
    const early = await askStart(w);
    expect((await approve(w, early, credential(next, early))).json).toMatchObject({ status: "refused" });
    expect(await standing(w)).toBeDefined();
    w.db().prepare("UPDATE engine_passkey_trust SET cooling_until = '2020-01-01T00:00:00.000Z'").run();
    const late = await askStart(w);
    const done = await approve(w, late, credential(next, late));
    expect(done.json, JSON.stringify(done.json)).toMatchObject({ status: "approved" });
    expect(await standing(w)).toBeUndefined();
  });
});

describe("a stop outlives the engine", { timeout: 60_000 }, () => {
  it("a restart, and a ledger restored to before the stop, stand stopped; a lifted stop does not come back", async () => {
    const w = await world();
    const phone = await signingKey(w);
    const before = snapshot(w);
    await call(w, true);
    const s = (await standing(w))!;
    w.restart();
    expect((await standing(w))?.id).toBe(s.id);
    w.restart(before);
    expect(await standing(w)).toMatchObject({ id: s.id, at: s.at });
    const p = await askStart(w);
    expect((await approve(w, p, credential(phone, p))).json).toMatchObject({ status: "approved" });
    expect(await kept(w)).toEqual([{ stop_id: s.id, lifted_at: expect.any(String) }]);
    w.restart(before);
    expect(await standing(w)).toBeUndefined();
  });

  it("D1 silent: the stop stands and answers all the same, and is written after the next action; an engine that cannot read it does not open", async () => {
    const w = await world();
    await standing(w);
    w.d1.silent = true;
    expect((await call(w, true)).status).toBe(200);
    w.restart();
    expect((await w.c.req("GET", "/v1/engine", { key: w.t.session })).status).toBeGreaterThanOrEqual(500);
    w.d1.silent = false;
    expect(await standing(w)).toBeDefined();
    expect(await kept(w)).toHaveLength(1);
  });

  it("its table is the migration's", () => {
    expect(readFileSync(new URL("../cloud/migrations/0050_payment_stops.sql", import.meta.url), "utf8")).toContain(STOPS_TABLE);
  });
});

describe("an engine whose company key is not accepted (cloud/src/engine/heldAtOpen.ts)", { timeout: 60_000 }, () => {
  const id = (c: string) => `ps-${c.repeat(32)}`, at = new Date("2026-12-24T10:00:00Z");
  const lift = (db: DB, stop: string) => audit(db, "human", PERSON_STOP_EVENTS.lifted, stop, {}, at);

  it("a stop lifted in it stays standing in D1, for the right engine to read, until the key is accepted", async () => {
    const w = await world(), sql = w.c.env.sql, db = openDb(":memory:"), key = { other: true };
    await sql.exec(STOPS_TABLE);
    await sql.run("INSERT INTO payment_stops (tenant_id, stop_id, stopped_at, stopped_by_id, lifted_at) VALUES (?, ?, ?, NULL, NULL)", [w.t.id, id("a"), at.toISOString()]);
    const open = await reapplyKeptStops({ db, sql, tenantId: w.t.id, otherLedger: async () => (key.other ? "another key" : null) });
    expect(open.kept).toEqual([id("a")]);
    const api = stopMirroring({ look: async () => null }, { sql, tenantId: w.t.id, at: () => ({ db, stops: open.known }) });
    lift(db, id("a"));
    await api.look();
    expect(await kept(w)).toEqual([{ stop_id: id("a"), lifted_at: null }]);
    key.other = false;
    await api.look();
    expect(await kept(w)).toEqual([{ stop_id: id("a"), lifted_at: expect.any(String) as string }]);
  });

  it("a stop set in it after it opened is written at once; one it held, also under a newer one, is not; a person's own stop D1 refused is written after the next action, and answered as theirs", async () => {
    const w = await world(), db = openDb(":memory:"), d1 = { down: false };
    const sql: Sql = { ...w.c.env.sql, run: (q, p) => (d1.down && /INTO payment_stops/.test(q) ? Promise.reject(new Error("D1 timed out")) : w.c.env.sql.run(q, p)) };
    setPersonStop(db, { id: id("b"), by: "Someone else", by_id: "u_other" }, at);
    const open = await reapplyKeptStops({ db, sql, tenantId: w.t.id, otherLedger: async () => "another key" });
    const api = stopMirroring({ look: async () => null, paymentStop: async (a: { by: string; by_id: string }) => setPersonStop(db, { id: id("d"), ...a }, at) }, { sql, tenantId: w.t.id, at: () => ({ db, stops: open.known }) });
    await api.look();
    expect(await kept(w)).toEqual([]);
    d1.down = true;
    expect(await api.paymentStop({ by: "Olga", by_id: "u_olga" })).toMatchObject({ already: false, stop: { id: id("b"), by: "Olga", by_id: "u_olga" } });
    expect(await kept(w)).toEqual([]);
    d1.down = false;
    await api.look();
    const rows = await sql.all("SELECT stop_id, stopped_by_id FROM payment_stops", []);
    expect(rows).toEqual([{ stop_id: id("b"), stopped_by_id: "u_olga" }]);
    lift(db, id("b"));
    await api.paymentStop({ by: "Olga", by_id: "u_olga" });
    expect((await kept(w)).map((r) => r.stop_id).sort()).toEqual([id("b"), id("d")]);
  });

  /** An engine opened on `db` with a key that is not accepted; opened again, it knows only what `db` and D1 hold. */
  const refusedEngine = async (w: World, db: DB, sql: Sql, stop: string, key = { other: true }) => {
    const open = await reapplyKeptStops({ db, sql, tenantId: w.t.id, otherLedger: async () => (key.other ? "another key" : null) });
    return stopMirroring({ look: async () => null, paymentStop: async (a: { by: string; by_id: string }) => setPersonStop(db, { id: stop, ...a }, at) }, { sql, tenantId: w.t.id, at: () => ({ db, stops: open.known }) });
  };
  const rows = (sql: Sql) => sql.all("SELECT stop_id, stopped_by_id FROM payment_stops ORDER BY stop_id", []);

  it("a stop a person set in it that D1 refused is not taken for one it held when it opens again: it is written, whatever it held at first", async () => {
    for (const held of [false, true]) {
      const w = await world(), db = openDb(":memory:"), d1 = { down: false };
      const sql: Sql = { ...w.c.env.sql, run: (q, p) => (d1.down && /INTO payment_stops/.test(q) ? Promise.reject(new Error("D1 timed out")) : w.c.env.sql.run(q, p)) };
      if (held) setPersonStop(db, { id: id("c"), by: "Someone else", by_id: "u_other" }, at);
      const first = await refusedEngine(w, db, sql, id("d"));
      if (held) lift(db, id("c"));
      d1.down = true;
      expect(await first.paymentStop({ by: "Olga", by_id: "u_olga" })).toMatchObject({ already: false, stop: { id: id("d") } });
      expect(await rows(sql)).toEqual([]);
      // Evicted before anything else happened. The next open has D1 again.
      d1.down = false;
      await refusedEngine(w, db, sql, id("e"));
      expect(await rows(sql)).toEqual([{ stop_id: id("d"), stopped_by_id: "u_olga" }]);
      open?.close(); open = null;
    }
  });

  it("nor is their stop lost when it stood stopped already: opened again it is written in their name, and pressing twice names them, never who set the one it held", async () => {
    const w = await world(), db = openDb(":memory:"), d1 = { down: false };
    const sql: Sql = { ...w.c.env.sql, run: (q, p) => (d1.down && /INTO payment_stops/.test(q) ? Promise.reject(new Error("D1 timed out")) : w.c.env.sql.run(q, p)) };
    setPersonStop(db, { id: id("b"), by: "Someone else", by_id: "u_other" }, at);
    const first = await refusedEngine(w, db, sql, id("d"));
    d1.down = true;
    await first.paymentStop({ by: "Olga", by_id: "u_olga" });
    d1.down = false;
    const again = await refusedEngine(w, db, sql, id("e"));
    expect(await rows(sql)).toEqual([{ stop_id: id("b"), stopped_by_id: "u_olga" }]);
    expect(await again.paymentStop({ by: "Piet", by_id: "u_piet" })).toMatchObject({ already: true, stop: { id: id("b"), by: "Olga", by_id: "u_olga" } });
    expect(await rows(sql)).toEqual([{ stop_id: id("b"), stopped_by_id: "u_olga" }]);
  });

  it("what it held stays held at every open, and is written once the key is accepted", async () => {
    const w = await world(), db = openDb(":memory:"), sql = w.c.env.sql, key = { other: true };
    setPersonStop(db, { id: id("b"), by: "Someone else", by_id: "u_other" }, at);
    for (let i = 0; i < 3; i += 1) await (await refusedEngine(w, db, sql, id("d"), key)).look();
    expect(await rows(sql)).toEqual([]);
    key.other = false;
    await refusedEngine(w, db, sql, id("d"), key);
    expect(await rows(sql)).toEqual([{ stop_id: id("b"), stopped_by_id: "u_other" }]);
  });
});
