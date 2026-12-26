// 24 Dec 2026: a company's accounts under its own key in Purser Cloud (cloud/src/accountMarks.ts and, when its engine opens,
// src/db/accountConvert.ts), through the real engine (openHost) and the real routes. Held here:
//   - with PURSER_SEAL_ACCOUNTS on, an invoice goes from upload to a payment signed with the CFO's passkey, and neither the
//     IBAN nor its plain SHA-256 stands in the columns this covers; off, all is as before;
//   - a conversion that fails leaves the ledger plain and paying; a ledger converted once stays so with the setting off;
//   - with the company's key away nothing is proposed, and the emergency stop still works;
//   - what stood plain in the cloud's own database is moved by the daily job, with no new version of anything.
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { accountMarker, markOldAccounts, sameStoredAccount, useAccountMarks } from "../cloud/src/accountMarks.js";
import type { EngineApi } from "../cloud/src/engine/api.js";
import { engineStubs, type EngineNamespace } from "../cloud/src/engine/client.js";
import type { EngineAnswer } from "../cloud/src/engine/object.js";
import { importTenant } from "../cloud/src/restore.js";
import { useFieldKey } from "../cloud/src/sealedFields.js";
import { engineFileKeyAad, wrapFileKey } from "../cloud/src/sealedFiles.js";
import type { D1Like } from "../cloud/src/store.js";
import { applySync, type SyncBatch } from "../cloud/src/sync.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { useTenantKeys } from "../cloud/src/tenantKeys.js";
import { importSuppliers, suppliersSummary } from "../cloud/src/valueRoutes.js";
import { accountTokens } from "../src/ap/accountToken.js";
import { openDb } from "../src/db/open.js";
import { LEDGER_SEALED } from "../src/db/ledgerSeal.js";
import { ACCOUNT_MARK } from "../src/lib/accountForm.js";
import { ACCOUNT_TOKEN } from "../src/lib/accountToken.js";
import { ibanSha } from "../src/lib/ibanSha.js";
import { SEEDED_SUPPLIERS } from "../src/config/trySample.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { sqliteDoStorage } from "./support/doStorage.js";
import { seedCleanSanctionsListSync } from "./support/sanctionsCloud.js";

vi.mock("pdfkit", async (orig) => ({ ...(await orig<object>()), registerStdFonts: () => undefined }));
vi.mock("cloudflare:workers", () => ({ DurableObject: class { constructor(protected ctx: unknown, protected env: unknown) {} } }));
const { openHost } = await import("../cloud/src/engine/hostWorker.js");

/** Test values, not secrets. */
const KEY_A = Buffer.alloc(32, 41).toString("base64"), KEY_B = Buffer.alloc(32, 42).toString("base64");
const TENANT = "t_try_a1c0000000000009", RP = "cloud.test", ORIGIN = `https://${RP}`;
const NOW = new Date("2026-11-10T09:00:00Z");
const IBAN = /IBAN[:\s]*([A-Z]{2}[0-9A-Z ]+)/.exec(EN)![1]!.replace(/\s/g, "").slice(0, 22);
afterEach(() => { useFieldKey(undefined); useTenantKeys(null); useAccountMarks(false); });

describe("the company's own engine", { timeout: 60_000 }, () => {
  beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(NOW); });
  afterAll(() => { vi.useRealTimers(); });

  type V = string | number | null;
  function d1(db: Database.Database): D1Like {
    const stmt = (sql: string, params: V[] = []) => ({
      sql, params, bind: (...v: V[]) => stmt(sql, v),
      all: async <T>() => ({ results: db.prepare(sql).all(...params) as T[] }),
      first: async <T>() => ((db.prepare(sql).get(...params) as T | undefined) ?? null),
      run: async () => { const s = db.prepare(sql); return { meta: { changes: s.reader ? (s.all(...params), 0) : s.run(...params).changes } }; },
    });
    return { prepare: (sql: string) => stmt(sql), exec: async (sql: string) => { db.exec(sql); return {}; },
      batch: async (s: unknown[]) => { db.transaction(() => { for (const x of s as { sql: string; params: V[] }[]) db.prepare(x.sql).run(...x.params); })(); return []; } } as unknown as D1Like;
  }
  function world() {
    const cloud = new Database(":memory:");
    for (const f of readdirSync("cloud/migrations").sort()) cloud.exec(readFileSync(`cloud/migrations/${f}`, "utf8"));
    cloud.prepare("INSERT INTO tenants (id, slug, name, language, created_at) VALUES (?, 'walk-co', 'Walk Co', 'en', '2026-11-01')").run(TENANT);
    seedCleanSanctionsListSync(cloud);
    const object = new Database(":memory:"), storage = { ...sqliteDoStorage(object), deleteAll: async () => undefined };
    storage.sql.exec("CREATE TABLE IF NOT EXISTS do_state (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID");
    const env = (o: Record<string, string> = {}) => ({ RP_ID: RP, ORIGIN, DB: d1(cloud), PURSER_CLOUD_CHECKPOINT_KEY: "test-only-cloud-checkpoint-secret-host-0123456789abcdef", OAUTH_TOKEN_KEY: KEY_A, PURSER_SEAL_ACCOUNTS: "on", ...o }) as never;
    const at = async (o: Record<string, string> = {}) => (await openHost({ storage } as never, env(o), TENANT)).api;
    /** The same engine as the Worker reaches it: through the company's object and the Worker's stub of it. */
    const stub = async (o: Record<string, string> = {}): Promise<EngineApi> => {
      const { CompanyEngine } = await import("../cloud/src/engine/object.js");
      const of = new (CompanyEngine as unknown as new (ctx: unknown, env: unknown) => { call(...a: unknown[]): Promise<EngineAnswer> })({ storage }, env(o));
      return engineStubs({ idFromName: (n) => n, get: () => ({ call: (...a) => of.call(...a) }) } as EngineNamespace)(TENANT);
    };
    return { cloud, object, at, stub };
  }
  type Api = Awaited<ReturnType<ReturnType<typeof world>["at"]>>;
  const upload = async (api: Api, text = EN) => (await api.upload({ bytes: await pdfOf(text), filename: "bergtex.pdf", mime: "application/pdf" })).invoice!.id;
  async function enrolled(api: Api): Promise<FakeAuthenticator> {
    const phone = new FakeAuthenticator(), st = await api.passkeyStart({ rpId: RP, origin: ORIGIN });
    await api.passkeyFinish({ code: st.code, credential: phone.register({ challenge: st.challenge, origin: ORIGIN, rpId: RP }), label: "CFO", person: "u_cfo" });
    return phone;
  }
  async function pay(api: Api, phone: FakeAuthenticator, id: string, counter = 1): Promise<string> {
    const p = await api.propose(id);
    if (!p.ok) throw new Error(p.reason);
    const credential = phone.sign({ challenge: p.proposal.challenge, origin: ORIGIN, rpId: RP, counter });
    await api.approve({ proposal_id: p.proposal.id, terms_sha256: p.proposal.terms_sha256, credential, person: "u_cfo", hold: true });
    const terms = (await api.terms(p.proposal.id))!.terms as unknown as Record<string, unknown>;
    expect(await api.paySigned(p.proposal.id, { ...terms, amount: "1850.01" }, credential)).not.toMatchObject({ outcome: "paid" });
    return ((await api.paySigned(p.proposal.id, terms, credential)) as { outcome: string }).outcome;
  }
  /** The object's rows, table by table, that hold this text. */
  const holds = (db: Database.Database, text: string): string[] => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[])
    .filter(({ name }) => (db.prepare(`SELECT * FROM "${name}"`).all() as Record<string, unknown>[]).some((r) => Object.values(r).some((v) => typeof v === "string" && v.includes(text)))).map((t) => t.name);
  type World = ReturnType<typeof world>;
  const fed = (w: World, id: string) => w.cloud.prepare("SELECT id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, body_json FROM invoices WHERE tenant_id = ? AND id = ?").get(TENANT, id) as { body_json: string };
  const sentHash = (w: World, id: string) => (w.object.prepare("SELECT sha256 FROM cloud_feed_sent WHERE kind = 'invoices' AND id = ?").get(id) as { sha256: string }).sha256;
  /** What someone holding both databases computes for a guessed IBAN: the row as it stands in the cloud, with the guess's SHA-256 in it. */
  const guessedHash = (w: World, id: string, guess: object = { account_sha256: ibanSha(IBAN) }) => {
    const { body_json, ...row } = fed(w, id), body = JSON.parse(body_json) as { reading: object };
    return createHash("sha256").update(jcs({ ...row, body: { ...body, reading: { ...body.reading, ...guess } } } as Json)).digest("hex");
  };
  const form = (db: Database.Database) => (db.prepare("SELECT form FROM account_form").get() as { form: string } | undefined)?.form ?? "plain";

  it("does not start with a sealing key that came wrapped and no KMS key to open it with (cloud/src/wrappedEnv.ts)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(world().at({ OAUTH_TOKEN_KEY: `kms1.${"A".repeat(40)}.${"B".repeat(16)}.${"C".repeat(40)}` })).rejects.toThrow(/came wrapped/);
  });

  it("an invoice from upload to a signed payment, once; its IBAN and that IBAN's SHA-256 stand in no table but the stand-in bank's own", async () => {
    const w = world(), api = await w.at();
    expect(form(w.object)).toMatch(/^[0-9a-f]{8}$/);
    const id = await upload(api), phone = await enrolled(api);
    expect(await pay(api, phone, id)).toBe("paid");
    expect(await api.sync()).toMatchObject({ fed: true, error: null });
    expect(await api.status()).toMatchObject({ chains: { audit: true, ledger: true } });
    // The stand-in bank keeps its state in do_state, as a bank outside would know the account.
    expect(holds(w.object, IBAN).filter((t) => t !== "do_state")).toEqual([]);
    expect(holds(w.object, ibanSha(IBAN)).filter((t) => t !== "do_state")).toEqual([]);
    expect(holds(w.cloud, ibanSha(IBAN))).toEqual([]);
    // Nor does the hash of what was sent to the read model, beside the row as it stands there, give the account back.
    expect((JSON.parse(fed(w, id).body_json) as { reading: { account_sha256: string } }).reading.account_sha256).toMatch(ACCOUNT_MARK);
    expect(sentHash(w, id)).not.toBe(guessedHash(w, id));
    // The person still sees which account it is.
    expect(JSON.stringify(await api.invoice(id))).toContain(IBAN.slice(-4));
    // The same file with the setting off finds both in the engine: this test sees what it looks for. The read model holds a token then.
    const plain = world(), before = await plain.at({ PURSER_SEAL_ACCOUNTS: "" });
    const first = await upload(before);
    await before.sync();
    expect(holds(plain.object, IBAN)).toContain("ap_invoices");
    expect(holds(plain.object, ibanSha(IBAN))).not.toEqual([]);
    expect(holds(plain.cloud, ibanSha(IBAN))).toEqual([]);
    expect((JSON.parse(fed(plain, first).body_json) as { reading: { account_token: string } }).reading.account_token).toMatch(ACCOUNT_TOKEN);
    expect(sentHash(plain, first)).toBe(guessedHash(plain, first, {}));
    expect(sentHash(plain, first)).not.toBe(guessedHash(plain, first));
  });

  it("switched on for a company with an invoice in hand: it is converted once and that invoice is proposed, signed and paid; off again, it stays converted", async () => {
    const w = world(), off = await w.at({ PURSER_SEAL_ACCOUNTS: "" }), id = await upload(off), phone = await enrolled(off);
    expect(form(w.object)).toBe("plain");
    const on = await w.at();
    const kid = form(w.object);
    expect(kid).not.toBe("plain");
    expect(await pay(on, phone, id)).toBe("paid");
    const again = await w.at({ PURSER_SEAL_ACCOUNTS: "" });
    expect(form(w.object)).toBe(kid);
    expect(await again.invoice(id)).toMatchObject({ status: "paid", vendor: "Bergtex Textil GmbH" });
    // The same invoice a second time, once more a file of its own: no second payment.
    const twice = await again.upload({ bytes: await pdfOf(`${EN}\n`), filename: "again.pdf", mime: "application/pdf" });
    const second = twice.invoice ? await again.propose(twice.invoice.id) : { ok: false };
    expect(second.ok).toBe(false);
    expect((w.object.prepare("SELECT COUNT(*) AS n FROM transfers").get() as { n: number }).n).toBe(1);
  });

  it("a conversion that fails changes nothing: the company goes on as it was, and the next opening converts it", async () => {
    const w = world(), id = await upload(await w.at({ PURSER_SEAL_ACCOUNTS: "" }));
    // A row the conversion cannot write: whatever the reason, nothing may stay half done.
    w.object.exec("CREATE TRIGGER test_fail BEFORE UPDATE OF reading_json ON ap_invoices BEGIN SELECT RAISE(ABORT, 'made to fail'); END");
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined), out = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const api = await w.at();
    const said = JSON.stringify([...log.mock.calls, ...out.mock.calls]);
    log.mockRestore(); out.mockRestore();
    expect(said).toContain("ledger_accounts_not_marked");
    expect(form(w.object)).toBe("plain");
    expect(w.object.prepare("SELECT COUNT(*) AS n FROM account_marks").get()).toEqual({ n: 0 });
    w.object.exec("DROP TRIGGER test_fail");
    expect(await pay(api, await enrolled(api), id)).toBe("paid");
    await w.at();
    expect(form(w.object)).not.toBe("plain");
  });

  it("one invoice's correction that does not open: the company's list still answers and says which one waits; that one is not proposed, the other is paid", async () => {
    const w = world(), api = await w.at(), good = await upload(api), phone = await enrolled(api);
    const bad = await upload(api, EN.replaceAll("BTX-2026-21", "BTX-2026-99").replace("1,850.00", "640.00").replace("1,554.62", "537.82").replace("295.38", "102.18"));
    w.object.prepare("INSERT INTO ap_corrections (invoice_id, n, by_person, note, at, before_json, after_json, changed_json) VALUES (?, 1, 'u_cfo', '', ?, ?, ?, '[\"due_date\"]')").run(bad, NOW.toISOString(), `${LEDGER_SEALED}AAAA`, `${LEDGER_SEALED}AAAA`);
    const all = await api.invoices(), of = (id: string) => all.find((i) => i.id === id)!;
    expect(all.map((i) => i.id)).toEqual(expect.arrayContaining([good, bad]));
    expect(of(bad)).toMatchObject({ payable: false }); expect(of(bad).findings.map((f) => f.code)).toContain("reading_unopened");
    expect(of(good).findings.map((f) => f.code)).not.toContain("reading_unopened");
    expect(await api.propose(bad).catch((e: Error) => ({ ok: false, reason: e.message }))).toMatchObject({ ok: false });
    expect(await pay(api, phone, good)).toBe("paid");
  });

  it("through the object and the route, with the key away: 409 file_unopenable with its reason, not an internal error; with the key back, the answer", async () => {
    const w = world(), p = SEEDED_SUPPLIERS[0]!;
    await w.at({ PURSER_SEAL_ACCOUNTS: "" });
    w.object.prepare("DELETE FROM beneficiaries").run();
    w.object.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_s', ?, ?, ?, ?, 'EUR', 'LOCAL')").run(p.name, p.iban.slice(-4), ibanSha(p.iban), p.bic);
    await w.at();
    const row = w.cloud.prepare("SELECT * FROM engine_file_keys").get() as Record<string, string>;
    w.cloud.prepare("DELETE FROM engine_file_keys").run();
    const c = testCloud();
    try {
      const t = await c.tenant("alpha");
      let engine = await w.stub();
      c.env.engine = () => engine;
      const r = await c.req("GET", "/v1/engine/suppliers", { key: t.key });
      expect([r.status, r.json.code]).toEqual([409, "file_unopenable"]);
      expect(r.json.error).toMatch(/an account of this company cannot be compared: the key .* is missing/);
      w.cloud.prepare(`INSERT INTO engine_file_keys (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`).run(...Object.values(row));
      engine = await w.stub();
      const back = await c.req("GET", "/v1/engine/suppliers", { key: t.key });
      expect(back.status).toBe(200); expect(JSON.stringify(back.json)).toContain(p.name);
    } finally { c.close(); }
  });

  it("with another sealing secret, none, or the key gone, nothing is proposed and nobody is told the account is new; the stop works; with the key back it is paid", async () => {
    const w = world(), api = await w.at(), id = await upload(api), phone = await enrolled(api);
    const row = w.cloud.prepare("SELECT * FROM engine_file_keys").get() as Record<string, string>;
    const without = async (o: Record<string, string>) => {
      const a = await w.at(o);
      expect(await a.propose(id).catch((e: Error) => ({ ok: false, reason: e.message }))).toMatchObject({ ok: false });
      expect((await a.invoices()).map((i) => i.id)).toContain(id);
      expect(await a.status()).toMatchObject({ mode: "test_money" });
    };
    await without({ OAUTH_TOKEN_KEY: KEY_B });
    await without({ OAUTH_TOKEN_KEY: "" });
    w.cloud.prepare("DELETE FROM engine_file_keys").run();
    await without({});
    expect(w.object.prepare("SELECT COUNT(*) AS n FROM proposals WHERE kind = 'invoice_payment'").get()).toEqual({ n: 0 });
    w.cloud.prepare(`INSERT INTO engine_file_keys (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`).run(...Object.values(row));
    const back = await w.at();
    expect(await pay(back, phone, id)).toBe("paid");
    w.cloud.prepare("DELETE FROM engine_file_keys").run();
    expect(await (await w.at()).emergencyStop(true, "CFO", "u_cfo")).toMatchObject({ ok: true });
  });
});

describe("the cloud's own database", () => {
  let c: TestCloud, A: TestTenant, db: TenantDb;
  const H = (ch: string) => ch.repeat(64), sha = ibanSha(IBAN), other = ibanSha("NL91ABNA0417164300");
  beforeEach(async () => { c = testCloud(); A = await c.tenant("alpha"); db = new TenantDb(c.env.sql, A.id); });
  afterEach(() => { c.close(); });
  /** What a company whose engine runs here has: a file key of its own. */
  const withKey = async (t: string) => c.env.sql.run("INSERT INTO engine_file_keys (tenant_id, id, wrapped, created_at) VALUES (?, 'main', ?, 'x') ON CONFLICT DO NOTHING",
    [t, await wrapFileKey(c.env.sql, t, createHash("sha256").update(t).digest("base64url"), engineFileKeyAad(t))]);
  const inv = (o: { status?: string; updated_at?: string; iban_last4?: string; reading?: Record<string, string> } = {}) => {
    const { reading, ...top } = o, row = { id: "AP-1", vendor: "Bergtex GmbH", invoice_no: "BT-1", due_date: "2026-12-01", currency: "EUR", total: "120.00", status: "ready", doc_sha256: H("d"), received_at: "2026-11-02T09:00:00Z", updated_at: "2026-11-02T09:00:00Z", ...top };
    return { ...row, body: { ...row, proposal_id: null, findings: [], reading: reading ?? { iban: `…${IBAN.slice(-4)}`, account_sha256: sha } } };
  };
  const push = async (o: Parameters<typeof inv>[0] = {}) => {
    await c.env.sql.run("INSERT INTO documents (tenant_id, sha256, filename, mime, size, blob_key, received_at) VALUES (?, ?, 'a.pdf', 'application/pdf', 1, 'none', 'x') ON CONFLICT DO NOTHING", [A.id, H("d")]);
    return applySync(db, c.env.blobs, { audit_rows: [], ledger_entries: [], documents: [], vendors: [], invoices: [inv(o)], payments: [], transactions: [] } as unknown as SyncBatch, new Date("2026-11-08T12:00:00Z"));
  };
  const stored = async (table: "invoices" | "object_history" = "invoices") => c.env.sql.all<{ version: number; body_json: string; body_sha256: string }>(`SELECT version, body_json, body_sha256 FROM ${table} WHERE tenant_id = ?`, [A.id]);
  const account = async () => (JSON.parse((await stored())[0]!.body_json) as { reading: { account_sha256: string } }).reading.account_sha256;
  const caller = () => ({ kind: "session", principal: A.owner, user: A.owner, tenantId: A.id, role: "owner", scopes: new Set() }) as never;
  const list = () => c.env.sql.all<{ iban_sha256: string | null; iban_last4: string }>("SELECT iban_sha256, iban_last4 FROM supplier_list WHERE tenant_id = ?", [A.id]);
  const summary = async () => ((await suppliersSummary(db, new URLSearchParams())) as { items: { listed: { account: string } | null }[] }).items[0]!.listed?.account;
  const CSV = `name;iban;country\nBergtex GmbH;${IBAN};${IBAN.slice(0, 2)}\n`;

  /** A reading and a list as Purser Cloud stored them before 25 December 2026: with the plain hash. */
  const pushBefore = async (o: Parameters<typeof inv>[0] = {}) => {
    await push(o);
    const body = jcs(inv(o).body as Json);
    await c.env.sql.run("UPDATE invoices SET body_json = ?, body_sha256 = ? WHERE tenant_id = ? AND id = 'AP-1'", [body, createHash("sha256").update(body).digest("hex"), A.id]);
  };
  const listBefore = async () => {
    await importSuppliers(db, caller(), CSV, NOW);
    expect((await list())[0]!.iban_sha256, "no engine, no key: only the last four are kept").toBe("full");
    await c.env.sql.run("UPDATE supplier_list SET iban_sha256 = ? WHERE tenant_id = ?", [sha, A.id]);
  };

  it("off, or for a company that only pushes from its own runner, the plain hash of a push is not stored", async () => {
    await push();
    expect(await account()).toBeUndefined();
    useAccountMarks(true);
    expect(await accountMarker(c.env.sql, A.id)).toBeNull();
    await push({ status: "paid", updated_at: "2026-11-03T09:00:00Z" });
    expect(await account()).toBeUndefined();
    expect(JSON.stringify([await stored(), await stored("object_history")])).not.toContain(sha);
  });

  it("a list with tokens from before the switch: another account is refused, the same one becomes a mark, and nothing is imported while the engine does not answer", async () => {
    const ledger = openDb(":memory:"), of = accountTokens(ledger), tokens = async (h: string[]) => h.map(of);
    await importSuppliers(db, caller(), CSV, NOW, tokens);
    expect((await list())[0]!.iban_sha256).toBe(of(sha));
    await withKey(A.id); useAccountMarks(true);
    await push();
    expect(await summary(), "a mark beside a token").toBe("not_compared");
    await expect(importSuppliers(db, caller(), CSV, NOW, async () => { throw new Error("away"); })).rejects.toThrow(/nothing was imported/);
    await expect(importSuppliers(db, caller(), `name;iban;country\nBergtex GmbH;DE48500105170532013000;DE\n`, NOW, tokens)).rejects.toThrow(/another account or country/);
    expect((await list())[0]!.iban_sha256).toBe(of(sha));
    expect(await importSuppliers(db, caller(), CSV, NOW, tokens)).toMatchObject({ added: 0, unchanged: 1 });
    expect((await list())[0]!.iban_sha256).toMatch(ACCOUNT_MARK);
    expect(await summary()).toBe("matches");
    // A token is no broken value: the daily job reports none.
    await c.env.sql.run("UPDATE supplier_list SET iban_sha256 = ? WHERE tenant_id = ?", [of(sha), A.id]);
    expect(await markOldAccounts(c.env.sql, NOW)).toMatchObject({ failed: 0, malformed: 0 });
    ledger.close();
  });

  it("on, a push is stored with the mark; the same again, or one stored plain before, is no new version", async () => {
    await pushBefore();
    await withKey(A.id); useAccountMarks(true);
    expect((await push()).invoices).toMatchObject({ added: 0, changed: 0, unchanged: 1 });
    await push({ status: "paid", updated_at: "2026-11-03T09:00:00Z" });
    expect(await account()).toMatch(ACCOUNT_MARK);
    expect((await push({ status: "paid", updated_at: "2026-11-03T09:00:00Z" })).invoices).toMatchObject({ changed: 0, unchanged: 1 });
    expect((await stored())[0]!.version).toBe(2);
    // Another account in the same reading is a change, as before.
    expect((await push({ status: "paid", updated_at: "2026-11-04T09:00:00Z", reading: { iban: "…4300", account_sha256: other } })).invoices).toMatchObject({ changed: 1 });
  });

  it("with the key away a push stores no fingerprint, never the plain one, and a list is not imported; a mark of another key is not taken either", async () => {
    await withKey(A.id); useAccountMarks(true);
    await push();
    const kept = await account();
    await c.env.sql.run("UPDATE engine_file_keys SET wrapped = 'x' WHERE tenant_id = ?", [A.id]);
    await push({ status: "paid", updated_at: "2026-11-03T09:00:00Z" });
    expect(await account()).toBe("");
    expect(await sameStoredAccount(kept, sha, () => db.accountMarker())).toBeNull();
    await expect(importSuppliers(db, caller(), CSV, NOW)).rejects.toThrow(/nothing was imported, try again later/);
    expect(await list()).toEqual([]);
    await c.env.sql.run("DELETE FROM engine_file_keys WHERE tenant_id = ?", [A.id]); await withKey(A.id);
    await push({ status: "paid", updated_at: "2026-11-05T09:00:00Z", reading: { iban: "x", account_sha256: `k1.00000000.${H("a")}` } });
    expect(await account()).toBe("");
  });

  it("a supplier's listed account matches the invoice's, also listed plain and read marked; another account never does", async () => {
    await listBefore();
    expect((await list())[0]!.iban_sha256).toBe(sha);
    await withKey(A.id); useAccountMarks(true);
    await push();
    expect(await summary()).toBe("matches");
    expect(await importSuppliers(db, caller(), CSV, NOW)).toMatchObject({ added: 0, unchanged: 1 });
    await push({ updated_at: "2026-11-04T09:00:00Z", reading: { iban: `…${IBAN.slice(-4)}`, account_sha256: other } });
    expect(await summary()).toBe("differs");
    // The key gone: the same last four digits do not make it the same account.
    await c.env.sql.run("DELETE FROM engine_file_keys WHERE tenant_id = ?", [A.id]);
    expect(await summary()).toBe("not_compared");
  });

  it("listed plain, and the last reading taken in while the key was away: not compared, never a match on four digits; others that differ are said", async () => {
    await listBefore();
    await withKey(A.id); useAccountMarks(true);
    await push();
    await c.env.sql.run("UPDATE engine_file_keys SET wrapped = 'x' WHERE tenant_id = ?", [A.id]);
    // Another account with the same last four digits: its reading says no fingerprint, for the key is away.
    await push({ updated_at: "2026-11-04T09:00:00Z", iban_last4: IBAN.slice(-4), reading: { iban: `…${IBAN.slice(-4)}`, account_sha256: other } });
    expect([(await list())[0]!.iban_sha256, await account()]).toEqual([sha, ""]);
    expect(await summary()).toBe("not_compared");
    await push({ updated_at: "2026-11-05T09:00:00Z", iban_last4: "4300", reading: { iban: "…4300", account_sha256: other } });
    expect(await summary()).toBe("differs");
  });

  it("a stored value that is no fingerprint is passed over and reported; the company's other rows move, also behind a small share, and its list still takes a file", async () => {
    const odd = H("A"), said = vi.spyOn(console, "log").mockImplementation(() => undefined), err = vi.spyOn(console, "error").mockImplementation(() => undefined), warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await listBefore();
    for (const [i, v] of [odd, `${H("a").slice(1)}g`, "cut"].entries()) await c.env.sql.run("INSERT INTO supplier_list (tenant_id, id, name, name_key, country, iban_last4, iban_sha256, imported_at, imported_by) VALUES (?, ?, ?, ?, 'NL', '0000', ?, '2026-11-01', ?)", [A.id, `a_${i}`, `Odd ${i}`, `odd ${i}`, v, A.owner]);
    await pushBefore({ reading: { iban: "…0000", account_sha256: odd } });
    await c.env.sql.run("UPDATE invoices SET id = 'AP-0' WHERE tenant_id = ?", [A.id]);
    await pushBefore();
    await withKey(A.id); useAccountMarks(true);
    for (let i = 0; i < 6; i++) expect(await markOldAccounts(c.env.sql, new Date(NOW.getTime() + i * 86_400_000), 1)).toMatchObject({ companies: 1, failed: 0, malformed: 4 });
    expect(await markOldAccounts(c.env.sql, NOW)).toMatchObject({ moved: 0, left: 0, failed: 0, malformed: 4 });
    const now = (await c.env.sql.all<{ name: string; v: string }>("SELECT name, iban_sha256 AS v FROM supplier_list WHERE tenant_id = ? ORDER BY id", [A.id]));
    expect(now.slice(0, 3).map((r) => r.v)).toEqual([odd, `${H("a").slice(1)}g`, "cut"]);
    expect(now[3]!.v).toMatch(ACCOUNT_MARK);
    expect((await stored()).some((r) => r.body_json.includes(sha))).toBe(false);
    const logged = [said, err, warn].flatMap((x) => x.mock.calls).map(String).filter((l) => l.includes("accounts_malformed"));
    expect(logged.length).toBeGreaterThan(0); expect(logged.join("")).not.toContain(odd);
    // Its own row says it cannot be the same; every other supplier's import goes on.
    expect(await importSuppliers(db, caller(), CSV, NOW)).toMatchObject({ added: 0, unchanged: 1 });
    await expect(importSuppliers(db, caller(), `name;iban;country\nOdd 0;${IBAN};${IBAN.slice(0, 2)}\n`, NOW)).rejects.toThrow(/another account or country/);
    for (const x of [said, err, warn]) x.mockRestore();
  });

  it("the file key replaced after a loss: the list stays closed until the written steps are taken, which do nothing while the key is only away", async () => {
    // The very statements an operator copies: docs/security/key-management.md, "When the file key was replaced".
    const steps = [...readFileSync("docs/security/key-management.md", "utf8").split("#### When the file key was replaced")[1]!.split("```sql")[1]!.split("```")[0]!.matchAll(/^(DELETE [^;]+);/gm)].map((m) => m[1]!.replaceAll("<company>", A.id));
    expect(steps).toHaveLength(2);
    const take = async () => { for (const q of steps) await c.env.sql.run(q, []); };
    const B = await c.tenant("bravo"), dbB = new TenantDb(c.env.sql, B.id);
    const callerB = { kind: "session", principal: B.owner, user: B.owner, tenantId: B.id, role: "owner", scopes: new Set() } as never;
    await withKey(A.id); await withKey(B.id); useAccountMarks(true);
    await importSuppliers(db, caller(), CSV, NOW); await importSuppliers(dbB, callerB, CSV, NOW); await push();
    const before = (await list())[0]!.iban_sha256!;
    // Only away: nothing is taken off, and nothing plain is ever stored in its place.
    const key = (await c.env.sql.first<{ wrapped: string }>("SELECT wrapped FROM engine_file_keys WHERE tenant_id = ?", [A.id]))!.wrapped;
    await c.env.sql.run("DELETE FROM engine_file_keys WHERE tenant_id = ?", [A.id]);
    await take();
    expect((await list())[0]!.iban_sha256).toBe(before);
    await expect(importSuppliers(db, caller(), CSV, NOW)).rejects.toThrow(/nothing was imported/);
    // Replaced: refused day after day, and the daily job says so.
    await c.env.sql.run("INSERT INTO engine_file_keys (tenant_id, id, wrapped, created_at) VALUES (?, 'main', ?, 'y')", [A.id, await wrapFileKey(c.env.sql, A.id, createHash("sha256").update("another").digest("base64url"), engineFileKeyAad(A.id))]);
    expect(key).not.toBe("");
    await expect(importSuppliers(db, caller(), CSV, NOW)).rejects.toThrow(/nothing was imported/);
    expect(await markOldAccounts(c.env.sql, NOW)).toMatchObject({ companies: 2, failed: 1 });
    await take();
    expect(await list()).toEqual([]);
    expect(await importSuppliers(db, caller(), CSV, NOW)).toMatchObject({ added: 1 });
    const after = (await list())[0]!.iban_sha256!;
    expect(after).toMatch(ACCOUNT_MARK); expect(after).not.toBe(before);
    expect(await markOldAccounts(c.env.sql, NOW)).toMatchObject({ companies: 2, failed: 0 });
    // A reading still under the lost key is never taken for the same account; the next one that comes in is compared again.
    expect(await summary()).toBe("not_compared");
    await push({ status: "paid", updated_at: "2026-11-05T09:00:00Z" });
    expect(await summary()).toBe("matches");
    // The other company's list stands.
    expect(await importSuppliers(dbB, callerB, CSV, NOW)).toMatchObject({ added: 0, unchanged: 1 });
  });

  it("the daily job moves what stood plain, each hash of a body made anew, one company's missing key stopping no other; a second run moves nothing", async () => {
    await listBefore();
    await pushBefore(); await pushBefore({ status: "paid", updated_at: "2026-11-03T09:00:00Z" });
    const B = await c.tenant("bravo");
    await c.env.sql.run("INSERT INTO engine_file_keys (tenant_id, id, wrapped, created_at) VALUES (?, 'main', 'not a key', 'x')", [B.id]);
    await withKey(A.id);
    expect(await markOldAccounts(c.env.sql, NOW)).toEqual({ companies: 0, moved: 0, left: 0, failed: 0, malformed: 0 });
    useAccountMarks(true);
    expect(await markOldAccounts(c.env.sql, NOW, 2)).toMatchObject({ companies: 2, failed: 1 });
    for (let i = 0; i < 4; i++) await markOldAccounts(c.env.sql, new Date(NOW.getTime() + (i + 1) * 86_400_000), 2);
    expect(await markOldAccounts(c.env.sql, NOW)).toMatchObject({ moved: 0, left: 0, failed: 1 });
    expect((await list())[0]!.iban_sha256).toMatch(ACCOUNT_MARK);
    for (const r of [...(await stored()), ...(await stored("object_history"))]) {
      expect(r.body_json).not.toContain(sha);
      expect(r.body_sha256).toBe(createHash("sha256").update(r.body_json).digest("hex"));
    }
    expect((await stored())[0]!.version).toBe(2);
    expect(await summary()).toBe("matches");
    expect((await push({ status: "paid", updated_at: "2026-11-03T09:00:00Z" })).invoices).toMatchObject({ changed: 0, unchanged: 1 });
  });

  it("a backup given back to another company brings no mark along: it was made with a key that company does not have", async () => {
    await withKey(A.id); useAccountMarks(true);
    await importSuppliers(db, caller(), CSV, NOW); await push();
    const data = (await c.req("GET", "/v1/export", { key: A.key })).json as Record<string, unknown>;
    expect(JSON.stringify(data)).toContain('k1.');
    expect(data.account_mark_state).toBeUndefined();
    const n = testCloud();
    try {
      const t = await n.tenant("again");
      const only = { ...data, documents: [], documents_to_fetch: [] };
      await importTenant(n.env.sql, n.env.blobs, only, {}, { tenantId: t.id, now: NOW, stillHere: { people: [] } });
      expect((await n.env.sql.all<{ iban_sha256: string | null; iban_last4: string }>("SELECT iban_sha256, iban_last4 FROM supplier_list WHERE tenant_id = ?", [t.id]))[0]).toEqual({ iban_sha256: "full", iban_last4: IBAN.slice(-4) });
      const r = (await n.env.sql.all<{ body_json: string; body_sha256: string }>("SELECT body_json, body_sha256 FROM invoices WHERE tenant_id = ?", [t.id]))[0]!;
      expect(r.body_json).toContain('"account_sha256":""');
      expect(r.body_sha256).toBe(createHash("sha256").update(r.body_json).digest("hex"));
    } finally { n.close(); }
  });
});
