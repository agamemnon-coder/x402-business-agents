// The copy of the audit logs outside the server (cloud/node-host/azure/auditCopy.ts), against stand-ins on this machine: its
// settings, what it takes for an answer and what not, and what it does when none comes, in both places it can be kept in
// (test/support/copyStands.ts). And the small client of PostgreSQL's protocol (auditCopyPg.ts) under one of them; what is only the
// files' own is in test/node-host-azure-audit-copy-blobs.test.ts. The claim throughout: whatever is said, or not said, a payment
// goes on only when the copy clearly has this very ledger. test/node-host-azure-audit-copy-postgres.test.ts asks a real PostgreSQL.
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { rootCertificates } from "node:tls";
import { X509Certificate } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { auditCopyToken, azureAuditCopy, BROKEN_WORDS, CREATE_MS, olderWords, OPEN_WORDS, otherWords, readAuditCopySettings, UNREAD_BEFORE_CREATE_WORDS, UNREAD_WORDS } from "../cloud/node-host/azure/auditCopy.js";
import { pgSession, PgRefused, type PgOptions } from "../cloud/node-host/azure/auditCopyPg.js";
import { auditCopyJob } from "../cloud/node-host/azure/auditCopySetup.js";
import { ADD, NEWEST, RIGHTS } from "../cloud/node-host/azure/auditCopySql.js";
import type { TokenSource } from "../cloud/node-host/managedIdentity.js";
import { SettingsRefusedHere } from "../cloud/node-host/settings.js";
import { withAuditCopy, type CopiedLedger } from "../cloud/src/engine/auditCopied.js";
import { AuditLedgers, newest } from "./support/auditLedger.js";
import { COPY_URL } from "./support/fakeCopyBlobs.js";
import { STANDS, type CopyStand } from "./support/copyStands.js";
import { asks, BOUND, did, FakeAuditPg, msg, PARSED, READY, refused, row } from "./support/fakeAuditPg.js";
import { certFor, type Cert } from "./support/pgCert.js";

const HOST = "made-up.postgres.database.azure.com", CO = "t_copyunit01", IDENTITY = "00000000-0000-4000-8000-00000000000b";
const recorded = JSON.parse(readFileSync("test/fixtures/postgres-16-audit-copy.json", "utf8")) as Record<string, string>;
const real = (name: string): Buffer => Buffer.from(recorded[name]!, "base64");
const token = (): TokenSource & { forgot: number } => ({ forgot: 0, get: async () => "test.token", forget() { this.forgot++; } });

let cert: Cert, other: Cert, pg: FakeAuditPg;
const ledgers = new AuditLedgers(), closing: { close(): void }[] = [];
const where = (o: Partial<PgOptions> = {}) => ({ host: HOST, address: "127.0.0.1", port: pg.port, ca: cert.cert, timeoutMs: 400, token: token(), ...o });
const pgCopy = (o: { host?: string } = {}) => { const c = azureAuditCopy({ ...where(), ...o }); closing.push(c); return c; };
/** The stand of a test that is run for both places the copy can be kept in. */
let at: CopyStand;
const copy = (o: Parameters<CopyStand["copy"]>[0] = {}) => at.copy({ timeoutMs: 400, ...o });
const aStand = (stand: () => Promise<CopyStand>): void => { beforeEach(async () => { at = await stand(); }); afterEach(async () => { await at.stop(); }); };
const session = async (o: Partial<PgOptions> = {}) => { const s = await pgSession({ ...where(o), user: "someone", database: "db" }); closing.push(s); return s; };
/** What was logged, by event. */
let log: Record<string, unknown>[] = [];
const events = () => log.map((l) => l.event);

beforeAll(() => { cert = certFor(HOST); other = certFor("another.postgres.database.azure.com"); });
beforeEach(async () => {
  pg = await FakeAuditPg.start(cert);
  log = [];
  for (const level of ["log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation((s: unknown) => { log.push(JSON.parse(String(s)) as Record<string, unknown>); });
});
afterEach(async () => { vi.restoreAllMocks(); for (const c of closing.splice(0)) c.close(); await pg.stop(); });
afterAll(() => { ledgers.end(); });

describe("the settings of the copy", () => {
  const whole = { AZURE_AUDIT_COPY_HOST: HOST, AZURE_AUDIT_COPY_IDENTITY: IDENTITY }, files = { AZURE_AUDIT_COPY_BLOBS: COPY_URL, AZURE_AUDIT_COPY_IDENTITY: IDENTITY };
  it("none: it is off; both: it is on", () => {
    expect(readAuditCopySettings({ ORIGIN: "x", AZURE_AUDIT_COPY_HOST: " " })).toBeNull();
    expect(readAuditCopySettings(whole)).toEqual({ host: HOST, identity: IDENTITY });
    expect(readAuditCopySettings(files)).toEqual({ blobs: COPY_URL, identity: IDENTITY });
  });
  it.each([
    ["no identity", { AZURE_AUDIT_COPY_HOST: HOST }, "AZURE_AUDIT_COPY_IDENTITY is not set"],
    ["no host", { AZURE_AUDIT_COPY_IDENTITY: IDENTITY }, "AZURE_AUDIT_COPY_HOST is not set"],
    ["another host than one of Azure's", { ...whole, AZURE_AUDIT_COPY_HOST: "db.example.com" }, "AZURE_AUDIT_COPY_HOST is not"],
    ["a host with more in it", { ...whole, AZURE_AUDIT_COPY_HOST: `${HOST}:5432` }, "AZURE_AUDIT_COPY_HOST is not"],
    ["a name that only ends like it", { ...whole, AZURE_AUDIT_COPY_HOST: `a.b.${HOST}` }, "AZURE_AUDIT_COPY_HOST is not"],
    ["an identity that is none", { ...whole, AZURE_AUDIT_COPY_IDENTITY: "purser-server" }, "AZURE_AUDIT_COPY_IDENTITY is not"],
    ["both places at once", { ...whole, ...files }, "AZURE_AUDIT_COPY_BLOBS and AZURE_AUDIT_COPY_HOST are both set"],
    ["files and no identity", { AZURE_AUDIT_COPY_BLOBS: COPY_URL }, "AZURE_AUDIT_COPY_IDENTITY is not set"],
    ["another container", { ...files, AZURE_AUDIT_COPY_BLOBS: COPY_URL.replace("audit-copy", "backups") }, "AZURE_AUDIT_COPY_BLOBS is not"],
    ["a container with more behind it", { ...files, AZURE_AUDIT_COPY_BLOBS: `${COPY_URL}?sv=made-up` }, "AZURE_AUDIT_COPY_BLOBS is not"],
    ["one over http", { ...files, AZURE_AUDIT_COPY_BLOBS: COPY_URL.replace("https", "http") }, "AZURE_AUDIT_COPY_BLOBS is not"],
    ["one that is not in Azure's storage", { ...files, AZURE_AUDIT_COPY_BLOBS: "https://blob.core.windows.net.example.com/audit-copy" }, "AZURE_AUDIT_COPY_BLOBS is not"],
    ["a name nobody knows", { ...whole, AZURE_AUDIT_COPY_PASSWORD: "made up" }, "AZURE_AUDIT_COPY_PASSWORD is no setting"],
  ])("refuses the start with %s, and never repeats a value", (_, env, words) => {
    let e: unknown;
    try { readAuditCopySettings(env); } catch (x) { e = x; }
    expect(e).toBeInstanceOf(SettingsRefusedHere);
    expect((e as Error).message).toContain(words);
    for (const v of ["db.example.com", "made up", ":5432", "purser-server", "/backups", "sv=", "http://", "example.com"]) expect((e as Error).message).not.toContain(v);
  });
  it("the factory itself takes no other server either", () => { expect(() => pgCopy({ host: "127.0.0.1" })).toThrow("not one of Azure's"); });
});

describe("the way in", () => {
  it("the token is asked for this database, by the identity that was named", async () => {
    const asked: string[] = [], at = createServer((q, a) => { asked.push(q.url!); a.end(JSON.stringify({ access_token: "test.token", expires_on: String(Math.floor(Date.now() / 1000) + 3600) })); });
    await new Promise<void>((ok) => { at.listen(0, "127.0.0.1", ok); });
    try {
      const t = auditCopyToken({ host: HOST, identity: IDENTITY }, { IDENTITY_ENDPOINT: `http://127.0.0.1:${(at.address() as AddressInfo).port}/token`, IDENTITY_HEADER: "made up" });
      expect(await t.get()).toBe("test.token");
      expect(Object.fromEntries(new URL(asked[0]!, "http://x").searchParams)).toMatchObject({ resource: "https://ossrdbms-aad.database.windows.net", client_id: IDENTITY });
    } finally { at.close(); }
  });
  it("TLS first, for exactly this name; then the token, and only there", async () => {
    const s = await session();
    expect(pg.before).toEqual([Buffer.from("0000000804d2162f", "hex")]);
    expect(pg.started[0]).toMatchObject({ user: "someone", database: "db", synchronous_commit: "on", search_path: "pg_catalog", client_encoding: "UTF8" });
    expect(pg.tokens).toEqual(["test.token"]);
    expect(s.open).toBe(true);
  });
  it.each([
    ["has no TLS", (): void => { pg.tls = Buffer.from("N"); }, {}, "the server has no TLS"],
    ["answers with an error before TLS", (): void => { pg.tls = refused("08P01"); }, {}, "more than its answer before TLS"],
    ["is given words before TLS by someone in between", (): void => { pg.tls = Buffer.concat([Buffer.from("S"), asks(0), READY]); }, {}, "more than its answer before TLS"],
    ["speaks only an older TLS", (): void => { pg.version = "TLSv1.2"; }, {}, "TLS did not come about"],
    ["has a certificate for another name", (): void => undefined, { host: "third.postgres.database.azure.com" }, "TLS did not come about (ERR_TLS_CERT_ALTNAME_INVALID)"],
    ["has a certificate nobody vouches for", (): void => undefined, { ca: undefined }, "TLS did not come about (DEPTH_ZERO_SELF_SIGNED_CERT)"],
    ["never says a word", (): void => { pg.answers = false; }, {}, "no answer in time"],
  ] as const)("a server that %s never sees the token", async (_, make, o, words) => {
    make();
    const t = token(), got = vi.spyOn(t, "get");
    await expect(session({ ...o, token: t } as Partial<PgOptions>)).rejects.toThrow(words);
    expect(got).toHaveBeenCalledTimes(1);
    expect(pg.started).toEqual([]);
    expect(pg.tokens).toEqual([]);
    await vi.waitFor(() => { expect(pg.connections).toBe(0); });
  });
  it("another authority's certificate for this very name is no better", async () => {
    await expect(session({ ca: other.cert })).rejects.toThrow("TLS did not come about");
    expect(pg.started).toEqual([]);
  });
  it.each([
    ["asks for nothing", (): void => { pg.how = Buffer.concat([asks(0), READY]); }, "without asking who we are"],
    ["asks for a password it knows (SCRAM)", (): void => { pg.how = msg("R", Buffer.concat([Buffer.from([0, 0, 0, 10]), Buffer.from("SCRAM-SHA-256\0\0")])); }, "does not ask for an identity's token"],
    ["asks for a password's MD5", (): void => { pg.how = msg("R", Buffer.from([0, 0, 0, 5, 1, 2, 3, 4])); }, "does not ask for an identity's token"],
    ["offers another version of the protocol", (): void => { pg.how = msg("v", Buffer.alloc(8)); }, "at the sign-in"],
  ])("a server that %s is not the one meant, and does not get the token", async (_, make, words) => {
    make();
    await expect(session()).rejects.toThrow(words);
    expect(pg.tokens).toEqual([]);
  });
  it.each([
    ["asks for more after the token", (): void => { pg.welcome = Buffer.concat([asks(3)]); }, "asked for more"],
    ["is not ready after it", (): void => { pg.welcome = Buffer.concat([asks(0), msg("Z", "T")]); }, "after the sign-in"],
    ["says nothing after it", (): void => { pg.welcome = Buffer.alloc(0); }, "no answer in time"],
    ["never stops talking", (): void => { pg.welcome = Buffer.concat([asks(0), ...Array.from({ length: 60 }, () => msg("N", Buffer.alloc(10_000)))]); }, "too long"],
  ])("a server that %s is left", async (_, make, words) => {
    make();
    await expect(session()).rejects.toThrow(words);
    await vi.waitFor(() => { expect(pg.connections).toBe(0); });
  });
  it("a token the server refuses is forgotten, so the next sign-in brings a new one; no other failure forgets it", async () => {
    pg.welcome = real("wrong_token").subarray(9);
    const t = token();
    await expect(session({ token: t })).rejects.toThrow("the database refused it (28P01)");
    expect(t.forgot).toBe(1);
    pg.welcome = refused("53300");
    await expect(session({ token: t })).rejects.toThrow("(53300)");
    expect(t.forgot).toBe(1);
  });
  it("this Node knows both authorities Azure's PostgreSQL is signed by", () => {
    const names = rootCertificates.map((c) => new X509Certificate(c).subject);
    for (const cn of ["CN=DigiCert Global Root G2", "CN=Microsoft RSA Root Certificate Authority 2017"]) expect(names.some((n) => n.split("\n").includes(cn)), cn).toBe(true);
  });
});

describe("what a real PostgreSQL 16 sent", () => {
  const answer = async (sent: Buffer, steps: Parameters<Awaited<ReturnType<typeof session>>["run"]>[0]) => {
    pg.instead = () => sent;
    const s = await session();
    try { return await s.run(steps); } finally { s.close(); }
  };
  const [Z, A, B] = ["0", "a", "b"].map((c) => c.repeat(64)) as [string, string, string];
  const two = [{ sql: ADD, values: [CO, "0", "1", Z, A] }, { sql: ADD, values: [CO, "0", "2", A, B] }], one = [{ sql: NEWEST, values: [CO] }];

  it("is read as what it says", async () => {
    pg.welcome = real("sign_in").subarray(9);
    expect(await answer(real("rights"), [{ sql: RIGHTS }])).toEqual([{ rows: [["false", "6"]], did: "SELECT 1" }]);
    expect(await answer(real("nothing_yet"), one)).toEqual([{ rows: [["t_recorded1", "0", "0", Z]], did: "SELECT 1" }]);
    expect(await answer(real("newest"), one)).toEqual([{ rows: [["t_recorded1", "0", "2", B]], did: "SELECT 1" }]);
    expect(await answer(real("two_added"), two)).toEqual([{ rows: [], did: "INSERT 0 1" }, { rows: [], did: "INSERT 0 1" }]);
    await expect(answer(real("not_next"), two)).rejects.toMatchObject({ name: "PgRefused", code: "PU001", message: "the database refused it (PU001)" });
    await expect(answer(real("not_allowed"), [{ sql: "DELETE FROM purser_audit.chain" }])).rejects.toMatchObject({ code: "42501" });
  });

  it("in single bytes, it is the same", async () => {
    pg.instead = () => null;
    const s = await session();
    const done = s.run(one);
    await vi.waitFor(() => { expect(pg.asked).toHaveLength(1); });
    // Through the stand-in's own socket, a byte at a time.
    for (const b of real("newest")) pg.say(Buffer.from([b]));
    expect(await done).toEqual([{ rows: [["t_recorded1", "0", "2", B]], did: "SELECT 1" }]);
  });

  it("cut off anywhere, it is no answer", async () => {
    const whole = real("two_added");
    for (let n = 0; n < whole.length; n++) {
      pg.instead = () => whole.subarray(0, n);
      const s = await session({ timeoutMs: 400 }), run = s.run(two).then(() => "done", (e: unknown) => (e as Error).message);
      await vi.waitFor(() => { expect(pg.asked.length).toBeGreaterThan(n); });
      pg.cut();
      expect(await run, `${n} bytes`).toMatch(/closed|failed/);
      expect(s.open).toBe(false);
    }
  }, 30_000);

  it("with any one byte of it changed, rows are never taken for copied when the server did not say so", async () => {
    const whole = real("two_added"), taken: number[] = [];
    for (let n = 0; n < whole.length; n++) {
      const bad = Buffer.from(whole);
      bad[n]! ^= 0x01;
      pg.instead = () => bad;
      const s = await session({ timeoutMs: 40 });
      const done = await s.run(two).catch(() => null);
      // What the guard asks for (auditCopy.ts): each step's own "INSERT 0 1".
      if (done && done.length === 2 && done.every((d) => d.did === "INSERT 0 1")) taken.push(n);
      s.close();
    }
    expect(taken).toEqual([]);
  }, 30_000);
});

describe("what is no answer", () => {
  const ask = [{ sql: NEWEST, values: [CO] }], good = row(CO, "0", "0", "0".repeat(64));
  it.each([
    ["a message of a length that cannot be", Buffer.from([0x31, 0, 0, 0, 3]), "no message of PostgreSQL's"],
    ["a negative length", Buffer.from([0x31, 0xff, 0xff, 0xff, 0xff]), "no message of PostgreSQL's"],
    ["a message of a gigabyte", Buffer.from([0x44, 0x40, 0, 0, 0]), "no message of PostgreSQL's"],
    ["a row before the question was taken", Buffer.concat([good, READY]), "(D)"],
    ["a row whose values are longer than it is", Buffer.concat([PARSED, BOUND, msg("D", Buffer.from([0, 1, 0, 0, 0, 9, 0x30])), did("SELECT 1"), READY]), "a row could not be read"],
    ["a row with something behind it", Buffer.concat([PARSED, BOUND, msg("D", Buffer.concat([good.subarray(5), Buffer.from("x")])), did("SELECT 1"), READY]), "a row could not be read"],
    ["a row cut short", Buffer.concat([PARSED, BOUND, msg("D", Buffer.from([0, 2, 0, 0])), did("SELECT 1"), READY]), "a row could not be read"],
    ["rows without end", Buffer.concat([PARSED, BOUND, ...Array.from({ length: 11 }, () => good), did("SELECT 11"), READY]), "too many rows"],
    ["the way to a copy of the whole table", Buffer.concat([PARSED, BOUND, msg("H", Buffer.alloc(3)), READY]), "(H)"],
    ["a message from another client", Buffer.concat([PARSED, BOUND, msg("A", Buffer.alloc(6)), READY]), "(A)"],
    ["a transaction left open", Buffer.concat([PARSED, BOUND, good, did("SELECT 1"), msg("Z", "T")]), "at the end"],
    ["an error with a transaction left open", Buffer.concat([PARSED, refused("42501"), msg("Z", "E")]), "after a refusal"],
    ["half an answer, and then nothing", Buffer.concat([PARSED, BOUND, good, did("SELECT 1")]), "no answer in time"],
  ])("%s: the question failed, and the connection is not used again", async (_, sent, words) => {
    pg.instead = () => sent;
    const s = await session();
    await expect(s.run(ask)).rejects.toThrow(words);
    expect(s.open).toBe(false);
    await expect(s.run(ask)).rejects.toThrow("the connection was closed");
    expect(pg.asked).toHaveLength(1);
  });
  it("notices and settings in between are passed over; a refusal leaves the connection as it was", async () => {
    const s = await session();
    pg.instead = (_, own) => Buffer.concat([msg("N", "SNOTICE\0\0"), PARSED, msg("S", "TimeZone\0UTC\0"), own().subarray(PARSED.length)]);
    expect((await s.run(ask))[0]!.rows).toEqual([[CO, "0", "0", "0".repeat(64)]]);
    pg.instead = () => Buffer.concat([PARSED, BOUND, refused("57014"), READY]);
    await expect(s.run(ask)).rejects.toBeInstanceOf(PgRefused);
    pg.instead = null;
    expect(await s.run(ask)).toHaveLength(1);
  });
  it("words nobody asked for are never taken for the next answer: the connection is left, and the question asked on a new one", async () => {
    const s = await session();
    await s.run(ask);
    pg.say(Buffer.concat([PARSED, BOUND, row(CO, "0", "7", "a".repeat(64)), did("SELECT 1"), READY]));
    await new Promise((ok) => setTimeout(ok, 50));
    await expect(s.run(ask)).rejects.toThrow("spoke without being asked");
    const db = ledgers.make(CO, 1), c = await pgCopy().follow(CO, db);
    pg.say(Buffer.concat([PARSED, BOUND, row(CO, "0", "7", "a".repeat(64)), did("SELECT 1"), READY]));
    await new Promise((ok) => setTimeout(ok, 50));
    expect(await c.refusal()).toBeNull();
  });
  it("two questions at once, and a value with a zero byte in the statement, are refused here", async () => {
    const s = await session(), first = s.run(ask);
    await expect(s.run(ask)).rejects.toThrow("two questions at once");
    await first;
    await expect(s.run([{ sql: "SELECT 1\0", values: [] }])).rejects.toThrow("a zero byte");
    expect(pg.asked).toHaveLength(1);
  });
});

describe.each(STANDS)("the ledger and its copy (%s)", (_, stand) => {
  aStand(stand);
  it("each row goes to the copy, once, and a payment goes on only then", async () => {
    const db = ledgers.make(CO, 3), c = await copy().follow(CO, db);
    expect(at.newest(CO)).toEqual({ restart: 0, ...newest(db) });
    ledgers.write(db, 2);
    expect(await c.refusal()).toBeNull();
    expect(at.rows(CO).map((r) => r.hash)).toEqual((db.prepare("SELECT row_hash AS h FROM audit_log ORDER BY seq").all() as { h: string }[]).map((r) => r.h));
    // Nothing of a row's own words is ever sent.
    const sent = at.sent();
    for (const word of ["made-up", "test.row", "S-1", "system"]) expect(sent).not.toContain(word);
  });
  it("after an action nothing is asked when nothing was written; what was written goes along", async () => {
    const db = ledgers.make(CO, 1), c = await copy().follow(CO, db), before = at.asked.length;
    for (let i = 0; i < 20; i++) await c.after();
    expect(at.asked).toHaveLength(before);
    ledgers.write(db, 1);
    await c.after();
    expect(at.newest(CO).seq).toBe(2);
  });
  it("before a payment it is always asked, also when nothing was written here", async () => {
    const db = ledgers.make(CO, 2), c = await copy().follow(CO, db);
    expect(await c.refusal()).toBeNull();
    // Another host went on with this company meanwhile.
    at.put(CO, [...at.rows(CO), { restart: 0, seq: 3, prev: newest(db).hash, hash: "c".repeat(64) }]);
    expect(await c.refusal()).toBe(olderWords(3, 2));
  });
  it("older, other and forged ledgers are refused, nothing of them is copied, and it is said in the log with both rows", async () => {
    const db = ledgers.make(CO, 4), c = await copy().follow(CO, db), backup = ledgers.copyOf(db);
    ledgers.write(db, 2);
    await c.after();
    const top = at.newest(CO), old = ledgers.make(CO, 0, backup), o = await copy().follow(CO, old);
    expect(await o.refusal()).toBe(olderWords(6, 4));
    expect(await o.refusal()).toBe(olderWords(6, 4));
    const said = log.filter((l) => l.event === "audit_copy_refused");
    expect(said).toEqual([expect.objectContaining({ level: "error", tenant: CO, why: "older", restart: 0, copy_row: 6, copy_hash: top.hash, ledger_row: 4, ledger_hash: newest(old).hash })]);
    ledgers.write(old, 3);
    expect(await o.refusal()).toBe(otherWords(6));
    await o.after();
    expect(at.newest(CO)).toEqual(top);

    ledgers.write(db, 1);
    db.exec("DROP TRIGGER audit_log_no_update; UPDATE audit_log SET actor = 'human' WHERE seq = 7");
    expect(await c.refusal()).toBe(BROKEN_WORDS);
    expect(at.newest(CO)).toEqual(top);
    // Words that are no JSON at all: the same.
    db.exec("UPDATE audit_log SET payload_json = 'cut off {' WHERE seq = 7");
    expect(await c.refusal()).toBe(BROKEN_WORDS);
  });
  it("a row of another company in this ledger is not copied", async () => {
    const mine = ledgers.make(CO, 0), c = await copy().follow(CO, mine);
    const theirs = ledgers.make("t_another001", 1), r = theirs.prepare("SELECT * FROM audit_log").get() as Record<string, unknown>;
    mine.prepare("INSERT INTO audit_log (seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (@seq, @ts, @actor, @event, @subject, @payload_json, @prev_hash, @row_hash)").run(r);
    expect(await c.refusal()).toBe(BROKEN_WORDS);
    expect(at.rows(CO)).toEqual([]);
  });
  it("a copy that is behind, or was emptied, is filled up again", async () => {
    const db = ledgers.make(CO, 5), c = await copy().follow(CO, db);
    at.put(CO, at.rows(CO).slice(0, 2));
    expect(await c.refusal()).toBeNull();
    at.put(CO, []);
    expect(await c.refusal()).toBeNull();
    expect(at.newest(CO)).toEqual({ restart: 0, ...newest(db) });
  });
  it("a copy that could be changed from here pays nothing, and nothing is copied to it", async () => {
    at.onlyGrows(false);
    const db = ledgers.make(CO, 1), c = await copy().follow(CO, db);
    expect(await c.refusal()).toBe(OPEN_WORDS);
    expect(await c.beforeCreate()).toBe(OPEN_WORDS);
    expect(at.rows(CO)).toEqual([]);
    expect(events()).toEqual(["audit_copy_not_kept"]);
    at.onlyGrows(true);
    expect(await c.refusal()).toBeNull();
  });
});

describe.each(STANDS)("a copy that does not answer (%s)", (_, stand) => {
  aStand(stand);
  it.each(["silence", "refused", "lost"] as const)("%s: nothing is paid", async (say) => {
    const db = ledgers.make(CO, 2), c = await copy().follow(CO, db);
    expect(await c.refusal()).toBeNull();
    ledgers.write(db, 1);
    at.when = () => say;
    expect(await c.refusal()).toBe(UNREAD_WORDS);
  });
  it("one that only reads, and takes no row: nothing is paid", async () => {
    const db = ledgers.make(CO, 2), c = await copy().follow(CO, db);
    ledgers.write(db, 1);
    at.when = (q) => (q.what === "add" ? "refused" : "answer");
    expect(await c.refusal()).toBe(UNREAD_WORDS);
    expect(at.newest(CO).seq).toBe(2);
  });

  it("opens the engine all the same, says so once, and pays again once it answers", async () => {
    at.there(false);
    const db = ledgers.make(CO, 2), c = await copy().follow(CO, db);
    expect(await c.refusal()).toBe(UNREAD_WORDS);
    expect(await c.refusal()).toBe(UNREAD_WORDS);
    expect(events()).toEqual(["audit_copy_no_answer"]);
    at.there(true);
    expect(await c.refusal()).toBeNull();
    expect(events()).toEqual(["audit_copy_no_answer", "audit_copy_begun", "audit_copy_agrees"]);
    expect(JSON.stringify(log)).not.toContain("test.token");
  });
  it("an action is not held up by it each time, and its rows go along later", async () => {
    let now = 1_000_000;
    const db = ledgers.make(CO, 1), c = await copy({ now: () => now }).follow(CO, db);
    at.when = () => "silence";
    ledgers.write(db, 1);
    await c.after();
    const asked = at.asked.length;
    for (let i = 0; i < 5; i++) { ledgers.write(db, 1); await c.after(); }
    expect(at.asked).toHaveLength(asked);
    at.when = null;
    now += 15_000;
    await c.after();
    expect(at.newest(CO)).toEqual({ restart: 0, ...newest(db) });
  });
  it("many companies that wait for it wait together, not one after the other", async () => {
    const one = copy(), all = await Promise.all(Array.from({ length: 8 }, async (_, i) => one.follow(`t_together${i}`, ledgers.make(`t_together${i}`, 1))));
    at.when = () => "silence";
    const begun = performance.now();
    expect(new Set(await Promise.all(all.map((c) => c.refusal())))).toEqual(new Set([UNREAD_WORDS]));
    // The open connection's time, and that of the new one it is asked again on.
    expect(performance.now() - begun).toBeLessThan(4 * 400);
  });
  it("before a create, another company's lost answer is not this one's: it is asked for itself, up to three times", async () => {
    const one = copy(), [x, y] = await Promise.all(["t_railone0001", "t_railtwo0001"].map(async (co) => one.follow(co, ledgers.make(co, 1)))) as [CopiedLedger, CopiedLedger];
    // The first company asks on and on and gets no answer; the second waits behind it every time.
    let done = false;
    const on = async (): Promise<void> => { while (!done) await x.refusal(); };
    at.when = (q) => (q.what === "newest" && q.company === "t_railone0001" ? "silence" : "answer");
    const going = on();
    expect(await y.beforeCreate()).toBeNull();
    done = true;
    await going;
    // Of the same two, one that is only planned takes the other's: it stays approved, so nothing is lost by it.
    expect(await Promise.all([x.refusal(), y.refusal()])).toEqual([UNREAD_WORDS, UNREAD_WORDS]);

    let lost = 0;
    expect(await y.beforeCreate()).toBeNull();
    // On the connection that stood, on a new one, and once more: the fourth is answered.
    at.when = () => (++lost > 3 ? "answer" : "silence");
    expect(await y.beforeCreate()).toBeNull();
    at.when = () => "silence";
    expect(await y.beforeCreate()).toBe(UNREAD_BEFORE_CREATE_WORDS);
  }, 20_000);
  it("another company's lost answer is taken over only while it stands: after an answer in between, who waited is asked for itself", async () => {
    const one = copy(), ids = ["a", "b", "c"].map((x) => `t_turnsturn${x}`), all = await Promise.all(ids.map(async (co) => one.follow(co, ledgers.make(co, 1))));
    let lost = 0;
    // The first gets no answer, on the connection that stood nor on a new one; the payment behind it gets one; the third waited for both.
    at.when = (q) => (q.what === "newest" && q.company === ids[0] && lost++ < 2 ? "silence" : "answer");
    expect(await Promise.all([all[0]!.refusal(), all[1]!.beforeCreate(), all[2]!.refusal()])).toEqual([UNREAD_WORDS, null, null]);
    expect(events().filter((e) => e === "audit_copy_no_answer")).toHaveLength(1);
    // The same when one had already failed before they came to wait: the answer in between ends that one too.
    lost = 0;
    expect(await all[0]!.refusal()).toBe(UNREAD_WORDS);
    expect(await Promise.all([all[1]!.beforeCreate(), all[2]!.refusal()])).toEqual([null, null]);
  });
  it("before a create, nobody waits longer than the limit, however many companies stand there, and who gave up holds nobody up", async () => {
    const one = copy({ createMs: 1_000 }), ids = Array.from({ length: 6 }, (_, i) => `t_manyrail0${i}`);
    const all = await Promise.all(ids.map(async (co) => one.follow(co, ledgers.make(co, 1))));
    at.when = () => "silence";
    const begun = performance.now(), before = at.asked.length;
    expect(new Set(await Promise.all(all.map((c) => c.beforeCreate())))).toEqual(new Set([UNREAD_BEFORE_CREATE_WORDS]));
    expect(performance.now() - begun).toBeLessThan(1_300);
    // The question under way when the time was over runs out, on its one connection; none of those behind it is asked any more.
    at.when = null;
    expect(await all[5]!.beforeCreate()).toBeNull();
    expect(performance.now() - begun).toBeLessThan(1_800);
    const asked = at.asked.slice(before).filter((q) => q.what === "newest").map((q) => q.company);
    expect(asked.length).toBeLessThanOrEqual(4);
    expect(asked.filter((c) => c === ids[5])).toHaveLength(1);
  });
  it("before a create, the limit ends the wait for a question under way too, and that one is not asked again", async () => {
    const c = await copy({ timeoutMs: 900, createMs: 200 }).follow(CO, ledgers.make(CO, 1)), before = at.asked.length;
    at.when = () => "silence";
    const begun = performance.now();
    expect(await c.beforeCreate()).toBe(UNREAD_BEFORE_CREATE_WORDS);
    expect(performance.now() - begun).toBeLessThan(600);
    await new Promise((ok) => setTimeout(ok, 1_500));
    expect(at.asked).toHaveLength(before + 1);
  });
  it("before a create, companies that wait for a copy which comes back in time all go on", async () => {
    const one = copy({ createMs: 3_000 }), all = await Promise.all(Array.from({ length: 6 }, async (_, i) => one.follow(`t_backrail0${i}`, ledgers.make(`t_backrail0${i}`, 1))));
    const begun = performance.now();
    at.when = () => (performance.now() - begun > 1_000 ? "answer" : "silence");
    expect(await Promise.all(all.map((c) => c.beforeCreate()))).toEqual(all.map(() => null));
  });
  it("the limit is 20 seconds, and what it is for says so", () => { expect(CREATE_MS).toBe(20_000); });
  it("before a create, a clear no is not asked again", async () => {
    const db = ledgers.make(CO, 2), c = await copy().follow(CO, db);
    at.put(CO, [...at.rows(CO), { restart: 0, seq: 3, prev: newest(db).hash, hash: "c".repeat(64) }]);
    const before = at.asked.length;
    expect(await c.beforeCreate()).toBe(olderWords(3, 2));
    expect(at.asked).toHaveLength(before + 1);
  });
  it("rows that were taken while the answer was lost are not added twice", async () => {
    const db = ledgers.make(CO, 1), c = await copy().follow(CO, db);
    ledgers.write(db, 2);
    let lost = false;
    at.when = (q) => { if (q.what !== "add" || lost) return "answer"; lost = true; return "lost"; };
    expect(await c.refusal()).toBeNull();
    expect(lost).toBe(true);
    expect(at.rows(CO).map((r) => r.seq)).toEqual([1, 2, 3]);
  });
  it("another host that wrote at the same moment: what is there now decides", async () => {
    const db = ledgers.make(CO, 1), c = await copy().follow(CO, db), last = newest(db);
    ledgers.write(db, 1);
    at.when = (q) => {
      if (q.what === "add") at.put(CO, [...at.rows(CO).slice(0, 1), { restart: 0, seq: 2, prev: last.hash, hash: "d".repeat(64) }]);
      return "answer";
    };
    expect(await c.refusal()).toBe(otherWords(2));
  });
  it("a ledger that cannot be read is no yes", async () => {
    const db = ledgers.make(CO, 1), c = await copy().follow(CO, db);
    vi.spyOn(db, "prepare").mockImplementation(() => { throw new Error("its file is closed"); });
    expect(await c.refusal()).toBe(UNREAD_WORDS);
    await c.after();
  });
  it("one company's broken ledger, or its many rows, keep no other company from paying", async () => {
    const one = copy(), bad = ledgers.make(CO, 1), good = ledgers.make("t_healthy001", 1), b = await one.follow(CO, bad), g = await one.follow("t_healthy001", good);
    const broken = vi.spyOn(bad, "prepare").mockImplementation(() => { throw new Error("its file is closed"); });
    ledgers.write(good, 1);
    const [no, yes] = await Promise.all([b.refusal(), g.refusal()]);
    expect([no, yes]).toEqual([UNREAD_WORDS, null]);
    ledgers.write(good, 1);
    await g.after();
    expect(at.newest("t_healthy001").seq).toBe(3);

    broken.mockRestore();
    ledgers.write(bad, 4_500);
    const order: string[] = [];
    await Promise.all([b.refusal().then((x) => { expect(x).toBeNull(); order.push("many"); }), g.refusal().then((x) => { expect(x).toBeNull(); order.push("other"); })]);
    expect(order).toEqual(["other", "many"]);
    expect(at.newest(CO)).toEqual({ restart: 0, ...newest(bad) });
  }, 30_000);
});

describe("a database that is not one that only grows, or does not answer as one", () => {
  it.each([["true", "6", "the server's own role could change it"], ["false", "5", "its tables' own refusals are not all in force"], ["maybe", "6", "its tables' own refusals are not all in force"]])("a copy that is not one that only grows (%s, %s) pays nothing", async (may, guards, why) => {
    pg.rights = [may, guards];
    const c = await pgCopy().follow(CO, ledgers.make(CO, 1));
    expect(await c.refusal()).toBe(OPEN_WORDS);
    expect(pg.chain.size).toBe(0);
    expect(log).toContainEqual(expect.objectContaining({ event: "audit_copy_not_kept", why }));
  });
  const never = async (make: () => void): Promise<void> => {
    const db = ledgers.make(CO, 2), c = await pgCopy().follow(CO, db);
    expect(await c.refusal()).toBeNull();
    ledgers.write(db, 1);
    make();
    expect(await c.refusal()).toBe(UNREAD_WORDS);
  };
  it.each([
    ["is silent", (): void => { pg.instead = () => null; }],
    ["is gone", (): void => { pg.tls = Buffer.from("N"); pg.cut(); }],
    ["refuses the question", (): void => { pg.instead = () => Buffer.concat([PARSED, BOUND, refused("57014"), READY]); }],
    ["is full, and only reads", (): void => { pg.instead = (asked, own) => (asked[0]!.sql === ADD ? Buffer.concat([PARSED, BOUND, refused("25006"), READY]) : own()); }],
    ["says that it took no row", (): void => { pg.instead = (asked, own) => (asked[0]!.sql === ADD ? Buffer.concat([PARSED, BOUND, did("INSERT 0 0"), READY]) : own()); }],
    ["answers with no row", (): void => { pg.instead = (asked, own) => (asked[0]!.sql === NEWEST ? Buffer.concat([PARSED, BOUND, did("SELECT 0"), READY]) : own()); }],
    ["answers with two", (): void => { pg.instead = (asked, own) => (asked[0]!.sql === NEWEST ? Buffer.concat([PARSED, BOUND, ...[1, 2].map(() => row(CO, "0", String(pg.newest(CO).seq), pg.newest(CO).hash)), did("SELECT 2"), READY]) : own()); }],
    ["answers with nothing in the row", (): void => { pg.instead = (asked, own) => (asked[0]!.sql === NEWEST ? Buffer.concat([PARSED, BOUND, row(null, null, null, null), did("SELECT 1"), READY]) : own()); }],
    ["answers with a row that is none", (): void => { pg.instead = (asked, own) => (asked[0]!.sql === NEWEST ? Buffer.concat([PARSED, BOUND, row(CO, "0", "-1", "0".repeat(64)), did("SELECT 1"), READY]) : own()); }],
    ["answers about another company", (): void => { pg.instead = (asked, own) => (asked[0]!.sql === NEWEST ? Buffer.concat([PARSED, BOUND, row("t_another001", "0", "2", pg.newest(CO).hash), did("SELECT 1"), READY]) : own()); }],
    ["answers row 0 with a hash", (): void => { pg.instead = (asked, own) => (asked[0]!.sql === NEWEST ? Buffer.concat([PARSED, BOUND, row(CO, "0", "0", "a".repeat(64)), did("SELECT 1"), READY]) : own()); }],
  ])("one that %s: nothing is paid", async (_, make) => { await never(make); });

  it("a connection that ended while nobody used it is opened again, and the payment goes on", async () => {
    const db = ledgers.make(CO, 1), c = await pgCopy().follow(CO, db);
    pg.cut();
    ledgers.write(db, 1);
    expect(await c.refusal()).toBeNull();
    expect(pg.newest(CO).seq).toBe(2);
  });
});

describe("a host without a copy", () => {
  it("has the very same engine; with one, each action is followed by its rows, also one that threw, and a wipe is not", async () => {
    const api = { pay: async (n: number) => n + 1, fails: async () => { throw new Error("no"); }, wipe: async () => undefined, name: "x" };
    expect(withAuditCopy(api, null)).toBe(api);
    let after = 0;
    const with_ = withAuditCopy(api, { refusal: async () => null, beforeCreate: async () => null, after: async () => { after++; } });
    expect(await with_.pay(1)).toBe(2);
    await expect(with_.fails()).rejects.toThrow("no");
    await with_.wipe();
    expect([after, with_.name]).toEqual([2, "x"]);
  });
  it("nothing the Worker is built from knows of Azure or PostgreSQL", () => {
    const hook = readFileSync("cloud/src/engine/auditCopied.ts", "utf8"), host = readFileSync("cloud/src/engine/hostWorker.ts", "utf8");
    for (const text of [hook, host]) expect(text).not.toMatch(/(?:from|import\()\s*"[^"]*node-host/);
    // Only the engine's own files, all of which it had before.
    for (const [, from] of hook.matchAll(/^import .* from "(.*)";$/gm)) expect(from).toMatch(/^(\.\/closedCompany|\.\.\/(store|platformFreeze)|(\.\.\/){3}src\/[a-zA-Z/]+)\.js$/);
  });
});

describe("the setup's program", () => {
  const env = { AZURE_AUDIT_COPY_HOST: HOST, AZURE_AUDIT_COPY_OWNER: "purser-audit-owner", AZURE_AUDIT_COPY_OWNER_IDENTITY: IDENTITY, AZURE_AUDIT_COPY_SERVER: IDENTITY };
  const h = "a".repeat(64);
  it.each([[[]], [["drop"]], [["set-up", CO]], [["look"]], [["look", "' OR 1"]], [["accept", CO, "7"]], [["accept", CO, "-1", h]], [["accept", CO, "7", h.toUpperCase()]], [["accept", CO, "0", h]], [["accept", CO, "7", "0".repeat(64)]]])("does nothing with %j, and asks nobody", async (args) => {
    await expect(auditCopyJob(args, env, where())).rejects.toThrow(/node audit-copy.mjs|not a company's id|its number and its hash/);
    expect(pg.before).toEqual([]);
  });
  it("names every setting that is not right", async () => {
    await expect(auditCopyJob(["set-up"], {}, where())).rejects.toThrow(/AZURE_AUDIT_COPY_HOST.*AZURE_AUDIT_COPY_OWNER .*AZURE_AUDIT_COPY_OWNER_IDENTITY.*AZURE_AUDIT_COPY_SERVER/);
  });
});
