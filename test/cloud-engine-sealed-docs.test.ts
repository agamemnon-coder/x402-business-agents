// 22 Dec 2026: the documents a company's engine keeps in its own Durable Object, the text read from them and the archive,
// encrypted at rest under the company's file key (cloud/src/engine/fileKey.ts, cloud/src/sealedFiles.ts), through the real
// engine (cloud/src/engine/hostWorker.ts openHost) on stand-ins for the object's storage and D1. Held here:
//   - a whole invoice, from upload to a payment signed by the CFO's passkey, with every file encrypted: nothing of it is
//     readable in the object, the cloud's database or the archive, and the SHA-256s, the terms' hash and the audit chain are
//     what they are without encryption;
//   - a document that does not open (changed, another's, its key missing, exchanged or unwrapped with another secret) is
//     never paid on, shown or read as empty text: the action says so and the company gets a security event;
//   - documents from before are encrypted as the engine is used, each read back before its plain copy goes, and from then on
//     a plain one is refused;
//   - production without the sealing key files nothing; the public demo works as before.
import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { openAsStored } from "./support/engineFiles.js";
import { docChunks } from "../cloud/src/engine/docChunks.js";
import { engineFiles, withEngineFiles } from "../cloud/src/engine/fileKey.js";
import { useFieldKey } from "../cloud/src/sealedFields.js";
import { shredFileKeys } from "../cloud/src/sealedFiles.js";
import { d1Sql, type D1Like, type Sql } from "../cloud/src/store.js";
import { setCustomerKey, useTenantKeys } from "../cloud/src/tenantKeys.js";
import { auditKeyAad, DocUnopenable, LEDGER_SEALED, openLedgerText, readTranscription, sealLedgerText, transcriptionAad, useLedgerSeal } from "../src/db/ledgerSeal.js";
import { boxesJson } from "../src/ap/scanName.js";
import { openDb } from "../src/db/open.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";
import { fakeAwsKms, fakeSymmetricKey, testCredentials } from "./fakes/kms.js";
import { pdfOf } from "./fakes/pdf.js";
import { sqliteDoStorage } from "./support/doStorage.js";
import { seedCleanSanctionsListSync } from "./support/sanctionsCloud.js";

vi.mock("pdfkit", async (orig) => ({ ...(await orig<object>()), registerStdFonts: () => undefined }));
const { openHost } = await import("../cloud/src/engine/hostWorker.js");

/** Test values, not secrets. */
const CHECKPOINTS = "test-only-cloud-checkpoint-secret-host-0123456789abcdef";
const KEY_A = Buffer.alloc(32, 31).toString("base64"), KEY_B = Buffer.alloc(32, 32).toString("base64");
const TENANT = "t_try_a1c0000000000009", OTHER = "t_try_a1c0000000000010", REAL = "t_walkco01";
const RP = "cloud.test", ORIGIN = `https://${RP}`;
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(new Date("2026-11-10T09:00:00Z")); });
afterAll(() => { vi.useRealTimers(); });
afterEach(() => { useFieldKey(undefined); useTenantKeys(null); vi.setSystemTime(new Date("2026-11-10T09:00:00Z")); });

type V = string | number | null;
function d1(db: Database.Database): D1Like {
  const stmt = (sql: string, params: V[] = []) => ({
    sql, params,
    bind: (...v: V[]) => stmt(sql, v),
    all: async <T>() => ({ results: db.prepare(sql).all(...params) as T[] }),
    first: async <T>() => ((db.prepare(sql).get(...params) as T | undefined) ?? null),
    run: async () => { const s = db.prepare(sql); return { meta: { changes: s.reader ? (s.all(...params), 0) : s.run(...params).changes } }; },
  });
  return {
    prepare: (sql: string) => stmt(sql),
    batch: async (s: unknown[]) => { db.transaction(() => { for (const x of s as { sql: string; params: V[] }[]) db.prepare(x.sql).run(...x.params); })(); return []; },
    exec: async (sql: string) => { db.exec(sql); return {}; },
  } as unknown as D1Like;
}
function world() {
  const cloud = new Database(":memory:");
  for (const f of readdirSync("cloud/migrations").sort()) cloud.exec(readFileSync(`cloud/migrations/${f}`, "utf8"));
  for (const [i, t] of [TENANT, OTHER, REAL].entries()) cloud.prepare("INSERT INTO tenants (id, slug, name, language, created_at) VALUES (?, ?, 'Walk Co', 'en', '2026-11-01')").run(t, `walk-co-${i}`);
  seedCleanSanctionsListSync(cloud);
  const object = new Database(":memory:");
  const storage = { ...sqliteDoStorage(object), deleteAll: async () => undefined };
  storage.sql.exec("CREATE TABLE IF NOT EXISTS do_state (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID");
  const env = (o: Record<string, string> = {}) => ({ RP_ID: RP, ORIGIN, DB: d1(cloud), PURSER_CLOUD_CHECKPOINT_KEY: CHECKPOINTS, OAUTH_TOKEN_KEY: KEY_A, ...o }) as never;
  return { cloud, object, storage, env, ctx: { storage } as never };
}
type World = ReturnType<typeof world>;
const events = (w: World) => w.cloud.prepare("SELECT kind, detail_json FROM security_events WHERE tenant_id = ? AND kind LIKE 'sealed.%'").all(TENANT) as { kind: string; detail_json: string }[];
/** Every byte the object and the cloud's database hold. */
const everything = (w: World) => Buffer.concat([w.object.serialize(), w.cloud.serialize()]);

async function filed(w: World, env = w.env()) {
  const { api } = await openHost(w.ctx, env, TENANT);
  const bytes = await pdfOf(EN);
  const up = await api.upload({ bytes, filename: "bergtex.pdf", mime: "application/pdf" });
  return { api, bytes, id: up.invoice!.id, sha: up.sha256! };
}
async function enrolled(api: Awaited<ReturnType<typeof filed>>["api"]) {
  const phone = new FakeAuthenticator();
  const st = await api.passkeyStart({ rpId: RP, origin: ORIGIN });
  await api.passkeyFinish({ code: st.code, credential: phone.register({ challenge: st.challenge, origin: ORIGIN, rpId: RP }), label: "CFO", person: "u_cfo" });
  return phone;
}

describe("a whole invoice with every file encrypted", { timeout: 60_000 }, () => {
  it("uploaded, read, proposed, signed with the passkey, paid once and archived; nothing of the PDF is readable where it is kept", async () => {
    const w = world();
    const { api, bytes, id, sha: docSha } = await filed(w);
    expect(docSha).toBe(sha(bytes));
    expect(await api.invoice(id)).toMatchObject({ status: "ready", vendor: "Bergtex Textil GmbH", total: "1850.00" });
    const phone = await enrolled(api);
    const p = await api.propose(id);
    if (!p.ok) throw new Error(p.reason);
    const credential = phone.sign({ challenge: p.proposal.challenge, origin: ORIGIN, rpId: RP, counter: 1 });
    expect(await api.approve({ proposal_id: p.proposal.id, terms_sha256: p.proposal.terms_sha256, credential, person: "u_cfo", hold: true })).toMatchObject({ status: "approved" });
    const terms = (await api.terms(p.proposal.id))!.terms as unknown as Record<string, unknown>;
    expect(await api.paySigned(p.proposal.id, { ...terms, amount: "1850.01" }, credential)).not.toMatchObject({ outcome: "paid" });
    expect(await api.paySigned(p.proposal.id, terms, credential)).toMatchObject({ outcome: "paid" });
    expect(await api.sync()).toMatchObject({ fed: true, error: null });
    expect(await api.status()).toMatchObject({ chains: { audit: true, ledger: true } });

    // The object holds the document once, encrypted; the cloud's store and the archive only encrypted objects.
    expect(w.object.prepare("SELECT COUNT(*) AS n FROM do_doc_chunks").get()).toEqual({ n: 0 });
    expect((w.object.prepare("SELECT DISTINCT sha256 FROM do_sealed_docs").all() as { sha256: string }[]).map((r) => r.sha256)).toContain(docSha);
    const first = w.cloud.prepare("SELECT key, data FROM cloud_blob_parts WHERE n = 0").all() as { key: string; data: string }[];
    expect(first.map((r) => r.key)).toContain(`t/${TENANT}/docs/${docSha}`);
    expect(first.some((r) => r.key.startsWith(`t/${TENANT}/vault/`))).toBe(true);
    for (const r of first) expect(Buffer.from(r.data, "base64").subarray(0, 15).toString(), r.key).toBe("PURSER-SEALED/1");
    expect(everything(w).includes(bytes.subarray(0, 200))).toBe(false);
    expect(everything(w).includes(Buffer.from(bytes.subarray(0, 192)).toString("base64"))).toBe(false);
    // And it still opens, to the same bytes.
    const f = (await api.vaultFiles()).find((x) => x.path.endsWith(".pdf"))!;
    expect(Buffer.from((await api.vaultFile(f.path))!).subarray(0, 5).toString()).toBe("%PDF-");
    expect(events(w)).toEqual([]);
    expect(w.cloud.prepare("SELECT engine_plain_left, engine_unopenable FROM file_seal_state WHERE tenant_id = ?").get(TENANT)).toEqual({ engine_plain_left: 0, engine_unopenable: 0 });
  });

  it("the document's hash and the hash the CFO signs are the same with encryption and without", async () => {
    const run = async (env: Record<string, string>) => {
      const w = world();
      const { OAUTH_TOKEN_KEY: _none, ...rest } = w.env() as unknown as Record<string, string>;
      const { api, id, sha: s } = await filed(w, { ...rest, ...env } as never);
      const p = await api.propose(id);
      if (!p.ok) throw new Error(p.reason);
      const t = (await api.terms(p.proposal.id))! as unknown as { terms: Record<string, unknown> };
      return { s, terms: t.terms, plain: (w.object.prepare("SELECT COUNT(*) AS n FROM do_doc_chunks").get() as { n: number }).n };
    };
    const sealed = await run({ OAUTH_TOKEN_KEY: KEY_A }), plain = await run({});
    expect(sealed.plain).toBe(0);
    expect(plain.plain).toBeGreaterThan(0);
    expect(sealed.s).toBe(plain.s);
    // Everything in the terms that comes from the document is the same (the ids and times of the two runs are their own).
    for (const k of ["vendor", "amount", "currency", "invoice_no", "reference", "document", "document_sha256"]) expect(sealed.terms[k], k).toEqual(plain.terms[k]);
  });

  it("an engine opened again on the same object reads what it kept", async () => {
    const w = world();
    const a = await filed(w);
    const again = (await openHost(w.ctx, w.env(), TENANT)).api;
    expect(await again.propose(a.id)).toMatchObject({ ok: true });
  });
});

describe("a document that does not open is never paid on", { timeout: 60_000 }, () => {
  const spoil: [string, (w: World, sha: string) => void][] = [
    ["one byte changed", (w, s) => { const r = w.object.prepare("SELECT data FROM do_sealed_docs WHERE sha256 = ? AND n = 0").get(s) as { data: Buffer }; r.data[10]! ^= 1; w.object.prepare("UPDATE do_sealed_docs SET data = ? WHERE sha256 = ? AND n = 0").run(r.data, s); }],
    ["its bytes gone", (w, s) => { w.object.prepare("UPDATE do_sealed_docs SET data = zeroblob(0) WHERE sha256 = ?").run(s); }],
    ["a plain one in its place", (w, s) => { w.object.prepare("DELETE FROM do_sealed_docs WHERE sha256 = ?").run(s); docChunks(w.storage).put(s, Buffer.from("%PDF-1.7 another account")); }],
  ];
  for (const [what, how] of spoil) {
    it(`${what}: no proposal, and a security event`, async () => {
      const w = world();
      const { api, id, sha: s } = await filed(w);
      how(w, s);
      const p = await api.propose(id);
      expect(p).toMatchObject({ ok: false, reason: expect.stringMatching(/not used/) });
      expect(w.object.prepare("SELECT COUNT(*) AS n FROM proposals WHERE kind = 'invoice_payment'").get()).toEqual({ n: 0 });
      expect(events(w)).toHaveLength(1);
      expect(events(w)[0]!.detail_json).toContain(s);
      expect(w.cloud.prepare("SELECT engine_unopenable AS n FROM file_seal_state WHERE tenant_id = ?").get(TENANT)).toEqual({ n: 1 });
    });
  }

  // What "no new payment is made from it" means, and what it does not (the Security page's words, docs/assurance.md): the
  // file is read when the terms are made. Terms made before it broke stand: they are what the CFO sees and signs, and the
  // executor pays exactly those. (That no new proposal is made from it: the tests above.)
  it("broken after its payment was proposed and before the CFO signs: the terms already made can be signed and are paid once, as signed", async () => {
    const w = world();
    const { api, id, sha: s } = await filed(w);
    const phone = await enrolled(api);
    const p = await api.propose(id);
    if (!p.ok) throw new Error(p.reason);
    const terms = (await api.terms(p.proposal.id))!.terms as unknown as Record<string, unknown>;
    spoil[0]![1](w, s);
    const credential = phone.sign({ challenge: p.proposal.challenge, origin: ORIGIN, rpId: RP, counter: 1 });
    expect(await api.approve({ proposal_id: p.proposal.id, terms_sha256: p.proposal.terms_sha256, credential, person: "u_cfo", hold: true })).toMatchObject({ status: "approved" });
    expect(await api.paySigned(p.proposal.id, { ...terms, amount: "1850.01" }, credential)).not.toMatchObject({ outcome: "paid" });
    expect(await api.paySigned(p.proposal.id, terms, credential)).toMatchObject({ outcome: "paid" });
    const payouts = () => w.object.prepare("SELECT request_id, amount FROM transfers").all() as { amount: string }[];
    const paid = payouts();
    expect(paid.map((x) => Number(x.amount))).toEqual([1850]);
    await api.paySigned(p.proposal.id, terms, credential);
    expect(payouts()).toEqual(paid);
  });

  it("the same file sent again puts it right", async () => {
    const w = world();
    const { api, id, bytes, sha: s } = await filed(w);
    spoil[0]![1](w, s);
    expect(await api.propose(id)).toMatchObject({ ok: false });
    expect(await api.upload({ bytes, filename: "bergtex.pdf", mime: "application/pdf" })).toMatchObject({ kind: "duplicate_document" });
    expect(await api.propose(id)).toMatchObject({ ok: true });
    expect(w.cloud.prepare("SELECT engine_unopenable AS n FROM file_seal_state WHERE tenant_id = ?").get(TENANT)).toEqual({ n: 0 });
  });

  it("the key's row missing, another sealing secret, or none: nothing is proposed or filed, never under a new key; restored, it goes on", async () => {
    const w = world();
    const { id, bytes } = await filed(w);
    const row = w.cloud.prepare("SELECT * FROM engine_file_keys WHERE tenant_id = ?").get(TENANT) as { wrapped: string };
    const tryIt = async (env: never) => {
      const { api } = await openHost(w.ctx, env, TENANT);
      expect(await api.propose(id)).toMatchObject({ ok: false });
      await expect(api.upload({ bytes: await pdfOf(EN.replaceAll("1,850.00", "1,851.00")), filename: "next.pdf", mime: "application/pdf" })).rejects.toThrow(/try again later/);
      // What needs no document goes on: the emergency stop above all.
      expect(await api.emergencyStop(true, "CFO", "u_cfo")).toMatchObject({ ok: true });
      expect(await api.status()).toMatchObject({ mode: "test_money" });
    };
    const said = () => w.cloud.prepare("SELECT engine_unopenable AS bad, engine_key_wrong AS wrong FROM file_seal_state WHERE tenant_id = ?").get(TENANT);
    await tryIt(w.env({ OAUTH_TOKEN_KEY: KEY_B }));
    await tryIt(w.env({ OAUTH_TOKEN_KEY: "" }));
    // Only a key away: no document is called unopenable.
    expect(said()).toEqual({ bad: 0, wrong: 0 });
    w.cloud.prepare("DELETE FROM engine_file_keys").run();
    await tryIt(w.env());
    expect(said()).toEqual({ bad: 0, wrong: 1 });
    expect(w.cloud.prepare("SELECT COUNT(*) AS n FROM engine_file_keys").get()).toEqual({ n: 0 });
    // Another key in its place (made for this company by whoever can write the database): refused by its fingerprint.
    const { wrapFileKey, engineFileKeyAad } = await import("../cloud/src/sealedFiles.js");
    const forged = await wrapFileKey(d1Sql(d1(w.cloud)), TENANT, Buffer.alloc(32, 9).toString("base64url"), engineFileKeyAad(TENANT));
    w.cloud.prepare("INSERT INTO engine_file_keys (tenant_id, id, wrapped, created_at) VALUES (?, 'main', ?, 'x')").run(TENANT, forged);
    await tryIt(w.env());
    w.cloud.prepare("UPDATE engine_file_keys SET wrapped = ?").run(row.wrapped);
    const { api } = await openHost(w.ctx, w.env(), TENANT);
    expect(sha(bytes)).toBeTruthy();
    expect(await openAsStored(w.storage, d1Sql(d1(w.cloud)), TENANT, sha(bytes))).toEqual(Buffer.from(bytes));
    expect(new Set(events(w).map((e) => e.kind))).toEqual(new Set(["sealed.key_missing"]));
    for (const e of events(w)) expect(e.detail_json).not.toContain("paid on");
    expect(await api.invoice(id)).toMatchObject({ id });
  });

  it("production without the sealing key files nothing and names the secret", async () => {
    const w = world();
    const { api } = await openHost(w.ctx, w.env({ OAUTH_TOKEN_KEY: "", DEPLOYMENT: "production" }), REAL);
    await expect(api.upload({ bytes: await pdfOf(EN), filename: "b.pdf", mime: "application/pdf" })).rejects.toThrow(/OAUTH_TOKEN_KEY/);
    expect(w.object.prepare("SELECT COUNT(*) AS n FROM ap_documents").get()).toEqual({ n: 0 });
    expect(w.object.prepare("SELECT COUNT(*) AS n FROM do_doc_chunks").get()).toEqual({ n: 0 });
  });
});

describe("documents from before", { timeout: 60_000 }, () => {
  it("a demo company filed before the key was set: read as they are, then encrypted, and a plain one refused from then on", async () => {
    const w = world();
    const before = await filed(w, w.env({ OAUTH_TOKEN_KEY: "" }));
    expect((w.object.prepare("SELECT COUNT(*) AS n FROM do_doc_chunks").get() as { n: number }).n).toBeGreaterThan(0);
    const { api } = await openHost(w.ctx, w.env(), TENANT);
    for (let i = 0; i < 6; i++) { vi.setSystemTime(new Date(Date.now() + 61_000)); await api.invoices(); }
    expect(w.object.prepare("SELECT COUNT(*) AS n FROM do_doc_chunks").get()).toEqual({ n: 0 });
    expect(await api.propose(before.id)).toMatchObject({ ok: true });
    // One put back plain.
    w.object.prepare("DELETE FROM do_sealed_docs WHERE sha256 = ?").run(before.sha);
    docChunks(w.storage).put(before.sha, before.bytes);
    await expect(openAsStored(w.storage, d1Sql(d1(w.cloud)), TENANT, before.sha)).rejects.toBeInstanceOf(DocUnopenable);
    expect(events(w).map((e) => e.kind)).toContain("sealed.downgrade_refused");
  });
});

// --- The parts by themselves -----------------------------------------------------------------------------------------------

function part(o: { key?: string | null; tenant?: string; w?: World; production?: boolean; plainRefused?: boolean } = {}) {
  const w = o.w ?? world(), sql = d1Sql(d1(w.cloud)), tenant = o.tenant ?? TENANT;
  useFieldKey(o.key === undefined ? KEY_A : o.key);
  useTenantKeys(sql);
  w.storage.sql.exec("CREATE TABLE IF NOT EXISTS ap_scan_readings (invoice_id TEXT PRIMARY KEY, doc_sha256 TEXT NOT NULL, boxes_json TEXT NOT NULL DEFAULT '[]', transcription TEXT)");
  const state = { get: (k: string) => (w.storage.sql.exec("SELECT value FROM do_state WHERE key = ?", k).toArray()[0]?.value as string | undefined) ?? null, set: (k: string, v: string) => { w.storage.sql.exec("INSERT INTO do_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", k, v); } };
  return { w, sql, state, files: engineFiles({ storage: w.storage, sql, tenantId: tenant, state, ...(o.production ? { production: true } : {}), ...(o.plainRefused ? { plainRefused: true } : {}) }) };
}

describe("the engine's document store", () => {
  it("nothing is kept or opened before the key was fetched", () => {
    const { files } = part();
    expect(() => files.docs.put(sha(Buffer.from("x")), Buffer.from("x"))).toThrow(DocUnopenable);
  });

  it("empty, one piece, a piece and a byte, the largest accepted (16 MB)", async () => {
    const { files } = part();
    await files.enter();
    for (const n of [0, 5, 1024 * 1024, 1024 * 1024 + 1, 16 * 1024 * 1024]) {
      const b = Buffer.alloc(n, 3);
      expect(sha(files.docs.get(files.docs.put(sha(b), b)))).toBe(sha(b));
    }
    await files.leave();
  });

  it("a file dropped from the quarantine is gone, its pieces too, and no other one with it", async () => {
    const { files, w } = part();
    await files.enter();
    const a = Buffer.alloc(1024 * 1024 + 9, 1), b = Buffer.from("another"), pa = files.docs.put(sha(a), a), pb = files.docs.put(sha(b), b);
    expect(w.object.prepare("SELECT COUNT(*) AS n FROM do_sealed_docs WHERE instr(data, ?) > 0").get(b)).toEqual({ n: 0 });
    files.docs.drop!("mem:not-ours"); files.docs.drop!(pa);
    expect(() => files.docs.get(pa)).toThrow();
    expect(w.object.prepare("SELECT COUNT(*) AS n FROM do_sealed_docs WHERE sha256 = ?").get(sha(a))).toEqual({ n: 0 });
    expect(files.docs.get(pb).equals(b)).toBe(true);
    await files.leave();
  });

  it("the line cut out of a scan goes with its document: the places stay, and another document's cut too", async () => {
    const { files, w } = part(), db = openDb(":memory:");
    useLedgerSeal(db, files.seal);
    await files.enter();
    const a = Buffer.from("a scan"), pa = files.docs.put(sha(a), a), box = { page: 1 } as never, json = boxesJson(db, sha(a), [box], "iVBORw0KGgoAAAA"), other = boxesJson(db, "d2", [box], "iVBORw0KGgoAAAA");
    w.storage.sql.exec("INSERT INTO ap_scan_readings (invoice_id, doc_sha256, boxes_json) VALUES ('AP-1', ?, ?), ('AP-2', 'd2', ?)", sha(a), json, other);
    files.docs.drop!(pa);
    expect(w.object.prepare("SELECT boxes_json AS b FROM ap_scan_readings ORDER BY invoice_id").all()).toEqual([{ b: JSON.stringify([box]) }, { b: other }]);
    await files.leave();
  });

  it("a piece from another document or another company, two pieces swapped, or one missing, does not open", async () => {
    const { files, w } = part();
    await files.enter();
    const a = Buffer.alloc(2 * 1024 * 1024 + 9, 1), b = Buffer.alloc(2 * 1024 * 1024 + 9, 2);
    const pa = files.docs.put(sha(a), a), pb = files.docs.put(sha(b), b);
    const keep = w.object.prepare("SELECT * FROM do_sealed_docs").all() as { sha256: string; n: number; iv: Buffer; data: Buffer }[];
    const put = (s: string, n: number, from: { iv: Buffer; data: Buffer }) => w.object.prepare("UPDATE do_sealed_docs SET iv = ?, data = ? WHERE sha256 = ? AND n = ?").run(from.iv, from.data, s, n);
    const of = (s: string, n: number) => keep.find((r) => r.sha256 === s && r.n === n)!;
    put(sha(a), 0, of(sha(b), 0));
    expect(() => files.docs.get(pa)).toThrow(DocUnopenable);
    put(sha(a), 0, of(sha(a), 1)); put(sha(a), 1, of(sha(a), 0));
    expect(() => files.docs.get(pa)).toThrow(DocUnopenable);
    w.object.prepare("DELETE FROM do_sealed_docs WHERE sha256 = ? AND n = 2").run(sha(b));
    expect(() => files.docs.get(pb)).toThrow(DocUnopenable);
    // Another company's engine on the same bytes, with its own key.
    put(sha(a), 0, of(sha(a), 0)); put(sha(a), 1, of(sha(a), 1));
    expect(sha(files.docs.get(pa))).toBe(sha(a));
    w.object.prepare("DELETE FROM do_state").run();
    const other = part({ w, tenant: OTHER });
    await other.files.enter();
    expect(() => other.files.docs.get(pa)).toThrow(DocUnopenable);
  });

  it("bytes that are not the hash they are filed under are refused, going in and, plain, coming out", async () => {
    const { files, w } = part();
    docChunks(w.storage).put("a".repeat(64), Buffer.from("other bytes"));
    await files.enter();
    expect(() => files.docs.put(sha(Buffer.from("x")), Buffer.from("y"))).toThrow("SHA-256 of its own bytes");
    expect(() => files.docs.get(`do:${"a".repeat(64)}`)).toThrow(DocUnopenable);
    expect(() => files.docs.get("do:none")).toThrow("no document at");
  });

  it("dies between writing the encrypted copy and deleting the plain one: the transaction leaves the plain one, and the next time finishes", async () => {
    const { files, w } = part();
    const b = Buffer.from("an older invoice");
    docChunks(w.storage).put(sha(b), b);
    w.object.exec("CREATE TRIGGER dies BEFORE DELETE ON do_doc_chunks BEGIN SELECT RAISE(ABORT, 'the object died here'); END");
    await files.enter();
    expect(w.object.prepare("SELECT COUNT(*) AS n FROM do_sealed_docs").get()).toEqual({ n: 0 });
    expect(files.docs.get(`do:${sha(b)}`).equals(b)).toBe(true);
    w.object.exec("DROP TRIGGER dies");
    const next = part({ w }).files;
    await next.enter();
    expect(w.object.prepare("SELECT COUNT(*) AS n FROM do_doc_chunks").get()).toEqual({ n: 0 });
    expect(next.docs.get(`do:${sha(b)}`).equals(b)).toBe(true);
  });

  it("PURSER_PLAIN_FILES_REFUSED: a plain one is refused though the object never marked itself", async () => {
    const { files, w } = part({ plainRefused: true });
    const b = Buffer.from("an older invoice");
    docChunks(w.storage).put(sha(b), b);
    await files.enter();
    expect(() => files.docs.get(`do:${sha(b)}`)).toThrow(DocUnopenable);
  });

  it("the keys deleted with the company: its documents do not open", async () => {
    const { files, w, sql } = part();
    await files.enter();
    const b = Buffer.from("x"), p = files.docs.put(sha(b), b);
    await shredFileKeys(sql, TENANT);
    const later = part({ w }).files;
    await later.enter();
    expect(() => later.docs.get(p)).toThrow(DocUnopenable);
  });

  it("a company's own KMS key, fetched before the cloud's database stopped answering, is used for five minutes at most", async () => {
    const ARN = "arn:aws:kms:eu-central-1:111122223333:key/1234abcd-12ab-34cd-56ef-1234567890ab";
    const credentials = testCredentials();
    const kms = fakeAwsKms({ region: "eu-central-1", credentials, now: () => new Date() });
    kms.symmetric.set(ARN, { ...fakeSymmetricKey(), tenant: TENANT });
    const run = async (own: boolean) => {
      const made = part();
      let down = false;
      const real = made.sql, ask = <T,>(f: () => Promise<T>) => (down ? Promise.reject(new Error("D1 timed out")) : f());
      const sql: Sql = { all: (q, x) => ask(() => real.all(q, x)), first: (q, x) => ask(() => real.first(q, x)), run: (q, x) => ask(() => real.run(q, x)), batch: (x) => ask(() => real.batch(x)), exec: (x) => ask(() => real.exec(x)) };
      useTenantKeys(sql, { aws: { credentials: async () => credentials }, fetch: kms.fetch, now: () => new Date() });
      if (own) await setCustomerKey(sql, TENANT, { mode: "byok", provider: "aws-kms", key: ARN }, "u_owner", new Date(), async () => ({ moved: 0, left: 0, unopenable: 0 }));
      const files = engineFiles({ storage: made.w.storage, sql, tenantId: TENANT, state: made.state });
      await files.enter();
      const b = Buffer.from("an invoice"), path = files.docs.put(sha(b), b);
      await files.leave();
      down = true;
      const reads = async (minutes: number) => { vi.setSystemTime(new Date(Date.now() + minutes * 60_000)); await files.enter(); try { return files.docs.get(path).equals(b); } catch (e) { expect(e).toBeInstanceOf(DocUnopenable); return false; } finally { await files.leave(); } };
      const out = [await reads(2), await reads(4), await reads(1)];
      down = false;
      return [...out, await reads(1)];
    };
    expect(await run(true)).toEqual([true, false, false, true]);
    expect(await run(false)).toEqual([true, true, true, true]);
  });

  it("the emergency stop, the events and the wipe never wait for the key", async () => {
    let asked = 0;
    const api = withEngineFiles({ emergencyStop: async () => 1, events: async () => 2, wipe: async () => 3, propose: async () => 4 }, { enter: async () => { asked++; }, leave: async () => undefined });
    await api.emergencyStop(); await api.events(); await api.wipe();
    expect(asked).toBe(0);
    await api.propose();
    expect(asked).toBe(1);
  });
});

describe("the text read from a document, and the keys beside the audit chain", () => {
  it("a ledger with a key keeps them encrypted, bound to their place; without one, or moved, they do not open and are never an empty text", async () => {
    const { files } = part();
    const db = openDb(":memory:"), none = openDb(":memory:");
    useLedgerSeal(db, files.seal);
    expect(() => sealLedgerText(db, "Total 1,850.00", transcriptionAad("d1"))).toThrow(DocUnopenable);
    await files.enter();
    const s = sealLedgerText(db, "Total 1,850.00", transcriptionAad("d1"));
    expect(s.startsWith(LEDGER_SEALED)).toBe(true);
    expect(s).not.toContain("1,850");
    expect(openLedgerText(db, s, transcriptionAad("d1"))).toBe("Total 1,850.00");
    expect(() => openLedgerText(db, s, transcriptionAad("d2"))).toThrow(DocUnopenable);
    expect(() => openLedgerText(db, s, auditKeyAad("d1"))).toThrow(DocUnopenable);
    expect(() => openLedgerText(db, `${s.slice(0, -2)}${s.endsWith("AA") ? "BB" : "AA"}`, transcriptionAad("d1"))).toThrow(DocUnopenable);
    expect(() => openLedgerText(none, s, transcriptionAad("d1"))).toThrow(DocUnopenable);
    // A runner's ledger keeps text as before, and takes none that only looks encrypted.
    expect(sealLedgerText(none, "plain", transcriptionAad("d1"))).toBe("plain");
    expect(() => sealLedgerText(none, s, transcriptionAad("d1"))).toThrow(DocUnopenable);
  });

  it("transcriptions from before are encrypted as the engine is used", async () => {
    const { files, w } = part();
    w.storage.sql.exec("INSERT INTO ap_scan_readings (invoice_id, doc_sha256, transcription) VALUES ('AP-1', 'd1', 'Rechnung 21'), ('AP-2', 'd2', NULL)");
    await files.enter();
    const [a, b] = w.storage.sql.exec("SELECT transcription AS t FROM ap_scan_readings ORDER BY invoice_id").toArray() as { t: string | null }[];
    expect(a!.t!.startsWith(LEDGER_SEALED)).toBe(true);
    expect(files.seal.open(a!.t!.slice(LEDGER_SEALED.length), transcriptionAad("d1"))).toBe("Rechnung 21");
    expect(b!.t).toBeNull();
    // Downgrade: a plain one put in its place afterwards is refused, and never encrypted as if it were the company's.
    const db = openDb(":memory:");
    useLedgerSeal(db, files.seal);
    expect(readTranscription(db, { doc_sha256: "d1", transcription: a!.t })).toBe("Rechnung 21");
    expect(() => readTranscription(db, { doc_sha256: "d1", transcription: "Rechnung 99" })).toThrow(DocUnopenable);
    expect(readTranscription(openDb(":memory:"), { doc_sha256: "d1", transcription: "Rechnung 21" })).toBe("Rechnung 21");
  });
});
