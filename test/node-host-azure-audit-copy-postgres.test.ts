// The copy of the audit logs (cloud/node-host/azure/auditCopy.ts) against a real PostgreSQL on this machine, set up by the
// setup's own program: that its tables only grow, also for whoever owns them, that the server's role can do no more than
// add and read, and that a ledger older than its copy pays nothing. Skipped where PostgreSQL is not installed. What Azure
// adds (tokens, its administrator's role) is a stand-in: test/support/realPg.ts.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { azureAuditCopy, BROKEN_WORDS, olderWords, OPEN_WORDS, otherWords } from "../cloud/node-host/azure/auditCopy.js";
import { pgSession } from "../cloud/node-host/azure/auditCopyPg.js";
import { auditCopyJob } from "../cloud/node-host/azure/auditCopySetup.js";
import { ADD, DATABASE, NEWEST, NOT_NEXT, ONLY_GROWS, SERVER_ROLE } from "../cloud/node-host/azure/auditCopySql.js";
import type { TokenSource } from "../cloud/node-host/managedIdentity.js";
import { AuditLedgers, newest } from "./support/auditLedger.js";
import { certFor } from "./support/pgCert.js";
import { havePostgres, startPostgres, type RealPg } from "./support/realPg.js";

const HOST = "made-up.postgres.database.azure.com", OWNER = "purser-audit-owner", SERVER = "00000000-0000-4000-8000-00000000000a";
const TOKEN = `test.${"t".repeat(1800)}`;
const token: TokenSource = { get: async () => TOKEN, forget: () => undefined };
const env = { AZURE_AUDIT_COPY_HOST: HOST, AZURE_AUDIT_COPY_OWNER: OWNER, AZURE_AUDIT_COPY_OWNER_IDENTITY: "00000000-0000-4000-8000-00000000000b", AZURE_AUDIT_COPY_SERVER: SERVER };

describe.skipIf(!havePostgres)("the copy of the audit logs, on a real PostgreSQL", { timeout: 60_000 }, () => {
  const cert = havePostgres ? certFor(HOST) : { key: "", cert: "" }, ledgers = new AuditLedgers();
  let pg: RealPg;
  const where = () => ({ address: "127.0.0.1", port: pg.port, ca: cert.cert, token });
  const job = (...args: string[]) => auditCopyJob(args, env, where());
  const copies: { close(): void }[] = [];
  const copy = () => { const c = azureAuditCopy({ host: HOST, ...where() }); copies.push(c); return c; };
  /** What the database says to a statement: its code, or null when it did it. */
  const says = async (user: string, sql: string, values: string[] = []): Promise<string | null> => {
    const s = await pgSession({ host: HOST, user, database: DATABASE, ...where() });
    try { await s.run([{ sql, values }]); return null; } catch (e) { return (e as { code: string }).code; } finally { s.close(); }
  };
  const kept = (company: string) => pg.psql(`SELECT string_agg(restart || ':' || seq || ':' || row_hash, ',' ORDER BY restart, seq) FROM purser_audit.chain WHERE company = '${company}'`, DATABASE);

  beforeAll(async () => {
    pg = await startPostgres({ cert, owner: OWNER, token: TOKEN });
    expect(await job("set-up")).toEqual({ what: "set-up", role: "made", database: "made" });
  }, 60_000);
  afterAll(async () => { for (const c of copies) c.close(); ledgers.end(); await pg?.stop(); });

  it("is set up twice with the same outcome, and what is kept stays", async () => {
    const db = ledgers.make("t_twice0001", 3), c = await copy().follow("t_twice0001", db);
    expect(await c.refusal()).toBeNull();
    const before = kept("t_twice0001");
    expect(before.split(",")).toHaveLength(3);
    expect(await job("set-up")).toEqual({ what: "set-up", role: "there", database: "there" });
    expect(kept("t_twice0001")).toBe(before);
    expect(await c.refusal()).toBeNull();
  });

  it("holds the position and the hashes of every row, and no word of what a row says", async () => {
    const db = ledgers.make("t_whole0001", 450), c = await copy().follow("t_whole0001", db);
    ledgers.write(db, 2);
    await c.after();
    expect(kept("t_whole0001")).toBe((db.prepare("SELECT seq, row_hash FROM audit_log ORDER BY seq").all() as { seq: number; row_hash: string }[]).map((r) => `0:${r.seq}:${r.row_hash}`).join(","));
    const all = pg.psql("SELECT row_to_json(c) FROM purser_audit.chain AS c", DATABASE);
    expect(all).not.toContain("made-up");
    expect(Object.keys(JSON.parse(all.split("\n")[0]!) as object).sort()).toEqual(["company", "copied_at", "prev_hash", "restart", "row_hash", "seq"]);
  });

  it("an older ledger pays nothing, and neither does one that went on from there; the newest one goes on", async () => {
    const id = "t_older0001", db = ledgers.make(id, 5), c = await copy().follow(id, db), backup = ledgers.copyOf(db);
    ledgers.write(db, 4);
    expect(await c.refusal()).toBeNull();

    const old = ledgers.make(id, 0, backup), after = await copy().follow(id, old);
    expect(await after.refusal()).toBe(olderWords(9, 5));
    ledgers.write(old, 1);
    expect(await after.refusal()).toBe(olderWords(9, 6));
    ledgers.write(old, 7);
    expect(await after.refusal()).toBe(otherWords(9));
    // Nothing of it reached the copy, and the ledger that was copied still pays.
    expect(kept(id).split(",")).toHaveLength(9);
    expect(await c.refusal()).toBeNull();
    // An empty ledger in its place too.
    expect(await (await copy().follow(id, ledgers.make(id, 0))).refusal()).toBe(olderWords(9, 0));
    // Another company's copy says nothing of this one.
    expect(await (await copy().follow("t_other0001", ledgers.make("t_other0001", 2))).refusal()).toBeNull();
  });

  it("the same row accepted twice does not let these records go on from there a second time, unless a person says that it is a second time", async () => {
    const id = "t_accept002", db = ledgers.make(id, 4), at = newest(db), backup = ledgers.copyOf(db), c = await copy().follow(id, db);
    for (let twice = 0; twice < 2; twice++) expect(await job("accept", id, "4", at.hash)).toMatchObject({ restart: 1, row: 4 });
    ledgers.write(db, 3);
    expect(await c.refusal()).toBeNull();
    const back = await copy().follow(id, ledgers.make(id, 0, backup));
    await expect(job("accept", id, "4", at.hash)).rejects.toThrow("this row was accepted before, and the company went on from it: nothing was changed");
    expect(await back.refusal()).toBe(olderWords(7, 4));
    expect(await job("accept", id, "7", newest(db).hash)).toMatchObject({ restart: 2, row: 7 });
    await expect(job("accept", id, "4", at.hash)).rejects.toThrow("this row was accepted before");
    expect(await job("accept", id, "4", at.hash, "again")).toMatchObject({ restart: 3, row: 4 });
    expect(await back.refusal()).toBeNull();
  });
  it("a person accepts exactly one ledger: it goes on, any other stays refused, and the rows from before are still there", async () => {
    const id = "t_accept001", db = ledgers.make(id, 6), c = await copy().follow(id, db), backup = ledgers.copyOf(db);
    ledgers.write(db, 3);
    expect(await c.refusal()).toBeNull();
    const back = ledgers.make(id, 1, backup), b = await copy().follow(id, back), before = kept(id), at = newest(back);
    expect(await b.refusal()).toBe(olderWords(9, 7));
    expect(await job("look", id)).toEqual({ what: "look", company: id, restart: 0, row: 9, hash: newest(db).hash });
    expect(await job("accept", id, String(at.seq), at.hash)).toEqual({ what: "accept", company: id, restart: 1, row: 7, hash: at.hash });
    ledgers.write(back, 2);
    expect(await b.refusal()).toBeNull();
    // The one from before the restore is the older one now.
    expect(await c.refusal()).toBe(otherWords(9));
    expect(kept(id)).toBe(`${before},${(back.prepare("SELECT seq, row_hash FROM audit_log WHERE seq > 7 ORDER BY seq").all() as { seq: number; row_hash: string }[]).map((r) => `1:${r.seq}:${r.row_hash}`).join(",")}`);
    // And accepted ones are held to it as the first was.
    const again = ledgers.make(id, 0, backup), a = await copy().follow(id, again);
    expect(await a.refusal()).toBe(olderWords(9, 6));
    expect(await job("accept", id, "6", newest(again).hash)).toMatchObject({ restart: 2, row: 6 });
    // The first to go on from an accepted row is the one from then on, also before others that have that row.
    ledgers.write(again, 1);
    expect(await a.refusal()).toBeNull();
    expect(await b.refusal()).toBe(otherWords(7));
  });

  it("the server's role adds and reads, and nothing else", async () => {
    const id = "t_rights001", db = ledgers.make(id, 2);
    await (await copy().follow(id, db)).refusal();
    const h = "a".repeat(64);
    for (const sql of [
      "UPDATE purser_audit.chain SET row_hash = repeat('b', 64)", "DELETE FROM purser_audit.chain", "TRUNCATE purser_audit.chain", "TRUNCATE purser_audit.accepted",
      "DROP TABLE purser_audit.chain", "ALTER TABLE purser_audit.chain DISABLE TRIGGER ALL", "DROP TRIGGER chain_only_grows ON purser_audit.chain", "CREATE TABLE purser_audit.mine (x int)",
      `INSERT INTO purser_audit.accepted (company, restart, seq, row_hash) VALUES ('${id}', 1, 1, repeat('a', 64))`,
      `INSERT INTO purser_audit.chain (company, restart, seq, prev_hash, row_hash, copied_at) VALUES ('${id}', 0, 3, repeat('a', 64), repeat('a', 64), now())`,
      "SET ROLE azure_pg_admin", "CREATE ROLE another",
    ]) expect(await says(SERVER_ROLE, sql), sql).toBe("42501");
    expect(await says(SERVER_ROLE, "SELECT pg_catalog.pg_sleep(0)")).toBeNull();
    expect(await says(SERVER_ROLE, "SET session_replication_role = replica")).toBe("42501");
    // Not the next row, not linked, there already.
    for (const [seq, prev] of [["4", newest(db).hash], ["3", h], ["2", h], ["1", "0".repeat(64)]] as const) expect(await says(SERVER_ROLE, ADD, [id, "0", seq, prev, h])).toBe(NOT_NEXT);
    expect(await says(SERVER_ROLE, ADD, [id, "1", "1", "0".repeat(64), h])).toBe(NOT_NEXT);
  });

  it("the tables refuse a change to whoever asks, their owner and the superuser among them", async () => {
    await (await copy().follow("t_grows0001", ledgers.make("t_grows0001", 2))).refusal();
    const before = pg.psql("SELECT count(*) FROM purser_audit.chain", DATABASE);
    for (const sql of ["UPDATE purser_audit.chain SET row_hash = repeat('b', 64)", "DELETE FROM purser_audit.chain", "TRUNCATE purser_audit.chain", "TRUNCATE purser_audit.accepted"]) {
      expect(await says(OWNER, sql), sql).toBe(ONLY_GROWS);
      expect(() => pg.psql(`SET session_replication_role = replica; ${sql}`, DATABASE), sql).toThrow(/this table only grows/);
    }
    expect(pg.psql("SELECT count(*) FROM purser_audit.chain", DATABASE)).toBe(before);
  });

  it.each([
    ["a right to change", "GRANT UPDATE (row_hash) ON purser_audit.chain TO purser_server", "REVOKE UPDATE (row_hash) ON purser_audit.chain FROM purser_server"],
    ["a right to delete", "GRANT DELETE ON purser_audit.chain TO purser_server", "REVOKE DELETE ON purser_audit.chain FROM purser_server"],
    ["a right to accept", "GRANT INSERT (seq) ON purser_audit.accepted TO purser_server", "REVOKE INSERT (seq) ON purser_audit.accepted FROM purser_server"],
    ["the administrator's role", "GRANT azure_pg_admin TO purser_server", "REVOKE azure_pg_admin FROM purser_server"],
    ["the owner's role", `GRANT "${OWNER}" TO purser_server`, `REVOKE "${OWNER}" FROM purser_server`],
    ["the owner's role, which took its own rights away", `REVOKE ALL ON purser_audit.chain, purser_audit.accepted FROM "${OWNER}"; REVOKE azure_pg_admin FROM "${OWNER}"; GRANT "${OWNER}" TO purser_server`, `REVOKE "${OWNER}" FROM purser_server; GRANT azure_pg_admin TO "${OWNER}"; GRANT ALL ON purser_audit.chain, purser_audit.accepted TO "${OWNER}"`],
    ["one refusal switched off", "ALTER TABLE purser_audit.chain DISABLE TRIGGER chain_only_grows", "ALTER TABLE purser_audit.chain ENABLE ALWAYS TRIGGER chain_only_grows"],
    ["one refusal not for replays", "ALTER TABLE purser_audit.accepted ENABLE TRIGGER accepted_follows", "ALTER TABLE purser_audit.accepted ENABLE ALWAYS TRIGGER accepted_follows"],
  ])("a copy that could be rewritten from here proves nothing: %s, and nothing is paid until it is gone", async (_, open, shut) => {
    const db = ledgers.make("t_open00001", 0);
    pg.psql(open, DATABASE);
    try { expect(await (await copy().follow("t_open00001", db)).refusal()).toBe(OPEN_WORDS); } finally { pg.psql(shut, DATABASE); }
    expect(await (await copy().follow("t_open00001", db)).refusal()).toBeNull();
  });

  it("rows that do not say what their hashes say are not copied", async () => {
    const id = "t_forged001", db = ledgers.make(id, 3), c = await copy().follow(id, db);
    ledgers.write(db, 2);
    db.exec("DROP TRIGGER audit_log_no_update; UPDATE audit_log SET payload_json = '{\"said\":\"something else\"}' WHERE seq = 5");
    expect(await c.refusal()).toBe(BROKEN_WORDS);
    expect(kept(id).split(",")).toHaveLength(3);
  });

  it("the role of an identity that was made anew is not quietly given to it; an administrator's neither", async () => {
    await expect(auditCopyJob(["set-up"], { ...env, AZURE_AUDIT_COPY_SERVER: "00000000-0000-4000-8000-00000000000c" }, where())).rejects.toThrow("belongs to another identity");
    pg.psql("UPDATE public.entra SET isadmin = 1");
    try { await expect(job("set-up")).rejects.toThrow("is an administrator"); } finally { pg.psql("UPDATE public.entra SET isadmin = 0"); }
  });

  it("before the setup, and after the server restarted: nothing is paid, then it is, with no restart here", async () => {
    const id = "t_restart01", db = ledgers.make(id, 2), one = copy(), c = await one.follow(id, db);
    expect(await c.refusal()).toBeNull();
    // Every connection ended by the server: the next question opens one again.
    pg.psql("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'purser_server'");
    ledgers.write(db, 1);
    expect(await c.refusal()).toBeNull();
    expect(kept(id).split(",")).toHaveLength(3);
    pg.psql("ALTER ROLE purser_server NOLOGIN; SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'purser_server'");
    try { expect(await c.refusal()).toMatch(/^Purser could not ask the copy/); } finally { pg.psql("ALTER ROLE purser_server LOGIN"); }
    expect(await c.refusal()).toBeNull();
  });

  it("no company id reaches the database as anything but a value", async () => {
    const s = await pgSession({ host: HOST, user: SERVER_ROLE, database: DATABASE, ...where() });
    try { expect((await s.run([{ sql: NEWEST, values: ["x'; DROP TABLE purser_audit.chain; --"] }]))[0]!.rows).toEqual([["x'; DROP TABLE purser_audit.chain; --", "0", "0", "0".repeat(64)]]); } finally { s.close(); }
  });
});
