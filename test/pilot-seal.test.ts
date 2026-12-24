// The pilot desk's personal data sealed at rest when PILOT_SEAL_KEY is set (worker/src/pilotSeal.ts, 21 Dec 2026):
// a sample invoice and the optional fields never reach the Durable Object's SQLite in the clear; each row has its own key
// (HKDF from PILOT_SEAL_KEY, never the relay token); a changed bit, a value moved to another row or column, or a changed
// SHA-256 is refused, never served. Without the key nothing is sealed or rewritten and the owner is told. A rotation
// (PILOT_SEAL_KEY_PREVIOUS) loses nothing. The hourly sweep seals a few rows a run, checks each before it replaces it,
// and a bad row never stops the others or the public form.
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { sqlOver } from "./support/trySign.js";
import { PILOT_INVOICE_PATH, PILOT_REQUEST_PATH, PILOT_REQUESTS_ADMIN_PATH, PILOT_SUBJECT_PATH } from "../src/business/pilotRequest.js";
import { INVOICE_KEY_MISSING, INVOICE_REFUSED, PilotDesk, SEAL_BATCH, UNREADABLE, UNREADABLE_KEY } from "../worker/src/pilotDesk.js";
import { PilotSealer, SEALED_FILE_MAGIC, SEALED_TEXT_PREFIX, SealRefused, fileKeyId, textKeyId } from "../worker/src/pilotSeal.js";

const BASE = "https://kit11.example.workers.dev";
const SEAL = "s".repeat(16) + "-pilot-seal-key-for-tests-only";
const SEAL2 = "t".repeat(16) + "-the-rotated-pilot-seal-key-test";
const PHONE = "+31 6 1234 5678", RESIDENCE = "Utrecht", COMMENT = "Our IBAN NL91ABNA0417164300 is on every invoice";
const GOOD = { name: "Ada Jansen", email: "ada@northwind.example", phone: PHONE, residence: RESIDENCE, comments: COMMENT };
const INVOICE_TEXT = "Invoice 2026-031 to Jan de Vries, IBAN NL91ABNA0417164300";
const pdf = () => new TextEncoder().encode(`%PDF-1.7\n${INVOICE_TEXT}\n%%EOF`);
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
let ip = 0;
const post = (d: PilotDesk, body: unknown) => d.fetch(new Request(`${BASE}${PILOT_REQUEST_PATH}`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "cf-connecting-ip": `198.51.100.${++ip % 250}` }, body: JSON.stringify(body) }));
const owner = (d: PilotDesk, path: string, init: RequestInit = {}) => d.fetch(new Request(`${BASE}${path}`, { ...init, headers: { "cf-connecting-ip": "192.0.2.10", authorization: "Bearer relay-token", ...(init.headers as Record<string, string> | undefined) } }));
type Row = { phone?: string; residence?: string; comments?: string; reference: string };
type Listed = { requests: Row[]; channel_problems: string[]; sealing: { on: boolean; problem: string | null; unsealed: { files: number; fields: number; who: number }; under_previous_key: { files: number; fields: number; who: number } | null; previous_key: { may_go: boolean; rows: number; says: { en: string; nl: string } } | null } };
const read = async (d: PilotDesk) => (await (await owner(d, PILOT_REQUESTS_ADMIN_PATH)).json()) as Listed;
const list = async (d: PilotDesk) => (await read(d)).requests;
const download = async (d: PilotDesk, ref: string) => { const r = await owner(d, `${PILOT_INVOICE_PATH}?ref=${ref}`); return { status: r.status, bytes: new Uint8Array(await r.arrayBuffer()) }; };

function setup(o: { sealKey?: string; previous?: string; relay?: string } = {}, db = new Database(":memory:")) {
  const logs: Record<string, unknown>[] = [];
  const d = new PilotDesk(sqlOver(db), { adminToken: o.relay ?? "relay-token", log: (l) => logs.push(l), ...(o.sealKey ? { sealKey: o.sealKey } : {}), ...(o.previous ? { sealKeyPrevious: o.previous } : {}) });
  return { d, db, logs };
}
let person = 0;
async function stored(d: PilotDesk): Promise<string> {
  const res = await post(d, { ...GOOD, email: `ada${++person}@northwind.example`, invoice: { name: "march.pdf", data: b64(pdf()) } });
  expect(res.status).toBe(201);
  return ((await res.json()) as { reference: string }).reference;
}
/** Everything the desk's tables hold of a request, as text: no personal value may appear in it once sealed. */
const dump = (db: Database.Database) => JSON.stringify(["pilot_files", "pilot_extra", "pilot_requests", "pilot_who", "pilot_idem"].map((t) => db.prepare(`SELECT * FROM ${t}`).all().map((r) => Object.values(r as Record<string, unknown>).map((v) => (Buffer.isBuffer(v) ? v.toString("latin1") : String(v))))));
const fileOf = (db: Database.Database, ref: string) => (db.prepare("SELECT data FROM pilot_files WHERE ref = ?").get(ref) as { data: Buffer }).data;

describe("with PILOT_SEAL_KEY, the pilot desk seals what it stores", () => {
  it("never writes the sample invoice or the optional fields in the clear, and the owner reads them as sent", async () => {
    const { d, db } = setup({ sealKey: SEAL });
    const ref = await stored(d);
    const at = dump(db);
    for (const plain of [GOOD.name, "northwind.example", "march.pdf", INVOICE_TEXT, "%PDF-", PHONE, RESIDENCE, COMMENT, "NL91ABNA0417164300"]) expect(at).not.toContain(plain);
    expect([...fileOf(db, ref).subarray(0, 4)]).toEqual([...SEALED_FILE_MAGIC]);
    const extra = db.prepare("SELECT phone, residence, comments FROM pilot_extra WHERE ref = ?").get(ref) as Record<string, string>;
    for (const v of Object.values(extra)) expect(v.startsWith(SEALED_TEXT_PREFIX)).toBe(true);
    const r = await read(d);
    expect(r.requests[0]).toMatchObject({ reference: ref, phone: PHONE, residence: RESIDENCE, comments: COMMENT });
    expect(r.sealing).toEqual({ on: true, problem: null, unsealed: { files: 0, fields: 0, who: 0 }, under_previous_key: null, previous_key: null });
    expect(r.channel_problems).toEqual([]);
    expect(await download(d, ref)).toEqual({ status: 200, bytes: pdf() });
    const ex = await owner(d, PILOT_SUBJECT_PATH, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "export", reference: ref }) });
    expect(((await ex.json()) as { requests: Row[] }).requests[0]).toMatchObject({ phone: PHONE, residence: RESIDENCE, comments: COMMENT });
  });

  it("refuses a sample invoice changed by one bit, moved to another request, or with another SHA-256, and serves none of its bytes", async () => {
    const { d, db, logs } = setup({ sealKey: SEAL });
    const a = await stored(d), b = await stored(d);
    const refusedFor = async (ref: string) => {
      const res = await owner(d, `${PILOT_INVOICE_PATH}?ref=${ref}`);
      expect(res.status).toBe(500);
      const body = await res.text();
      expect(JSON.parse(body)).toEqual({ error: INVOICE_REFUSED, code: "integrity" });
      expect(body).not.toContain(INVOICE_TEXT);
    };
    const flipped = Buffer.from(fileOf(db, a)); flipped[flipped.length - 20]! ^= 1;
    db.prepare("UPDATE pilot_files SET data = ? WHERE ref = ?").run(flipped, a);
    await refusedFor(a);
    db.prepare("UPDATE pilot_files SET data = ? WHERE ref = ?").run(fileOf(db, b), a);
    await refusedFor(a);
    db.prepare("UPDATE pilot_files SET sha256 = ? WHERE ref = ?").run("0".repeat(64), b);
    await refusedFor(b);
    db.prepare("UPDATE pilot_files SET data = ? WHERE ref = ?").run(Buffer.from("<html>"), b);
    await refusedFor(b);
    expect(logs.filter((l) => l.event === "pilot_seal_refused")).toHaveLength(4);
    expect(JSON.stringify(logs)).not.toContain("NL91");
  });

  it("shows an optional field whose seal does not hold as unreadable, never its stored bytes; moved between columns is refused", async () => {
    const { d, db } = setup({ sealKey: SEAL });
    const ref = await stored(d);
    const x = db.prepare("SELECT phone, comments FROM pilot_extra WHERE ref = ?").get(ref) as { phone: string; comments: string };
    db.prepare("UPDATE pilot_extra SET phone = ?, comments = ? WHERE ref = ?").run(x.comments, x.phone, ref);
    const row = (await list(d))[0]!;
    expect([row.phone, row.comments, row.residence]).toEqual([UNREADABLE, UNREADABLE, RESIDENCE]);
  });
});

describe("without a usable PILOT_SEAL_KEY", () => {
  it("never seals with the relay token: stores as before, rewrites nothing, and tells the owner loudly", async () => {
    for (const sealKey of [undefined, "short-key"]) {
      const { d, db, logs } = setup(sealKey ? { sealKey } : {});
      const ref = await stored(d);
      // Stored as it came: no value sealed under anything the desk cannot rotate safely.
      expect(Buffer.from(fileOf(db, ref)).subarray(0, 5).toString("latin1")).toBe("%PDF-");
      expect((db.prepare("SELECT phone FROM pilot_extra WHERE ref = ?").get(ref) as { phone: string }).phone).toBe(PHONE);
      expect(logs.filter((l) => l.event === "pilot_stored_unsealed")).toEqual([{ level: "warn", event: "pilot_stored_unsealed", reference: ref, why: "PILOT_SEAL_KEY" }]);
      // The sweep leaves every row as it is.
      const before = dump(db);
      expect(await d.sealPending()).toEqual({ files: 0, fields: 0, who: 0, failed: 0 });
      expect(dump(db)).toBe(before);
      const r = await read(d);
      expect(r.sealing.on).toBe(false);
      expect(r.sealing.problem).toMatch(sealKey ? /^PILOT_SEAL_KEY is shorter than 32 characters/ : /^PILOT_SEAL_KEY is not set/);
      expect(r.channel_problems).toContain(r.sealing.problem);
      expect(r.sealing.unsealed).toEqual({ files: 1, fields: 3, who: 1 });
      expect(await download(d, ref)).toEqual({ status: 200, bytes: pdf() });
    }
  });

  it("the sealer itself refuses to seal, and the relay token opens nothing", async () => {
    const s = new PilotSealer({});
    expect(s.on).toBe(false);
    await expect(s.sealText("x", { table: "pilot_extra", column: "phone", ref: "PR-AAAAAAAAA1" })).rejects.toThrow(SealRefused);
    const sealed = (await new PilotSealer({ seal: SEAL }).sealText(PHONE, { table: "pilot_extra", column: "phone", ref: "PR-AAAAAAAAA1" }))!;
    await expect(new PilotSealer({ seal: "relay-token" }).openText(sealed, { table: "pilot_extra", column: "phone", ref: "PR-AAAAAAAAA1" })).rejects.toThrow(SealRefused);
  });
});

describe("rotating PILOT_SEAL_KEY loses nothing", () => {
  it("the previous key opens what it sealed, the sweep re-seals it under the new key, and the previous key can then go", async () => {
    const db = new Database(":memory:");
    const old = setup({ sealKey: SEAL }, db);
    const refs = [await stored(old.d), await stored(old.d), await stored(old.d)];
    const oldId = (await new PilotSealer({ seal: SEAL }).ids()).current!;
    const newId = (await new PilotSealer({ seal: SEAL2 }).ids()).current!;
    // Step 1: the new key set, the old one kept as PILOT_SEAL_KEY_PREVIOUS. Everything reads; new requests seal under the new key.
    const both = setup({ sealKey: SEAL2, previous: SEAL }, db);
    for (const ref of refs) expect(await download(both.d, ref)).toEqual({ status: 200, bytes: pdf() });
    expect((await list(both.d)).every((r) => r.phone === PHONE)).toBe(true);
    const fresh = await stored(both.d);
    expect(fileKeyId(fileOf(db, fresh))).toBe(newId);
    expect((await read(both.d)).sealing.under_previous_key).toEqual({ files: 3, fields: 9, who: 3 });
    expect((await read(both.d)).sealing.previous_key).toEqual({ may_go: false, rows: 9, says: { en: "Not yet: 9 rows still need it.", nl: "Nog niet: 9 rijen hebben hem nog nodig." } });
    // Step 2: the hourly sweep, a batch at a time, re-seals each value, checked before it is replaced.
    expect(await both.d.sealPending(2)).toEqual({ files: 2, fields: 6, who: 2, failed: 0 });
    expect(await both.d.sealPending(2)).toEqual({ files: 1, fields: 3, who: 1, failed: 0 });
    expect(await both.d.sealPending(2)).toEqual({ files: 0, fields: 0, who: 0, failed: 0 });
    expect((await read(both.d)).sealing.under_previous_key).toEqual({ files: 0, fields: 0, who: 0 });
    expect((await read(both.d)).sealing.previous_key).toEqual({ may_go: true, rows: 0, says: { en: expect.stringMatching(/^The old key may go\. Keep it offline for 30 days more/), nl: expect.stringMatching(/^De oude sleutel mag weg\. Bewaar hem nog 30 dagen offline/) } });
    for (const ref of refs) {
      expect(fileKeyId(fileOf(db, ref))).toBe(newId);
      const x = db.prepare("SELECT phone, residence, comments FROM pilot_extra WHERE ref = ?").get(ref) as Record<string, string>;
      for (const v of Object.values(x)) expect(textKeyId(v)).toBe(newId);
    }
    // Step 3: the previous key removed. Every value still opens, as it was sent.
    const after = setup({ sealKey: SEAL2 }, db);
    for (const ref of [...refs, fresh]) expect(await download(after.d, ref)).toEqual({ status: 200, bytes: pdf() });
    expect((await list(after.d)).map((r) => [r.phone, r.residence, r.comments])).toEqual(Array(4).fill([PHONE, RESIDENCE, COMMENT]));
    expect(oldId).not.toBe(newId);
  });

  it("removed too early, the previous key's values are refused, not lost: they open again once it is set back", async () => {
    const db = new Database(":memory:");
    const ref = await stored(setup({ sealKey: SEAL }, db).d);
    expect((await download(setup({ sealKey: SEAL2 }, db).d, ref)).status).toBe(500);
    const before = fileOf(db, ref);
    expect(await setup({ sealKey: SEAL2 }, db).d.sealPending()).toEqual({ files: 0, fields: 0, who: 0, failed: 0 });
    expect(fileOf(db, ref).equals(before)).toBe(true);
    expect(await download(setup({ sealKey: SEAL2, previous: SEAL }, db).d, ref)).toEqual({ status: 200, bytes: pdf() });
  });
});

// Review of 22 Dec 2026, finding 45: values under a key that is not set were in no count, and their download said the
// file had been changed.
describe("values sealed under a key that is not set any more", () => {
  it("are counted, said to the owner, and named for what they are; they open again once that key is set back", async () => {
    const db = new Database(":memory:");
    const ref = await stored(setup({ sealKey: SEAL }, db).d);
    // PILOT_SEAL_KEY replaced, its previous one not set.
    const { d } = setup({ sealKey: SEAL2 }, db);
    const r = await read(d);
    expect(r.sealing).toEqual({ on: true, problem: null, unsealed: { files: 0, fields: 0, who: 0 }, under_previous_key: null, previous_key: null, under_missing_key: { files: 1, fields: 3, who: 1 } });
    expect(r.channel_problems).toEqual([expect.stringMatching(/^5 stored values need an earlier PILOT_SEAL_KEY: set that key as PILOT_SEAL_KEY_PREVIOUS/)]);
    expect([r.requests[0]!.phone, r.requests[0]!.comments]).toEqual([UNREADABLE_KEY, UNREADABLE_KEY]);
    const res = await owner(d, `${PILOT_INVOICE_PATH}?ref=${ref}`);
    expect([res.status, await res.json()]).toEqual([500, { error: INVOICE_KEY_MISSING, code: "key_missing" }]);
    // Under the key again: no count, no line, the file as it was sent.
    const back = await read(setup({ sealKey: SEAL2, previous: SEAL }, db).d);
    expect(back.sealing).not.toHaveProperty("under_missing_key");
    expect(back.channel_problems).toEqual([]);
    // No key at all: the same, for what was sealed before.
    expect((await read(setup({}, db).d)).sealing).toMatchObject({ on: false, under_missing_key: { files: 1, fields: 3, who: 1 } });
  });

  it("a second rotation before the sweep is done: the oldest key's values stay in a count, so the zeros never lie", async () => {
    const db = new Database(":memory:");
    await stored(setup({ sealKey: SEAL }, db).d);
    const b = setup({ sealKey: SEAL2, previous: SEAL }, db);
    await stored(b.d);
    const c = setup({ sealKey: `${SEAL2}-third`, previous: SEAL2 }, db);
    await c.d.sealPending();
    expect((await read(c.d)).sealing).toMatchObject({ under_previous_key: { files: 0, fields: 0, who: 0 }, under_missing_key: { files: 1, fields: 3, who: 1 } });
  });
});

describe("the hourly sweep", () => {
  it("seals rows stored unsealed, a batch at a time, and they read as before", async () => {
    const db = new Database(":memory:");
    const plain = setup({}, db);
    const refs: string[] = [];
    for (let i = 0; i < SEAL_BATCH + 2; i++) refs.push(await stored(plain.d));
    const { d } = setup({ sealKey: SEAL }, db);
    expect(await d.sealPending()).toEqual({ files: SEAL_BATCH, fields: SEAL_BATCH * 3, who: SEAL_BATCH, failed: 0 });
    expect(await d.sealPending()).toEqual({ files: 2, fields: 6, who: 2, failed: 0 });
    expect(dump(db)).not.toContain(PHONE);
    expect(dump(db)).not.toContain(INVOICE_TEXT);
    expect((await list(d)).every((r) => r.phone === PHONE && r.comments === COMMENT)).toBe(true);
    for (const ref of refs) expect(await download(d, ref)).toEqual({ status: 200, bytes: pdf() });
  });

  it("leaves a bad row as it was, logs it by reference and column only, and seals the others", async () => {
    const db = new Database(":memory:");
    const plain = setup({}, db);
    const bad = await stored(plain.d), good = await stored(plain.d);
    // A stored PDF whose bytes no longer match its SHA-256: never sealed over (its original is not known).
    const changed = Buffer.from(fileOf(db, bad)); changed[changed.length - 3]! ^= 1;
    db.prepare("UPDATE pilot_files SET data = ? WHERE ref = ?").run(changed, bad);
    const { d, logs } = setup({ sealKey: SEAL }, db);
    expect(await d.sealPending()).toEqual({ files: 1, fields: 6, who: 2, failed: 1 });
    expect(fileOf(db, bad).equals(changed)).toBe(true);
    expect(fileKeyId(fileOf(db, good))).not.toBeNull();
    const line = logs.find((l) => l.event === "pilot_seal_sweep_failed");
    expect(line).toEqual({ level: "warn", event: "pilot_seal_sweep_failed", reference: bad, column: "data", error: "SealRefused" });
    expect(JSON.stringify(logs)).not.toMatch(/NL91|Jan de Vries|\+31/);
  });

  it("never runs on a visitor's request: the public form answers whatever the stored rows hold", async () => {
    const db = new Database(":memory:");
    const plain = setup({}, db);
    const ref = await stored(plain.d);
    db.prepare("UPDATE pilot_files SET data = ? WHERE ref = ?").run(Buffer.from("%PDF-not-what-was-hashed"), ref);
    const { d } = setup({ sealKey: SEAL }, db);
    const held = () => JSON.stringify(["pilot_files", "pilot_extra", "pilot_requests"].map((t) => db.prepare(`SELECT * FROM ${t} WHERE ref = ?`).get(ref))), before = held();
    expect((await post(d, { name: "Bo Visser", email: "bo@other.example" })).status).toBe(201);
    expect(held()).toBe(before);
  });
});

describe("follow-ups of the re-review", () => {
  it("counts the values under the previous key in SQL, without reading any file into memory", async () => {
    const db = new Database(":memory:");
    const old = setup({ sealKey: SEAL }, db);
    await stored(old.d); await stored(old.d);
    const sql = sqlOver(db);
    const seen: string[] = [];
    const watched = { exec: (q: string, ...b: Parameters<typeof sql.exec>[1][]) => { seen.push(q); return sql.exec(q, ...b); } };
    const d = new PilotDesk(watched, { adminToken: "relay-token", log: () => {}, sealKey: SEAL2, sealKeyPrevious: SEAL });
    seen.length = 0;
    expect((await d.sealStatus()).under_previous_key).toEqual({ files: 2, fields: 6, who: 2 });
    expect(seen.some((q) => /SELECT (?:\w+, )*data\b/.test(q))).toBe(false);
  });

  it("a visitor's text that looks like a seal, stored while no key is set, reads back as written, and is sealed later", async () => {
    const db = new Database(":memory:");
    const plain = setup({}, db);
    const looks = `${SEALED_TEXT_PREFIX}0011aabb:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`;
    const res = await post(plain.d, { name: "Ada Jansen", email: "looks@northwind.example", comments: looks, residence: "pslp:Utrecht" });
    expect(res.status).toBe(201);
    expect((await list(plain.d))[0]).toMatchObject({ comments: looks, residence: "pslp:Utrecht" });
    const { d } = setup({ sealKey: SEAL }, db);
    expect((await d.sealPending()).failed).toBe(0);
    expect((await list(d))[0]).toMatchObject({ comments: looks, residence: "pslp:Utrecht" });
    const x = db.prepare("SELECT comments, residence FROM pilot_extra").get() as Record<string, string>;
    for (const v of Object.values(x)) expect(textKeyId(v)).toBe((await new PilotSealer({ seal: SEAL }).ids()).current);
  });
});

describe("the sealer", () => {
  it("refuses a sealed text with a changed bit or at another row's place, and two seals of one value differ", async () => {
    const s = new PilotSealer({ seal: SEAL });
    const place = { table: "pilot_extra", column: "phone", ref: "PR-AAAAAAAAA1" } as const;
    const v = (await s.sealText(PHONE, place))!;
    expect(await s.openText(v, place)).toBe(PHONE);
    // The changed character is never the one that was there (the last one is left alone: some of its bits may be padding).
    const bad = v.slice(0, -2) + (v.at(-2) === "A" ? "B" : "A") + v.slice(-1);
    expect(bad).not.toBe(v);
    await expect(s.openText(bad, place)).rejects.toThrow(SealRefused);
    await expect(s.openText(v, { ...place, ref: "PR-AAAAAAAAA2" })).rejects.toThrow(SealRefused);
    expect(await s.sealText(PHONE, place)).not.toBe(v);
  });
});

describe("a sample invoice's file name goes with the file", () => {
  const NAME = "march.pdf";
  /** Every sealed text and file the store still holds that a key opens, as one text. */
  const openable = async (db: Database.Database) => {
    const s = new PilotSealer({ seal: SEAL }), out: string[] = [];
    for (const [table, columns] of [["pilot_who", ["sealed"]], ["pilot_files", ["name"]], ["pilot_extra", ["phone", "residence", "comments"]]] as const) {
      for (const r of db.prepare(`SELECT * FROM ${table}`).all() as Record<string, string>[]) for (const c of columns) if (r[c]) out.push((await s.openText(r[c], { table, column: c, ref: r.ref! }))!);
    }
    return out.join("\n");
  };
  const later = (db: Database.Database, days: number) => new PilotDesk(sqlOver(db), { adminToken: "relay-token", log: () => {}, sealKey: SEAL, now: () => new Date(Date.now() + days * 86_400_000) });
  const exported = async (d: PilotDesk, ref: string) => ((await (await owner(d, PILOT_SUBJECT_PATH, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "export", reference: ref }) })).json()) as { requests: { name: string; invoice: { name: string } | null }[] }).requests[0]!;
  /** A row as the first version of 22 December sealed it: the file's name inside pilot_who, its own column empty. */
  async function firstVersion(db: Database.Database): Promise<string> {
    const ref = await stored(setup({ sealKey: SEAL }, db).d), place = { table: "pilot_who", column: "sealed", ref } as const, s = new PilotSealer({ seal: SEAL });
    const who = JSON.parse((await s.openText((db.prepare("SELECT sealed FROM pilot_who WHERE ref = ?").get(ref) as { sealed: string }).sealed, place))!) as object;
    db.prepare("UPDATE pilot_who SET sealed = ?, file_inside = 1 WHERE ref = ?").run(await s.sealText(JSON.stringify({ ...who, file: NAME }), place), ref);
    db.prepare("UPDATE pilot_files SET name = '' WHERE ref = ?").run(ref);
    return ref;
  }

  it("is in the export before 90 days, and after them nothing left in the store opens to it", async () => {
    const db = new Database(":memory:"), ref = await stored(setup({ sealKey: SEAL }, db).d);
    expect(dump(db)).not.toContain(NAME);
    expect(await exported(later(db, 89), ref)).toMatchObject({ name: GOOD.name, invoice: { name: NAME } });
    const d = later(db, 91); expect(await exported(d, ref)).toMatchObject({ name: GOOD.name, invoice: null });
    expect(await openable(db)).toContain(GOOD.name); expect(await openable(db)).not.toContain(NAME);
  });
  it("moves out of the rows sealed the first way: to the file while it is there, else away", async () => {
    const db = new Database(":memory:"), ref = await firstVersion(db), { d } = setup({ sealKey: SEAL }, db);
    expect(await exported(d, ref)).toMatchObject({ invoice: { name: NAME } });
    expect(await d.sealPending()).toEqual({ files: 0, fields: 0, who: 1, failed: 0 });
    expect(await d.sealPending()).toEqual({ files: 0, fields: 0, who: 0, failed: 0 });
    expect(await exported(d, ref)).toMatchObject({ name: GOOD.name, invoice: { name: NAME } });
    const gone = later(db, 91); gone.prune(); expect(await openable(db)).not.toContain(NAME);
    // The file already gone when the sweep comes.
    const db2 = new Database(":memory:"); await firstVersion(db2); const late = later(db2, 91); late.prune();
    expect(await openable(db2)).toContain(NAME); expect(await late.sealPending()).toMatchObject({ who: 1, failed: 0 });
    expect(await openable(db2)).toContain(GOOD.name); expect(await openable(db2)).not.toContain(NAME);
  });
  it("moves on a store that has no such column yet", async () => {
    const db = new Database(":memory:"); db.exec("CREATE TABLE pilot_who (ref TEXT PRIMARY KEY, sealed TEXT NOT NULL, email_fp TEXT NOT NULL)");
    expect((await setup({ sealKey: SEAL }, db).d.sealPending()).failed).toBe(0);
    expect(db.prepare("SELECT file_inside FROM pilot_who").all()).toEqual([]);
  });
});

describe("who sent a request (22 Dec 2026)", () => {
  const plainRow = (db: Database.Database, ref: string) => db.prepare("SELECT name, company, email, message FROM pilot_requests WHERE ref = ?").get(ref);
  const ask = async (d: PilotDesk, body: unknown) => (await (await owner(d, PILOT_SUBJECT_PATH, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json()) as { requests: { name: string; email: string }[]; erased: string[]; requests_unreadable?: number };
  const EMPTY = { name: "", company: "", email: "", message: "" };
  const old = (db: Database.Database, ref = "PR-AAAAAAAAAA") => db.prepare("INSERT INTO pilot_requests (ref, name, company, email, message, at) VALUES (?, 'Bo Smit', 'Zuiderlicht B.V.', 'Bo@zuiderlicht.example', 'Call me', ?)").run(ref, Date.now());

  it("keeps the name, the address and the file's name sealed, and finds the address again whatever its case", async () => {
    const { d, db } = setup({ sealKey: SEAL }), ref = await stored(d), email = `ada${person}@northwind.example`;
    expect(plainRow(db, ref)).toEqual(EMPTY);
    expect((await list(d))[0]).toMatchObject({ reference: ref, name: GOOD.name, email, invoice: { name: "march.pdf" } });
    expect((await ask(d, { action: "export", email: email.toUpperCase() })).requests).toMatchObject([{ name: GOOD.name, email }]);
    // Three a day for one address, counted without the address.
    for (let i = 0; i < 2; i++) expect((await post(d, { ...GOOD, name: `Ada ${i}x`, email })).status).toBe(201);
    expect((await post(d, { ...GOOD, name: "Ada again", email })).status).toBe(429);
    expect((await ask(d, { action: "erase", email })).erased).toHaveLength(3);
    expect(db.prepare("SELECT * FROM pilot_who").all()).toEqual([]);
  });

  it("empties an older row's plain words only after its sealed row was read back the same", async () => {
    const db = new Database(":memory:"), first = setup({ sealKey: SEAL }, db);
    old(db);
    // A sealed row that does not read back the same: the plain words stay, and the log names the row only.
    db.exec("CREATE TRIGGER broken AFTER INSERT ON pilot_who BEGIN UPDATE pilot_who SET sealed = substr(sealed, 1, length(sealed) - 6) || 'AAAAAA' WHERE ref = NEW.ref; END");
    expect(await first.d.sealPending()).toMatchObject({ who: 0, failed: 1 });
    expect(plainRow(db, "PR-AAAAAAAAAA")).toMatchObject({ name: "Bo Smit", email: "Bo@zuiderlicht.example" });
    expect(JSON.stringify(first.logs)).not.toMatch(/Bo|zuiderlicht/i);
    expect((await list(first.d))[0]).toMatchObject({ name: "Bo Smit" });
    db.exec("DROP TRIGGER broken");
    expect(await first.d.sealPending()).toMatchObject({ who: 1, failed: 0 });
    expect(plainRow(db, "PR-AAAAAAAAAA")).toEqual(EMPTY);
    expect((await list(first.d))[0]).toMatchObject({ name: "Bo Smit", email: "Bo@zuiderlicht.example", company: "Zuiderlicht B.V.", message: "Call me" });
    expect(dump(db)).not.toMatch(/Bo Smit|zuiderlicht/i);
    expect((await ask(first.d, { action: "export", email: "bo@zuiderlicht.example" })).requests).toHaveLength(1);
  });

  it("finds the address through a rotation, and with a wrong key shows nothing, loses nothing and never says nothing is held", async () => {
    const { d, db } = setup({ sealKey: SEAL }), ref = await stored(d), email = `ada${person}@northwind.example`;
    const wrong = setup({ sealKey: SEAL2 }, db).d;
    expect((await list(wrong))[0]).toMatchObject({ reference: ref, name: UNREADABLE, email: UNREADABLE });
    expect(await ask(wrong, { action: "export", email })).toMatchObject({ requests: [], requests_unreadable: 1 });
    const both = setup({ sealKey: SEAL2, previous: SEAL }, db).d;
    expect((await ask(both, { action: "export", email })).requests).toHaveLength(1);
    expect(await both.sealPending()).toMatchObject({ who: 1, failed: 0 });
    expect((await ask(setup({ sealKey: SEAL2 }, db).d, { action: "export", email })).requests).toHaveLength(1);
  });

  it("says not yet for one row of any kind that still needs the old key, whichever count it is in", async () => {
    for (const table of ["pilot_files", "pilot_extra", "pilot_who", "pilot_files.name"]) {
      const db = new Database(":memory:"), ref = await stored(setup({ sealKey: SEAL }, db).d), both = setup({ sealKey: SEAL2, previous: SEAL }, db).d;
      const [t, column] = table.split("."), was = db.prepare(`SELECT * FROM ${t} WHERE ref = ?`).get(ref) as Record<string, string>, col = column ?? { pilot_files: "data", pilot_extra: "phone", pilot_who: "sealed" }[t!]!;
      await both.sealPending();
      expect((await both.sealStatus()).previous_key).toMatchObject({ may_go: true });
      db.prepare(`UPDATE ${t} SET ${col} = ? WHERE ref = ?`).run(was[col], ref);
      expect((await both.sealStatus()).previous_key, table).toEqual({ may_go: false, rows: 1, says: { en: "Not yet: 1 row still needs it.", nl: "Nog niet: 1 rij heeft hem nog nodig." } });
    }
  });

  it("without the key nothing changes: stored as before, and the desk says what is not sealed", async () => {
    const { d, db } = setup(), ref = await stored(d);
    expect(plainRow(db, ref)).toMatchObject({ name: GOOD.name });
    expect(db.prepare("SELECT * FROM pilot_who").all()).toEqual([]);
    const r = await read(d);
    expect(r.sealing).toMatchObject({ on: false, unsealed: { who: 1 } });
    expect(r.channel_problems.join()).toContain("names, e-mail addresses");
    // Also for a request with only a name and an address: the log says that it is stored unsealed.
    const two = setup(); expect((await post(two.d, { name: "Bo Visser", email: "bo@zuiderlicht.example" })).status).toBe(201);
    expect(two.logs.filter((l) => l.event === "pilot_stored_unsealed")).toHaveLength(1); expect(JSON.stringify(two.logs)).not.toMatch(/Bo|zuiderlicht/);
  });
});
