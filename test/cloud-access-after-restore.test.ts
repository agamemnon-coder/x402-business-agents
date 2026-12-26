// A restore gives nobody an access back (P07-023; cloud/src/accessKept.ts, cloud/src/engine/approvalsKept.ts): Purser
// Cloud's database put back in time, a company imported from its backup, and an engine put back to before a signed
// payment was taken back. Refusals first: whoever was removed since signs in nowhere, no owner approves alone because
// a restore lost the CFO's newest passkey, and the payment that was cancelled never runs. No network.
import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { ACCESS_KINDS, ACCESS_READS, endAgainSql, type AccessRow } from "../cloud/src/accessKept.js";
import { companyHasCfo } from "../cloud/src/auth.js";
import { askLeave, openLeaves } from "../cloud/src/cfoGone.js";
import { keepOldPasskeyStmt } from "../cloud/src/cfoStop.js";
import { landLeaves } from "../cloud/src/eraseNow.js";
import { endMirroring, ENDED_TABLE, reapplyKeptEnds } from "../cloud/src/engine/approvalsKept.js";
import { nodeEngines } from "../cloud/src/engine/node.js";
import { importTenant } from "../cloud/src/restore.js";
import type { Sql, SqlValue } from "../cloud/src/store.js";
import type { DocStore } from "../src/ap/docStore.js";
import { closePaidElsewhere } from "../src/ap/paidElsewhere.js";
import { openDb, type DB } from "../src/db/open.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { approveWithinLimit } from "../src/policy/approvals.js";
import { ensureSecondKeyTables } from "../src/policy/secondKey.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { addPasskey, addPerson, ORIGIN, RP, signIn, TEST_CLOUD_DEFAULTS, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const open: TestCloud[] = [];
const cloud = (o?: Parameters<typeof testCloud>[0]) => { const c = testCloud(o); open.push(c); return c; };
afterEach(() => { for (const c of open.splice(0)) c.close(); });

const TABLES = new Set([...ACCESS_KINDS.map((k) => ACCESS_READS[k].table as string), "people_access", "tenants", "sessions", "security_events", "cfo_old_passkeys"]);
const tablesOf = async (sql: Sql) => new Set((await sql.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")).map((r) => r.name).filter((n) => TABLES.has(n)));
async function accessNow(sql: Sql): Promise<AccessRow[]> {
  const there = await tablesOf(sql), out: AccessRow[] = [];
  for (const kind of ACCESS_KINDS) if (there.has(ACCESS_READS[kind].table)) for (const r of await sql.all<{ t: string; ref: string; v: string }>(ACCESS_READS[kind].sql)) out.push({ kind, ...r });
  return out;
}
/** The tables that say who has access, as they are now; and put back later, as a restore in place does. */
async function point(sql: Sql) {
  const names = ["users", "people_access", "credentials", "api_keys", "enrolments", "sessions", "identity_links", "alert_targets"];
  const kept = new Map<string, Record<string, SqlValue>[]>();
  for (const n of names) if ((await tablesOf(sql)).has(n)) kept.set(n, await sql.all(`SELECT * FROM ${n}`));
  return async () => {
    for (const [n, rows] of kept) {
      await sql.run(`DELETE FROM ${n}`);
      for (const r of rows) await sql.run(`INSERT INTO ${n} (${Object.keys(r).join(", ")}) VALUES (${Object.keys(r).map(() => "?").join(", ")})`, Object.values(r));
    }
  };
}
const endAgain = async (sql: Sql, now: AccessRow[], only?: string) => sql.batch(endAgainSql(now, { at: "2026-11-09T10:00:00.000Z", tables: await tablesOf(sql), ...(only ? { only } : {}) }).map((q) => ({ sql: q })));
const refused = (c: TestCloud, slug: string, p: TestPerson["passkey"]) => expect(signIn(c, slug, p)).rejects.toThrow(/sign-in/);

describe("Purser Cloud's database put back in time", { timeout: 60_000 }, () => {
  it("a removed passkey, a person who left, a revoked key and an old session come back and are ended again; who stayed signs in", async () => {
    const c = cloud(), t = await c.tenant("northwind"), other = await c.tenant("southwind"), sql = c.env.sql;
    const cfo = await addPerson(c, "northwind", t.session, "cfo", "Carla"), left = await addPerson(c, "northwind", t.session, "accountant", "Lea");
    const second = await addPasskey(c, "northwind", t.session, t.owner);
    const back = await point(sql), before = await companyHasCfo(sql, t.id);
    // After the restore point: Lea is out, the owner's second passkey removed, the company's key revoked, a session signed out.
    await sql.run("INSERT INTO people_access (tenant_id, user_id, deactivated_at, deactivated_by, updated_at) VALUES (?, ?, 'x', 'u', 'x') ON CONFLICT(tenant_id, user_id) DO UPDATE SET deactivated_at = 'x'", [t.id, left.id]);
    await sql.run("DELETE FROM credentials WHERE credential_id = ?", [second.credential_id]);
    await sql.run("UPDATE api_keys SET revoked_at = 'x' WHERE tenant_id = ?", [t.id]);
    await sql.run("UPDATE users SET session_gen = session_gen + 1 WHERE tenant_id = ?", [t.id]);
    const now = await accessNow(sql);
    await back();
    // The restore alone: each of them is back in. This is what the rule is for.
    await signIn(c, "northwind", second); await signIn(c, "northwind", left.passkey);
    await endAgain(sql, now);
    await refused(c, "northwind", second);
    await refused(c, "northwind", left.passkey);
    expect((await c.req("GET", "/v1/me", { key: t.key })).status).toBe(401);
    expect((await c.req("GET", "/v1/me", { key: t.session })).status).toBe(401);
    // Everybody else signs in with what they have, in both companies; nothing of the other company was ended but its sessions.
    await signIn(c, "northwind", t.ownerPasskey); await signIn(c, "northwind", cfo.passkey);
    await signIn(c, "southwind", other.ownerPasskey);
    expect((await c.req("GET", "/v1/me", { key: other.key })).status).toBe(200);
    expect(await companyHasCfo(sql, t.id)).toBe(before);
    expect((await sql.all("SELECT name FROM sqlite_master WHERE name = 'restore_access_now'"))).toEqual([]);
  });

  it("the CFO's old passkey signs nothing, and the owner still does not approve in their place", async () => {
    const c = cloud(), t = await c.tenant("northwind"), sql = c.env.sql;
    const cfo = await addPerson(c, "northwind", t.session, "cfo", "Carla");
    const back = await point(sql);
    // A new phone after the restore point: the new passkey is lost by the restore, the old one comes back.
    const fresh = await addPasskey(c, "northwind", t.session, cfo.id);
    await sql.run("DELETE FROM credentials WHERE credential_id = ?", [cfo.passkey.credential_id]);
    const now = await accessNow(sql);
    await back();
    await endAgain(sql, now);
    await refused(c, "northwind", cfo.passkey);
    await refused(c, "northwind", fresh);
    // Nor under the name it has now.
    await refused(c, "northwind", { ...cfo.passkey, credential_id: `ENDED_${cfo.passkey.credential_id}` });
    expect(await companyHasCfo(sql, t.id)).toBe(true);
    const owner = await signIn(c, "northwind", t.ownerPasskey);
    expect(((await c.req("GET", "/v1/me", { key: owner })).json.scopes as string[])).not.toContain("approve");
    // The way back is the usual one: a new passkey, by an invite an owner starts.
    await signIn(c, "northwind", await addPasskey(c, "northwind", owner, cfo.id));
    // Twice is once: a second run ends nothing more.
    const keys = await sql.all("SELECT credential_id FROM credentials ORDER BY credential_id");
    await endAgain(sql, await accessNow(sql));
    expect(await sql.all("SELECT credential_id FROM credentials ORDER BY credential_id")).toEqual(keys);
  });

  it("a copy from before the company had a CFO: no owner approves alone at once, but 72 hours later (26 Dec 2026)", async () => {
    const c = cloud(), t = await c.tenant("northwind"), other = await c.tenant("southwind"), sql = c.env.sql;
    const back = await point(sql);
    await addPerson(c, "northwind", t.session, "cfo", "Carla");
    const now = await accessNow(sql);
    await back();
    expect(await companyHasCfo(sql, t.id)).toBe(false);
    c.clock.now = new Date("2026-11-09T10:00:00.000Z");
    await endAgain(sql, now);
    const me = async (slug: string, p: TestTenant) => (await c.req("GET", "/v1/me", { key: await signIn(c, slug, p.ownerPasskey) })).json as { approves: unknown; approves_from?: string };
    expect(await me("northwind", t)).toMatchObject({ approves: null, approves_from: "2026-11-12T10:00:00.000Z" });
    // A company that never had one is as it was.
    expect(await me("southwind", other)).toMatchObject({ approves: "owner_without_cfo" });
    c.clock.now = new Date("2026-11-12T10:00:00.000Z");
    expect(await me("northwind", t)).toMatchObject({ approves: "owner_without_cfo" });
  });

  it("the same where the company's CFO of now is one an owner deactivated: that CFO still kept the owners from approving", async () => {
    const c = cloud(), t = await c.tenant("northwind"), sql = c.env.sql, back = await point(sql);
    const cfo = await addPerson(c, "northwind", t.session, "cfo", "Carla");
    await sql.run("INSERT INTO people_access (tenant_id, user_id, deactivated_at, deactivated_by, updated_at) VALUES (?, ?, 'x', 'u', 'x') ON CONFLICT(tenant_id, user_id) DO UPDATE SET deactivated_at = 'x'", [t.id, cfo.id]);
    const now = await accessNow(sql);
    await back();
    c.clock.now = new Date("2026-11-09T10:00:00.000Z");
    await endAgain(sql, now);
    expect((await c.req("GET", "/v1/me", { key: await signIn(c, "northwind", t.ownerPasskey) })).json).toMatchObject({ approves: null, approves_from: "2026-11-12T10:00:00.000Z" });
  });

  it("a CFO's passkey an owner removed since still says no afterwards, and signs nobody in; one of somebody who is no CFO now does not", async () => {
    const c = cloud(), t = await c.tenant("northwind"), sql = c.env.sql;
    const cfo = await addPerson(c, "northwind", t.session, "cfo", "Carla"), was = await addPerson(c, "northwind", t.session, "cfo", "Wim Was");
    await addPasskey(c, "northwind", t.session, cfo.id);
    const back = await point(sql);
    await sql.run("DELETE FROM credentials WHERE credential_id IN (?, ?)", [cfo.passkey.credential_id, was.passkey.credential_id]);
    await sql.run("UPDATE users SET role = 'viewer' WHERE id = ?", [was.id]);
    const now = await accessNow(sql);
    await back();
    await endAgain(sql, now);
    await refused(c, "northwind", cfo.passkey);
    expect(await sql.all("SELECT credential_id, user_id FROM cfo_old_passkeys")).toEqual([{ credential_id: cfo.passkey.credential_id, user_id: cfo.id }]);
  });

  it("the same for a CFO an owner deactivated since: their removed passkey keeps its no", async () => {
    const c = cloud(), t = await c.tenant("northwind"), sql = c.env.sql, cfo = await addPerson(c, "northwind", t.session, "cfo", "Carla");
    await addPasskey(c, "northwind", t.session, cfo.id);
    const back = await point(sql);
    await sql.run("DELETE FROM credentials WHERE credential_id = ?", [cfo.passkey.credential_id]);
    await sql.run("INSERT INTO people_access (tenant_id, user_id, deactivated_at, deactivated_by, updated_at) VALUES (?, ?, 'x', 'u', 'x') ON CONFLICT(tenant_id, user_id) DO UPDATE SET deactivated_at = 'x'", [t.id, cfo.id]);
    const now = await accessNow(sql);
    await back();
    await endAgain(sql, now);
    await refused(c, "northwind", cfo.passkey);
    const x = Buffer.from(cfo.passkey.pk.key.qx.slice(2), "hex").toString("base64url");
    expect(await sql.all("SELECT credential_id, user_id, x FROM cfo_old_passkeys")).toEqual([{ credential_id: cfo.passkey.credential_id, user_id: cfo.id, x }]);
  });

  it("and where it was their only one: with no passkey left they are still the CFO it was taken from", async () => {
    const c = cloud(), t = await c.tenant("northwind"), sql = c.env.sql, cfo = await addPerson(c, "northwind", t.session, "cfo", "Carla"), other = await addPerson(c, "northwind", t.session, "cfo", "Wim Was");
    const back = await point(sql);
    for (const p of [cfo, other]) {
      const keep = keepOldPasskeyStmt(t.id, p.passkey.credential_id, "2026-11-08T13:00:00.000Z");
      await sql.run(keep.sql, keep.params);
      await sql.run("DELETE FROM credentials WHERE credential_id = ?", [p.passkey.credential_id]);
      await sql.run("INSERT INTO people_access (tenant_id, user_id, deactivated_at, deactivated_by, updated_at) VALUES (?, ?, 'x', 'u', 'x') ON CONFLICT(tenant_id, user_id) DO UPDATE SET deactivated_at = 'x'", [t.id, p.id]);
    }
    // One of them is no CFO any more: that one says nothing.
    await sql.run("UPDATE users SET role = 'viewer' WHERE id = ?", [other.id]);
    const now = await accessNow(sql);
    await back();
    await sql.run("DELETE FROM cfo_old_passkeys");
    await endAgain(sql, now);
    await refused(c, "northwind", cfo.passkey);
    const x = Buffer.from(cfo.passkey.pk.key.qx.slice(2), "hex").toString("base64url");
    expect(await sql.all("SELECT credential_id, user_id, x FROM cfo_old_passkeys")).toEqual([{ credential_id: cfo.passkey.credential_id, user_id: cfo.id, x }]);
  });

  it("a CFO's removal that waited in the older copy is closed: they may have stopped it since", async () => {
    const c = cloud(), t = await c.tenant("northwind"), sql = c.env.sql, cfo = await addPerson(c, "northwind", t.session, "cfo", "Carla");
    await askLeave(sql, { tenantId: t.id, person: cfo.id, by: t.owner, byUser: t.owner, caller: { kind: "session", principal: t.owner }, now: c.clock.now });
    expect(await openLeaves(sql, t.id)).toHaveLength(1);
    await endAgain(sql, await accessNow(sql));
    expect(await openLeaves(sql, t.id)).toEqual([]);
    expect(await landLeaves(c.env, new Date(c.clock.now.getTime() + 73 * 3_600_000))).toEqual({ erased: 0, dropped: 0 });
    expect(await companyHasCfo(sql, t.id)).toBe(true);
  });

  it("a CFO who became something else stands deactivated; any other role is the one of now", async () => {
    const c = cloud(), t = await c.tenant("northwind"), sql = c.env.sql;
    const cfo = await addPerson(c, "northwind", t.session, "cfo", "Carla"), acc = await addPerson(c, "northwind", t.session, "owner", "Otto");
    const back = await point(sql);
    await sql.run("UPDATE users SET role = 'viewer' WHERE id IN (?, ?)", [cfo.id, acc.id]);
    const now = await accessNow(sql);
    await back();
    await endAgain(sql, now);
    await refused(c, "northwind", cfo.passkey);
    expect(await companyHasCfo(sql, t.id)).toBe(true);
    expect(await sql.first("SELECT role FROM users WHERE id = ?", [acc.id])).toEqual({ role: "viewer" });
    await signIn(c, "northwind", acc.passkey);
  });

  it("an id that is none is refused, before anything is written", () => {
    expect(() => endAgainSql([{ kind: "passkey", t: "t", ref: "a\n; DROP TABLE users", v: "" }], { at: "x", tables: new Set(["users"]) })).toThrow(/not one/);
    expect(endAgainSql([{ kind: "person", t: "t'x", ref: "o'brien", v: "owner" }], { at: "x", tables: new Set(["users"]) })[2]).toContain("'o''brien'");
  });
});

describe("a company imported from its backup", { timeout: 60_000 }, () => {
  const backup = async (c: TestCloud, t: TestTenant) => (await c.req("GET", "/v1/export", { key: t.key })).json as Record<string, unknown>;

  it("where the company still stands, whoever left it since does not get in; the CFO of now does", async () => {
    const c = cloud(), t = await c.tenant("northwind"), sql = c.env.sql;
    const cfo = await addPerson(c, "northwind", t.session, "cfo", "Carla"), left = await addPerson(c, "northwind", t.session, "accountant", "Lea");
    const data = await backup(c, t);
    await sql.run("DELETE FROM credentials WHERE credential_id = ?", [left.passkey.credential_id]);
    const into = await c.tenant("northwind-2");
    await importTenant(sql, c.env.blobs, data, {}, { tenantId: into.id, now: c.clock.now });
    await refused(c, "northwind-2", left.passkey);
    await signIn(c, "northwind-2", cfo.passkey);
    await signIn(c, "northwind-2", into.ownerPasskey);
    // The company it came from is as it was.
    await signIn(c, "northwind", cfo.passkey);
  });

  it("elsewhere, nobody is let in unasked: refused without the people who are still there, and only they sign in", async () => {
    const a = cloud(), t = await a.tenant("northwind");
    const cfo = await addPerson(a, "northwind", t.session, "cfo", "Carla"), left = await addPerson(a, "northwind", t.session, "accountant", "Lea");
    const data = await backup(a, t), b = cloud(), into = await b.tenant("northwind-2");
    await expect(importTenant(b.env.sql, b.env.blobs, data, {}, { tenantId: into.id, now: b.clock.now })).rejects.toThrow(/ask the company.*nothing was restored/);
    expect(await b.env.sql.all("SELECT id FROM users WHERE tenant_id = ?", [into.id])).toHaveLength(1);
    await importTenant(b.env.sql, b.env.blobs, data, {}, { tenantId: into.id, now: b.clock.now, stillHere: { people: [t.owner] } });
    await signIn(b, "northwind-2", t.ownerPasskey);
    await refused(b, "northwind-2", left.passkey);
    // Nobody named the CFO: they stand deactivated, and still no owner approves alone.
    await refused(b, "northwind-2", cfo.passkey);
    expect(await companyHasCfo(b.env.sql, into.id)).toBe(true);
  });
});

describe("a restore that is cut off", { timeout: 60_000 }, () => {
  it("before the old access is ended, it has let nobody in", async () => {
    const c = cloud(), t = await c.tenant("northwind"), sql = c.env.sql;
    const left = await addPerson(c, "northwind", t.session, "accountant", "Lea");
    const data = (await c.req("GET", "/v1/export", { key: t.key })).json as Record<string, unknown>;
    await sql.run("DELETE FROM credentials WHERE credential_id = ?", [left.passkey.credential_id]);
    const into = await c.tenant("northwind-2");
    const cut: Sql = { ...sql, batch: async (s) => { if (s.some((x) => x.sql.includes("restore_access_now"))) throw new Error("the machine stopped"); return sql.batch(s); } };
    await expect(importTenant(cut, c.env.blobs, data, {}, { tenantId: into.id, now: c.clock.now })).rejects.toThrow(/stopped/);
    expect(await sql.all("SELECT id FROM users WHERE tenant_id = ? AND id = ?", [into.id, left.id])).toHaveLength(1);
    await refused(c, "northwind-2", left.passkey);
    await signIn(c, "northwind-2", into.ownerPasskey);
  });
});

describe("an engine put back to before a signed payment was taken back", { timeout: 60_000 }, () => {
  interface Proposal { id: string; terms_sha256: string; challenge: string }
  async function world() {
    const c = cloud({ engine: true }), ledgers = new Map<string, DB>(), kept = new Map<string, Buffer>();
    const docs: DocStore = { put: (sha, b) => { kept.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => kept.get(p)! };
    let copy: DB | null = null;
    const engines = () => nodeEngines({ sql: c.env.sql, blobs: c.env.blobs, rpId: RP, origin: ORIGIN, companyDefaults: { ...TEST_CLOUD_DEFAULTS }, onLedger: (id, l) => { ledgers.set(id, l); }, ledgerFor: () => copy, docsFor: () => docs });
    c.env.engine = engines();
    const t = await c.tenant("northwind"), phone = new FakeAuthenticator("platform");
    const s = await c.req("POST", "/v1/engine/passkey/start", { key: t.session });
    expect((await c.req("POST", "/v1/engine/passkey/finish", { key: t.session, body: { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
    const db = () => ledgers.get(t.id)!;
    return { c, t, phone, db, restart: (b?: Buffer) => { copy = new Database(b ?? (db() as unknown as { serialize(): Buffer }).serialize()) as unknown as DB; c.env.engine = engines(); } };
  }

  it("it goes back again before the engine acts, and nothing is paid on it", async () => {
    const w = await world(), { c, t } = w;
    w.db().prepare("INSERT INTO settings (key, value, updated_at) VALUES ('approval.cooldown_minutes', '30', 'x') ON CONFLICT(key) DO UPDATE SET value = '30'").run();
    const id = ((await c.req("POST", "/v1/engine/samples/clean", { key: t.session })).json.invoice as { id: string }).id;
    const p = (await c.req("POST", `/v1/engine/invoices/${id}/pay`, { key: t.session })).json.proposal as Proposal;
    const approved = await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: t.session, body: { terms_sha256: p.terms_sha256, credential: w.phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: 1 }) } });
    expect(approved.json, JSON.stringify(approved.json)).toMatchObject({ status: "approved" });
    const status = () => (w.db().prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(p.id) as { status: string }).status;
    expect(status()).toBe("APPROVED");
    const copy = (w.db() as unknown as { serialize(): Buffer }).serialize();
    const cancelled = await c.req("POST", `/v1/engine/proposals/${p.id}/cancel`, { key: t.session, body: {} });
    expect(cancelled.status, JSON.stringify(cancelled.json)).toBe(200);
    expect(await c.env.sql.all("SELECT tenant_id, terms_sha256 FROM approvals_ended WHERE terms_sha256 NOT LIKE 'bill:%'")).toEqual([{ tenant_id: t.id, terms_sha256: p.terms_sha256 }]);
    expect(await c.env.sql.all("SELECT tenant_id FROM approvals_ended WHERE terms_sha256 LIKE 'bill:%'")).toEqual([{ tenant_id: t.id }]);
    w.restart(copy);
    await c.req("GET", "/v1/engine", { key: t.session });
    expect(status()).toBe("NEEDS_REAPPROVAL");
    expect(w.db().prepare("SELECT COUNT(*) AS n FROM transfers").get()).toEqual({ n: 0 });
    // And code does not pay that bill alone afterwards, also within the limit: a person signs it.
    setSystemDefaultAloneLimit(w.db(), "5000.00");
    expect((await c.req("POST", "/v1/engine/sync", { key: t.key })).status).toBe(200);
    const asked = await c.req("POST", `/v1/engine/invoices/${id}/pay`, { key: t.session }), again = asked.json.proposal as Proposal;
    expect(again, JSON.stringify(asked.json)).toBeTruthy();
    expect(again.id).not.toBe(p.id);
    expect(approveWithinLimit(w.db(), { proposalId: again.id, agent: "test", rule: "within the limit", limit: { amount: "5000.00", currency: "EUR" } })).toMatchObject({ ok: false, reason: expect.stringContaining(`was refused before (${p.id}), so a person signs it`) });
    expect(w.db().prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(again.id)).toEqual({ status: "PENDING_APPROVAL" });
    expect(w.db().prepare("SELECT COUNT(*) AS n FROM transfers").get()).toEqual({ n: 0 });
  });

  it("a bill closed as paid another way after the copy was made: code does not pay it alone there either", async () => {
    const w = await world(), { c, t } = w;
    const id = ((await c.req("POST", "/v1/engine/samples/clean", { key: t.session })).json.invoice as { id: string }).id;
    const file = async (inv: string) => (await c.req("POST", `/v1/engine/invoices/${inv}/pay`, { key: t.session })).json.proposal as Proposal;
    const copy = (w.db() as unknown as { serialize(): Buffer }).serialize();
    // After the copy: closed as paid another way.
    closePaidElsewhere(w.db(), id, { by: "Carla", actor: "human", how: "own_bank", paidOn: null });
    expect((await c.req("POST", "/v1/engine/sync", { key: t.key })).status).toBe(200);
    w.restart(copy);
    await c.req("GET", "/v1/engine", { key: t.session });
    expect(w.db().prepare("SELECT COUNT(*) AS n FROM proposals").get()).toEqual({ n: 0 });
    setSystemDefaultAloneLimit(w.db(), "5000.00");
    const again = await file(id), alone = { agent: "test", rule: "within the limit", limit: { amount: "5000.00", currency: "EUR" } };
    expect(approveWithinLimit(w.db(), { proposalId: again.id, ...alone })).toMatchObject({ ok: false, reason: expect.stringContaining("was refused before") });
    expect(w.db().prepare("SELECT COUNT(*) AS n FROM transfers").get()).toEqual({ n: 0 });
    // Written into the copy once, however often it opens; the number itself is not kept outside.
    const lines = () => w.db().prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'bill.refused_before_restore'").get();
    expect(lines()).toEqual({ n: 1 });
    w.restart();
    await c.req("GET", "/v1/engine", { key: t.session });
    expect(lines()).toEqual({ n: 1 });
    expect(JSON.stringify(await c.env.sql.all("SELECT * FROM approvals_ended"))).not.toMatch(/BTX|Bergtex/i);
    // Not another company's: the same list opens nothing and closes nothing there.
    const other = openDb(":memory:");
    await reapplyKeptEnds({ db: other, sql: c.env.sql, tenantId: "t_other", otherLedger: null });
    expect(other.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'bill.refused_before_restore'").get()).toEqual({ n: 0 });
  });

  it("the first of one person's two keys: the security key alone does not finish what was cancelled", async () => {
    const w = await world(), { c, t } = w, yubi = new FakeAuthenticator("cross-platform");
    const s = await c.req("POST", "/v1/engine/security-key/start", { key: t.session });
    expect((await c.req("POST", "/v1/engine/security-key/finish", { key: t.session, body: { credential: yubi.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
    w.db().prepare("INSERT INTO settings (key, value, updated_at) VALUES ('approval.second_key_eur', '100.00', 'x') ON CONFLICT(key) DO UPDATE SET value = '100.00'").run();
    const id = ((await c.req("POST", "/v1/engine/samples/clean", { key: t.session })).json.invoice as { id: string }).id;
    const p = (await c.req("POST", "/v1/engine/batch", { key: t.session, body: { invoice_ids: [id] } })).json.proposal as Proposal;
    const sign = (a: FakeAuthenticator, counter: number) => c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: t.session, body: { terms_sha256: p.terms_sha256, credential: a.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter }) } });
    expect((await sign(w.phone, 1)).json).toMatchObject({ status: "second_key" });
    const copy = (w.db() as unknown as { serialize(): Buffer }).serialize();
    // Taken back while it waited for the second key.
    const no = await c.req("POST", `/v1/engine/proposals/${p.id}/cancel`, { key: t.session, body: {} });
    expect(no.status, JSON.stringify(no.json)).toBe(200);
    w.restart(copy);
    expect((await sign(yubi, 1)).json).not.toMatchObject({ status: "approved" });
    expect(w.db().prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(p.id)).toEqual({ status: "NEEDS_REAPPROVAL" });
    expect(w.db().prepare("SELECT COUNT(*) AS n FROM transfers").get()).toEqual({ n: 0 });
  });

  const ledger = (status: string, sha: string) => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO proposals (proposal_id, kind, terms_json, terms_sha256, created_by, status, expires_at, created_at) VALUES ('P-0001', 'supplier_payment', '{}', ?, 'x', ?, 'x', 'x')").run(sha, status);
    db.prepare("INSERT INTO approvals (proposal_id, decision, approver, approved_sha256, method, typed_prefix, created_at) VALUES ('P-0001', 'APPROVED', 'u', ?, 'passkey', '', 'x')").run(sha);
    return db;
  };
  const statusOf = (db: DB) => (db.prepare("SELECT status FROM proposals").get() as { status: string }).status;

  it("a new payment under the same number is another payment; another company's end is not this one's; a D1 that cannot be read stops the open", async () => {
    const c = cloud(), sql = c.env.sql, a = "a".repeat(64), b = "b".repeat(64);
    await reapplyKeptEnds({ db: ledger("NEEDS_REAPPROVAL", a), sql, tenantId: "t_1", otherLedger: null });
    const again = ledger("APPROVED", a), renumbered = ledger("APPROVED", b), theirs = ledger("APPROVED", a);
    expect((await reapplyKeptEnds({ db: again, sql, tenantId: "t_1", otherLedger: null })).sentBack).toEqual(["P-0001"]);
    expect(statusOf(again)).toBe("NEEDS_REAPPROVAL");
    expect((await reapplyKeptEnds({ db: renumbered, sql, tenantId: "t_1", otherLedger: null })).sentBack).toEqual([]);
    expect((await reapplyKeptEnds({ db: theirs, sql, tenantId: "t_2", otherLedger: null })).sentBack).toEqual([]);
    expect(statusOf(theirs)).toBe("APPROVED");
    const no = () => Promise.reject(new Error("D1 is unavailable"));
    await expect(reapplyKeptEnds({ db: ledger("APPROVED", a), sql: { ...sql, all: no }, tenantId: "t_1", otherLedger: null })).rejects.toThrow(/unavailable/);
  });

  it("the first of two signatures, on a payment or batch that was taken back later: it does not wait for the second one again", async () => {
    const sql = cloud().env.sql, a = "a".repeat(64), b = "b".repeat(64);
    const first = (status: string, sha: string, signed: string | null) => {
      const db = ledger(status, sha);
      db.prepare("DELETE FROM approvals").run();
      if (signed) db.prepare("INSERT INTO cosignatures (proposal_id, credential_id, person, approver, terms_sha256, assertion_sha256, created_at) VALUES ('P-0001', 'k', 'Carla', 'Carla', ?, 's', 'x')").run(signed);
      return db;
    };
    await reapplyKeptEnds({ db: first("SUPERSEDED", a, a), sql, tenantId: "t_1", otherLedger: null });
    // Never signed, or signed over other terms: nothing to keep.
    await reapplyKeptEnds({ db: first("SUPERSEDED", b, null), sql, tenantId: "t_1", otherLedger: null });
    await reapplyKeptEnds({ db: first("SUPERSEDED", b, a), sql, tenantId: "t_1", otherLedger: null });
    expect(await sql.all("SELECT terms_sha256 FROM approvals_ended")).toEqual([{ terms_sha256: a }]);
    const older = first("PENDING_APPROVAL", a, a);
    expect((await reapplyKeptEnds({ db: older, sql, tenantId: "t_1", otherLedger: null })).sentBack).toEqual(["P-0001"]);
    expect(statusOf(older)).toBe("NEEDS_REAPPROVAL");
  });

  it("the first of one person's two keys, the same; a ledger that never had a second key opens as before", async () => {
    const sql = cloud().env.sql, a = "a".repeat(64), b = "b".repeat(64);
    const first = (status: string, sha: string, signed: string) => {
      const db = ledger(status, sha);
      db.prepare("DELETE FROM approvals").run();
      ensureSecondKeyTables(db);
      db.prepare("INSERT INTO second_factors (proposal_id, credential_id, person, factor, terms_sha256, assertion_sha256, created_at) VALUES ('P-0001', 'k', 'Carla', 'passkey', ?, 's', 'x')").run(signed);
      return db;
    };
    await reapplyKeptEnds({ db: first("SUPERSEDED", b, a), sql, tenantId: "t_1", otherLedger: null });
    expect(await sql.all("SELECT terms_sha256 FROM approvals_ended")).toEqual([]);
    await reapplyKeptEnds({ db: first("SUPERSEDED", a, a), sql, tenantId: "t_1", otherLedger: null });
    expect(await sql.all("SELECT terms_sha256 FROM approvals_ended")).toEqual([{ terms_sha256: a }]);
    const older = first("PENDING_APPROVAL", a, a), without = ledger("APPROVED", b);
    expect((await reapplyKeptEnds({ db: older, sql, tenantId: "t_1", otherLedger: null })).sentBack).toEqual(["P-0001"]);
    expect(statusOf(older)).toBe("NEEDS_REAPPROVAL");
    expect(without.prepare("SELECT 1 FROM sqlite_master WHERE name = 'second_factors'").get()).toBeUndefined();
    expect((await reapplyKeptEnds({ db: without, sql, tenantId: "t_1", otherLedger: null })).sentBack).toEqual([]);
  });

  it("an end D1 refuses stands, is recorded, and is written after the next action; not while the ledger may be another company's", async () => {
    const c = cloud(), a = "a".repeat(64), db = ledger("APPROVED", a), d1 = { down: false };
    const sql: Sql = { ...c.env.sql, run: (q, p) => (d1.down && /INTO approvals_ended/.test(q) ? Promise.reject(new Error("D1 timed out")) : c.env.sql.run(q, p)) };
    const { known } = await reapplyKeptEnds({ db, sql, tenantId: "t_1", otherLedger: null });
    const api = endMirroring({ cancel: async () => { db.prepare("UPDATE proposals SET status = 'NEEDS_REAPPROVAL'").run(); return "cancelled"; }, look: async () => "seen" }, { sql, tenantId: "t_1", at: () => ({ db, ended: known }) });
    d1.down = true;
    expect(await api.cancel()).toBe("cancelled");
    expect(await sql.all("SELECT * FROM approvals_ended")).toEqual([]);
    d1.down = false;
    expect(await api.look()).toBe("seen");
    expect(await sql.all("SELECT terms_sha256 FROM approvals_ended")).toEqual([{ terms_sha256: a }]);
    await reapplyKeptEnds({ db: ledger("REJECTED", "c".repeat(64)), sql, tenantId: "t_3", otherLedger: async () => "another key" });
    expect(await sql.all("SELECT 1 FROM approvals_ended WHERE tenant_id = 't_3'")).toEqual([]);
    expect(readFileSync("cloud/migrations/0118_approvals_ended.sql", "utf8")).toContain(ENDED_TABLE);
    expect(readFileSync("cloud/migrations/0001_init.sql", "utf8")).toContain(ENDED_TABLE);
  });
});
