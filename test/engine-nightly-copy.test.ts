// Each engine's own nightly copy (P15-022; cloud/src/engine/nightlyCopy.ts, src/ops/platformCopy.ts openNightly), with the
// real engine in its object over a stand-in of the object's storage: made on the alarm, opened only with the owner's key,
// of one company alone, refused after one changed byte, and put back with its paid bill paid. No network, test money.
import Database from "better-sqlite3";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { copySetting, ledgerText, SAME_FOR_MS } from "../cloud/src/engine/nightlyCopy.js";
import { useFieldKey } from "../cloud/src/sealedFields.js";
import type { EngineAnswer } from "../cloud/src/engine/object.js";
import { engineStubs, type EngineNamespace } from "../cloud/src/engine/client.js";
import type { EngineApi } from "../cloud/src/engine/api.js";
import type { D1Like } from "../cloud/src/store.js";
import { useTenantKeys } from "../cloud/src/tenantKeys.js";
import { run as copyCommand } from "../src/cli/platformCopy.js";
import { generateRecipient, publicKeyFile, secretKeyFile } from "../src/crypto/pqenc/keys.js";
import { backupSigner, BackupRefused, dirDestination, type Destination } from "../src/ops/offsiteBackup.js";
import { openNightly } from "../src/ops/platformCopy.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN, NL } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { sqliteDoStorage } from "./support/doStorage.js";
import { seedCleanSanctionsListSync } from "./support/sanctionsCloud.js";

vi.mock("pdfkit", async (orig) => ({ ...(await orig<object>()), registerStdFonts: () => undefined }));
vi.mock("cloudflare:workers", () => ({ DurableObject: class { constructor(protected ctx: unknown, protected env: unknown) {} } }));
const A = "t_nightlyaaaa1", B = "t_nightlybbbb2", RP = "cloud.test", ORIGIN = `https://${RP}`, NOW = new Date("2026-11-10T09:00:00Z"), DAY = 86_400_000;
const owner = generateRecipient(), other = generateRecipient(), seed = Buffer.alloc(32, 7), signer = backupSigner(new Uint8Array(seed));
const setting = (o: object = {}) => JSON.stringify({ worker: "purser-cloud", to: publicKeyFile(owner), signing_seed: seed.toString("base64url"), endpoint: "https://s3.copies.example", bucket: "purser-copies", prefix: "nightly/", region: "eu-central-1", access_key_id: "test-id", secret_access_key: "test-secret-not-a-key", ...o });

/** The owner's bucket: takes a new file, never one over another. */
function bucket() {
  const files = new Map<string, Uint8Array>(), heads: Record<string, string>[] = [];
  let mode: "ok" | "down" | "hangs" | number = "ok";
  const dest = { describe: "the test bucket", list: async () => [...files.keys()], get: async (n: string) => { const b = files.get(n); if (!b) throw new BackupRefused(`no ${n}`); return b; } } as unknown as Destination;
  const fetchIt = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const u = new URL(String(url));
    if (u.host !== "s3.copies.example") throw new Error("no network in tests");
    if (mode === "down") throw new Error("ECONNREFUSED");
    if (mode === "hangs") return new Promise((_ok, no) => { init!.signal!.addEventListener("abort", () => no(new Error("aborted"))); });
    if (typeof mode === "number") return new Response("no", { status: mode });
    const name = u.pathname.replace("/purser-copies/nightly/", "");
    if (files.has(name)) return new Response("exists", { status: 412 });
    heads.push(init!.headers as Record<string, string>);
    files.set(name, new Uint8Array(init!.body as Uint8Array));
    return new Response("", { status: 200 });
  };
  return { files, heads, dest, fetchIt, set: (m: typeof mode) => { mode = m; } };
}

describe("each engine's own nightly copy", { timeout: 90_000 }, () => {
  let cloud: Database.Database, box: ReturnType<typeof bucket>;
  beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(NOW); });
  afterAll(() => { vi.useRealTimers(); });
  afterEach(() => { vi.unstubAllGlobals(); useFieldKey(undefined); useTenantKeys(null); vi.setSystemTime(NOW); });

  type V = string | number | null;
  function d1(db: Database.Database): D1Like {
    const stmt = (sql: string, params: V[] = []) => ({ sql, params, bind: (...v: V[]) => stmt(sql, v),
      all: async <T>() => ({ results: db.prepare(sql).all(...params) as T[] }), first: async <T>() => ((db.prepare(sql).get(...params) as T | undefined) ?? null),
      run: async () => { const s = db.prepare(sql); return { meta: { changes: s.reader ? (s.all(...params), 0) : s.run(...params).changes } }; } });
    return { prepare: (sql: string) => stmt(sql), exec: async (sql: string) => { db.exec(sql); return {}; },
      batch: async (s: unknown[]) => { db.transaction(() => { for (const x of s as { sql: string; params: V[] }[]) db.prepare(x.sql).run(...x.params); })(); return []; } } as unknown as D1Like;
  }
  function start() {
    cloud = new Database(":memory:");
    for (const f of readdirSync("cloud/migrations").sort()) cloud.exec(readFileSync(`cloud/migrations/${f}`, "utf8"));
    for (const [id, slug] of [[A, "nightly-a"], [B, "nightly-b"]]) cloud.prepare("INSERT INTO tenants (id, slug, name, language, created_at) VALUES (?, ?, 'Nightly Co', 'en', '2026-11-01')").run(id, slug);
    seedCleanSanctionsListSync(cloud);
    box = bucket();
    vi.stubGlobal("fetch", box.fetchIt);
  }
  /** One company's object on this SQLite, as the platform would make it, and its alarm. */
  async function engine(tenant: string, db = new Database(":memory:"), copy: string | undefined = setting()) {
    let due: number | null = null;
    const storage = { ...sqliteDoStorage(db), deleteAll: async () => undefined, setAlarm: async (t: number) => { due = t; }, deleteAlarm: async () => { due = null; } };
    const { CompanyEngine } = await import("../cloud/src/engine/object.js");
    const env = { RP_ID: RP, ORIGIN, DB: d1(cloud), PURSER_CLOUD_CHECKPOINT_KEY: "test-only-cloud-checkpoint-secret-host-0123456789abcdef", OAUTH_TOKEN_KEY: Buffer.alloc(32, 41).toString("base64"), ENGINE_TEST_DEFAULTS: "on", ...(copy === undefined ? {} : { PURSER_NIGHTLY_COPY: copy }) };
    const o = new (CompanyEngine as unknown as new (ctx: unknown, env: unknown) => { call(...a: unknown[]): Promise<EngineAnswer>; alarm(): Promise<void> })({ storage }, env);
    const api = engineStubs({ idFromName: (n) => n, get: () => ({ call: (...a) => o.call(...a) }) } as EngineNamespace)(tenant);
    /** The alarms up to this moment, one after another, as the platform runs them. */
    const until = async (t: Date) => { for (let i = 0; i < 40 && due !== null && due <= t.getTime(); i++) { vi.setSystemTime(new Date(Math.max(due, Date.now()))); due = null; await o.alarm(); } vi.setSystemTime(t); };
    return { api, db, storage, until, due: () => due };
  }
  const state = (db: Database.Database, k: string) => (db.prepare("SELECT value FROM do_state WHERE key = ?").get(k) as { value: string } | undefined)?.value;
  async function paidBill(api: EngineApi, text = EN) {
    const id = (await api.upload({ bytes: await pdfOf(text), filename: "bill.pdf", mime: "application/pdf" })).invoice!.id;
    const phone = new FakeAuthenticator(), st = await api.passkeyStart({ rpId: RP, origin: ORIGIN });
    await api.passkeyFinish({ code: st.code, credential: phone.register({ challenge: st.challenge, origin: ORIGIN, rpId: RP }), label: "CFO", person: "u_cfo" });
    const p = await api.propose(id);
    if (!p.ok) throw new Error(p.reason);
    const credential = phone.sign({ challenge: p.proposal.challenge, origin: ORIGIN, rpId: RP, counter: 1 });
    await api.approve({ proposal_id: p.proposal.id, terms_sha256: p.proposal.terms_sha256, credential, person: "u_cfo" });
    return { id, proposal: p.proposal.id };
  }
  const night = (n: number) => new Date(Date.parse("2026-11-10T00:00:00Z") + n * DAY + 5 * 3_600_000);

  it("made at night; it opens with the owner's key alone, names no company in its files, and put back the paid bill stays paid", async () => {
    start();
    const e = await engine(A), bill = await paidBill(e.api);
    expect((await e.api.invoice(bill.id))!.status).toBe("paid");
    expect(box.files.size).toBe(0);
    await e.until(night(1));
    expect(state(e.db, "copy_ok")).toBeDefined();
    const names = [...box.files.keys()];
    expect(names.filter((n) => /^engine-purser-cloud-[0-9a-f]{16}-2026-11-11t.*\.index\.json$/.test(n))).toHaveLength(1);
    expect(names.some((n) => n.startsWith("engine-doc-purser-cloud-"))).toBe(true);
    for (const [n, b] of box.files) { expect(n).not.toContain(A); const t = Buffer.from(b).toString("latin1"); expect(t).not.toContain("Bergtex"); expect(t).not.toContain("audit_log"); }
    const o = { dest: box.dest, secret: owner, signer, database: "purser-cloud", now: night(1) };
    await expect(openNightly({ ...o, secret: other }, A)).rejects.toThrow(/sealed to another key/);
    await expect(openNightly({ ...o, signer: backupSigner(new Uint8Array(32).fill(8)) }, A)).rejects.toThrow(/another key than the pinned/);
    const got = await openNightly(o, A);
    expect(got.rows).toBeGreaterThan(50);
    expect(got.pieces).toBeGreaterThan(0);
    // The object of the same company on what came back: the same chains, the bill paid, and not paid again.
    const back = await engine(A, got.db);
    expect(await back.api.status()).toMatchObject({ chains: { audit: true, ledger: true } });
    expect((await back.api.invoice(bill.id))!.status).toBe("paid");
    const transfers = () => got.db.prepare("SELECT request_id, status FROM transfers ORDER BY request_id").all();
    const was = transfers();
    expect(was).toEqual(e.db.prepare("SELECT request_id, status FROM transfers ORDER BY request_id").all());
    expect(await back.api.retry(bill.proposal)).toMatchObject({ status: "nothing_to_retry" });
    expect((await back.api.propose(bill.id)).ok).toBe(false);
    expect(transfers()).toEqual(was);
    // The document it was read from is there too, byte for byte.
    const papers = (d: Database.Database) => ["do_doc_chunks", "do_sealed_docs"].map((t) => (d.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(t) ? d.prepare(`SELECT * FROM ${t} ORDER BY sha256, n`).all() : []));
    expect(papers(e.db).flat().length).toBeGreaterThan(0);
    expect(papers(back.db)).toEqual(papers(e.db));
    // Another company's object does not take it.
    await expect((await engine(B, got.db)).api.status()).rejects.toThrow(/another company's/);
  });

  it("holds one company's rows and no other's; a changed byte, or a missing document, is refused", async () => {
    start();
    const a = await engine(A), b = await engine(B);
    await paidBill(a.api, EN);
    // Another supplier's bill, held: it stands in that company's ledger all the same.
    await b.api.upload({ bytes: await pdfOf(NL), filename: "bill.pdf", mime: "application/pdf" });
    await a.until(night(1)); vi.setSystemTime(NOW); await b.until(night(1));
    const o = { dest: box.dest, secret: owner, signer, database: "purser-cloud", now: night(1) };
    const got = await openNightly(o, A), words = ledgerText(sqliteDoStorage(got.db)).sql;
    expect(words).toContain(A); expect(words).not.toContain(B);
    const vendorB = (b.db.prepare("SELECT vendor FROM ap_invoices").get() as { vendor: string }).vendor;
    expect(ledgerText(sqliteDoStorage(b.db)).sql).toContain(vendorB);
    expect(words).not.toContain(vendorB);
    for (const end of [".data.pqenc", ".manifest.pqenc", ".index.json"]) {
      const name = [...box.files.keys()].find((n) => n.startsWith(got.name) && n.endsWith(end))!, was = box.files.get(name)!, bad = Uint8Array.from(was);
      bad[Math.floor(bad.length / 2)]! ^= 1;
      box.files.set(name, bad);
      await expect(openNightly(o, A), end).rejects.toThrow(BackupRefused);
      box.files.set(name, was);
    }
    const doc = [...box.files.keys()].filter((n) => n.startsWith("engine-doc-"));
    for (const n of doc) box.files.delete(n);
    await expect(openNightly(o, A)).rejects.toThrow(/a document of .* is not in the copies/);
  });

  it("a place that is down, refuses or never answers stops no payment: the bill is paid, the copy is tried again, and after three nights the platform hears it once a day", async () => {
    start();
    const e = await engine(A);
    await e.api.status();
    // One that never answers is given up; here its time is short.
    const time = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => { const k = new AbortController(); setTimeout(() => k.abort(), 5); return k.signal; });
    box.set("hangs");
    await e.until(new Date(Number(state(e.db, "copy_at"))));
    expect(state(e.db, "copy_tries")).toBe("1");
    time.mockRestore();
    box.set("down");
    await e.until(night(1));
    expect(state(e.db, "copy_ok")).toBeUndefined();
    expect(Number(state(e.db, "copy_tries"))).toBeGreaterThan(1);
    const bill = await paidBill(e.api);
    expect((await e.api.invoice(bill.id))!.status).toBe("paid");
    const alarms = () => (cloud.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'security_log'").get() as { n: number }).n ? (cloud.prepare("SELECT COUNT(*) AS n FROM security_log WHERE detail_json LIKE '%engine_copy_late%'").get() as { n: number }).n : 0;
    expect(alarms()).toBe(0);
    box.set(503);
    vi.setSystemTime(night(4));
    await e.until(new Date(night(4).getTime() + 3 * 3_600_000));
    expect(alarms()).toBe(1);
    // It is back: the next try makes it, and the tries are forgotten.
    box.set("ok");
    await e.until(new Date(night(4).getTime() + 6 * 3_600_000));
    expect(Number(state(e.db, "copy_ok"))).toBeGreaterThan(night(4).getTime());
    expect(state(e.db, "copy_tries")).toBeUndefined();
    expect((await openNightly({ dest: box.dest, secret: owner, signer, database: "purser-cloud", now: new Date() }, A)).rows).toBeGreaterThan(50);
  });

  it("a night on which nothing changed makes no new copy, a week later it does; without the setting, and for a visitor's test company, there is none", async () => {
    start();
    const e = await engine(A);
    await e.api.status();
    await e.until(night(1));
    const ledgers = () => [...box.files.keys()].filter((n) => /^engine-purser-cloud-.*index\.json$/.test(n)).length;
    expect(ledgers()).toBe(1);
    await e.until(night(3));
    expect(ledgers()).toBe(1);
    await e.until(new Date(night(1).getTime() + SAME_FOR_MS + 2 * DAY));
    expect(ledgers()).toBe(2);
    const none = await engine(B, undefined, undefined);
    expect(none.due()).toBeNull();
    // `undefined` takes the default above, so said outright: no setting at all.
    const off = await engine(B, new Database(":memory:"), "");
    await off.api.status();
    expect(state(off.db, "copy_at")).toBeUndefined();
  });

  it("locked for the days the setting names, with a key that only adds; half a setting is refused without repeating a value of it", async () => {
    start();
    const e = await engine(A, undefined, setting({ lock_days: 30 }));
    await e.api.status();
    await e.until(night(1));
    expect(box.heads.length).toBeGreaterThan(2);
    for (const h of box.heads) {
      expect(h).toMatchObject({ "if-none-match": "*", "x-amz-object-lock-mode": "COMPLIANCE" });
      expect(Date.parse(h["x-amz-object-lock-retain-until-date"]!) - Date.now()).toBeGreaterThan(28 * DAY);
      expect(JSON.stringify(h)).not.toContain("test-secret-not-a-key");
    }
    expect(() => copySetting(setting({ secret_access_key: "" }))).toThrow(/not whole: secret_access_key$/);
    expect(() => copySetting("{")).toThrow(/not JSON of this shape/);
    expect(() => copySetting(setting({ endpoint: "https://169.254.169.254" }))).toThrow(/refused/);
    expect(() => copySetting(setting({ endpoint: "http://s3.copies.example" }))).toThrow(/https/);
  });

  it("the owner's command says how old each one is, and ends with 1 when it is older than eight days or not there; a quiet week is no failure", async () => {
    start();
    const e = await engine(A);
    await e.api.status();
    await e.until(night(1));
    const dir = mkdtempSync(join(tmpdir(), "nightly-")), at = join(dir, "copies");
    mkdirSync(at);
    for (const [n, b] of box.files) writeFileSync(join(at, n), b);
    writeFileSync(join(dir, "o.key"), secretKeyFile(owner), { mode: 0o600 });
    writeFileSync(join(dir, "s.pub.json"), JSON.stringify({ ed25519: signer.ed25519, ml_dsa_65: signer.ml_dsa_65 }));
    const said: string[] = [], run = (company: string, now: Date) => copyCommand(["nightly", "--from", at, "--key", join(dir, "o.key"), "--signer-pub", join(dir, "s.pub.json"), "--company", company], (l) => said.push(l), (l) => said.push(l), {}, { now: () => now } as never);
    expect(await run(A, night(1))).toBe(0);
    expect(said.at(-1)).toMatch(/opened and counted the same as when it was sealed/);
    expect(await run(A, night(7))).toBe(0);
    expect(await run(A, night(10))).toBe(1);
    expect(said.at(-1)).toMatch(/OLD/);
    expect(await run(B, night(1))).toBe(1);
    expect(said.at(-1)).toMatch(/no nightly copy/);
    expect(dirDestination(at).describe).toBeTruthy();
  });
});
