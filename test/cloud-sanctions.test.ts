// Sanctions screening in Purser Cloud (21 Dec 2026; docs/security/sanctions-screening.md "In Purser Cloud"). The list
// is not in the Worker's bundle: the platform owner uploads the committed one (POST /v1/admin/sanctions), it is kept in
// the cloud's D1 in parts (cloud/src/sanctionsList.ts), and each company's engine puts it in force before every action
// (cloud/src/engine/sanctionsLoad.ts), so the engine's gates screen as a runner's do. In plain Node, the Durable Object's
// engine (cloud/src/engine/hostWorker.ts openHost) over a D1 stand-in, a fixture list or the committed one, the stand-in
// bank, test money; no network. Breaks if: an exact hit is filed or sent; a close match is paid alone or runs without a
// person; a clean payee is held; no list (or a stale one) stops holding a payment above the limit to pay alone or leaves
// /v1/health quiet; a tampered or other list is taken; anyone but the owner uploads; or a screening touches another
// company's rows.
import Database from "better-sqlite3";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { newAdminKey } from "../cloud/src/adminKeys.js";
import { NOT_UPLOADED, SANCTIONS_RECHECK_MS } from "../cloud/src/engine/sanctionsLoad.js";
import { partsOf, readStoredSanctionsList, sanctionsHealth, SANCTIONS_ASSET_PATH, seedSanctionsList, storedListMeta, SANCTIONS_PART_CHARS, SANCTIONS_UPLOAD_MAX_BYTES } from "../cloud/src/sanctionsList.js";
import { d1Sql, type D1Like } from "../cloud/src/store.js";
import type { SanctionsDataset } from "../src/compliance/sanctions/list.js";
import { listState, useSanctionsList } from "../src/compliance/sanctions/screen.js";
import { SEEDED_SUPPLIERS } from "../src/engine/tryWorld.js";
import { BLOCKED_EVENT } from "../src/policy/blocked.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { ADMIN_TOKEN, ORIGIN as CLOUD_ORIGIN, testCloud, type TestCloud } from "./support/cloud.js";
import { sqliteDoStorage } from "./support/doStorage.js";
import { cleanSanctionsList, committedSanctionsText, seedCleanSanctionsListSync, seedFixtureSanctionsList } from "./support/sanctionsCloud.js";
import { dirBlobs, sqliteSql } from "../cloud/src/node.js";
import { SCHEMA } from "../cloud/src/schema.js";
import { tmpdir } from "node:os";
import { join } from "node:path";

vi.mock("pdfkit", async (orig) => ({ ...(await orig<object>()), registerStdFonts: () => undefined }));
const { openHost } = await import("../cloud/src/engine/hostWorker.js");

/** A test value, not a secret: the engine's checkpoint secret (an engine without one refuses payments). */
const HOST_CHECKPOINT_SECRET = "test-only-cloud-checkpoint-secret-sanctions-0123456789ab";
const RP = "cloud.test", ORIGIN = `https://${RP}`;
// The sample invoice is due 16 Nov 2026 and the engine reads the real date: the date is held at a day before it.
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(new Date("2026-11-10T09:00:00Z")); });
afterAll(() => { vi.useRealTimers(); });
afterEach(() => { useSanctionsList(null); });
const day = (o: number) => new Date(Date.now() + o * 86_400_000).toISOString().slice(0, 10);
/** Past the engine's recheck of the list in force: the next action reads D1 again. */
const later = () => vi.setSystemTime(new Date(Date.now() + SANCTIONS_RECHECK_MS + 1_000));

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

/** A list in the dataset's shape naming `names` (made up, or the fixture supplier's), updated now unless said. */
function listOf(names: string[], builtAt = new Date().toISOString()): SanctionsDataset {
  return { ...cleanSanctionsList(builtAt), entries: [...cleanSanctionsList(builtAt).entries, ...names.map((n, i) => ({ id: `EU.97${i}.01`, list: "EU" as const, type: "entity" as const, names: [n], countries: [] }))] };
}

/** /try companies (cooldown 0, a limit to pay alone of EUR 500.00) in Durable Objects over one cloud database. */
function world(tenants: string[], vars: Record<string, string> = {}) {
  const cloud = new Database(":memory:");
  for (const f of readdirSync("cloud/migrations").sort()) cloud.exec(readFileSync(`cloud/migrations/${f}`, "utf8"));
  const objects = new Map<string, { raw: Database.Database; ctx: never }>();
  for (const id of tenants) {
    cloud.prepare("INSERT INTO tenants (id, slug, name, language, created_at) VALUES (?, ?, 'Screen Co', 'en', '2026-11-01')").run(id, id.replace(/_/g, "-"));
    const raw = new Database(":memory:");
    const storage = { ...sqliteDoStorage(raw), deleteAll: async () => undefined };
    storage.sql.exec("CREATE TABLE IF NOT EXISTS do_state (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID");
    objects.set(id, { raw, ctx: { storage } as never });
  }
  const env = { RP_ID: RP, ORIGIN, DB: d1(cloud), PURSER_CLOUD_CHECKPOINT_KEY: HOST_CHECKPOINT_SECRET, ...vars } as never;
  const open = async (id: string) => (await openHost(objects.get(id)!.ctx, env, id)).api;
  const ledger = (id: string) => objects.get(id)!.raw;
  const audit = (id: string, event: string) => (ledger(id).prepare("SELECT subject, payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(event) as { subject: string; payload_json: string }[]).map((r): Record<string, unknown> => ({ subject: r.subject, ...(JSON.parse(r.payload_json) as Record<string, unknown>) }));
  const transfers = (id: string) => (ledger(id).prepare("SELECT COUNT(*) AS n FROM transfers WHERE transfer_id IS NOT NULL").get() as { n: number }).n;
  return { cloud, sql: d1Sql(d1(cloud)), open, ledger, audit, transfers };
}

const A = "t_try_5709000000000a01", B = "t_try_5709000000000b02";
let counter = 0;
const phone = new FakeAuthenticator();
const sign = (p: { challenge: string }) => phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter });
type Api = Awaited<ReturnType<ReturnType<typeof world>["open"]>>;

async function enrol(api: Api): Promise<void> {
  const st = await api.passkeyStart({ rpId: RP, origin: ORIGIN });
  expect(await api.passkeyFinish({ code: st.code, credential: phone.register({ challenge: st.challenge, origin: ORIGIN, rpId: RP }), label: "CFO", person: "u_cfo" })).toMatchObject({ ok: true });
}
/** The Bergtex invoice (EUR 1,850.00, above the limit to pay alone): filed for the CFO. */
async function fileBig(api: Api) {
  const up = await api.upload({ bytes: await pdfOf(EN), filename: `bergtex-${++counter}.pdf`, mime: "application/pdf" });
  return api.propose(up.invoice!.id);
}
/** Another Bergtex invoice above the limit to pay alone. */
async function fileOther(api: Api) {
  const o = await api.compose({ supplier_key: "bergtex", invoice_no: "INV-SCR-91", amount: "912.00", issue_date: day(0), due_date: day(14), iban: SEEDED_SUPPLIERS[0]!.iban });
  if ("refused" in o) throw new Error(o.refused.message);
  return api.propose(o.invoice!.id);
}
/** The uploaded list is gone from D1. */
const unseed = (cloud: Database.Database) => { for (const t of ["sanctions_list_parts", "sanctions_list"]) cloud.exec(`DELETE FROM ${t}`); };
/** A small Bergtex invoice (within the limit to pay alone). */
async function fileSmall(api: Api, no: string) {
  const small = await api.compose({ supplier_key: "bergtex", invoice_no: no, amount: "321.00", issue_date: day(0), due_date: day(14), iban: SEEDED_SUPPLIERS[0]!.iban });
  if ("refused" in small) throw new Error(small.refused.message);
  return api.propose(small.invoice!.id);
}
/** The CFO approves with the passkey and the one pay route sends it (the /try flow: approved, held, then paid). */
async function approveAndPay(api: Api, p: { id: string; terms_sha256: string; challenge: string }) {
  const sig = sign(p);
  const a = await api.approve({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: sig, person: "u_cfo", hold: true });
  if (a.status !== "approved") return { approve: a, pay: null };
  const terms = (await api.terms(p.id))!;
  return { approve: a, pay: await api.paySigned(p.id, terms.terms as unknown as Record<string, unknown>, sig) };
}

describe("the engine's gates in Purser Cloud, with the list from D1", { timeout: 60_000 }, () => {
  it("no list uploaded: missing, warned on /v1/health; a payment above the limit is held, one within it still paid alone", async () => {
    const w = world([A]);
    seedCleanSanctionsListSync(w.cloud);
    const api = await w.open(A);
    await enrol(api);
    // Filed while there was a list; the guard asks again when it is paid.
    const big = await fileBig(api);
    if (!big.ok) throw new Error(big.reason);
    unseed(w.cloud);
    later();
    // Nothing above the limit is filed now, so nobody is asked for Face ID over it.
    const again = await fileOther(api);
    expect(again).toEqual({ ok: false, reason: expect.stringMatching(/^sanctions_hold: no sanctions list could be loaded.*waits until the list is updated.*nothing was filed, so there is nothing to sign yet$/) });
    expect(listState(7)).toMatchObject({ status: "missing", words: expect.stringContaining(NOT_UPLOADED) });
    expect(await sanctionsHealth(w.sql, new Date())).toMatchObject({ ok: false, status: "missing" });
    const before = w.transfers(A);
    const { pay } = await approveAndPay(api, big.proposal);
    expect(pay).toMatchObject({ outcome: "refused", layers: { signature: { verified: true }, executor: { accepted: false, said: expect.stringMatching(/sanctions_hold:/) } } });
    expect(w.transfers(A)).toBe(before);
    // The /try pay route asks the execution guard inside a transaction it always rolls back (src/engine/host.ts paySigned):
    // the guard's words come back, nothing is kept but try.pay; a real company's refusal is recorded (below).
    expect((pay as { layers: { executor: { said: string } } }).layers.executor.said).toMatch(/sanctions_hold: no sanctions list could be loaded \(no sanctions list was uploaded.*waits until the list is updated/);
    expect(w.ledger(A).prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(big.proposal.id)).toEqual({ status: "APPROVED" });
    // Within the limit to pay alone, the CFO policy's default (sanctions.stale_hold "above_limit") lets the agent pay.
    const small = await fileSmall(api, "INV-SCR-1");
    expect(small).toMatchObject({ ok: true });
    expect(w.transfers(A)).toBe(before + 1);
  });

  it("an exact hit is refused at filing, recorded in the company's own ledger; nothing is filed or paid", async () => {
    const w = world([A]);
    seedCleanSanctionsListSync(w.cloud, listOf(["Bergtex Textil"]));
    const api = await w.open(A);
    expect(listState(7)).toMatchObject({ status: "fresh" });
    const r = await fileBig(api);
    expect(r).toEqual({ ok: false, reason: expect.stringMatching(/^sanctions_hit: the payee "Bergtex Textil GmbH".*exactly "Bergtex Textil".*refused at filing, nothing is paid/) });
    expect(w.audit(A, "sanctions.refused")).toEqual([expect.objectContaining({ where: "at filing", list_version: expect.stringMatching(/test fixture/) })]);
    expect(w.ledger(A).prepare("SELECT COUNT(*) AS n FROM proposals WHERE kind = 'invoice_payment'").get()).toEqual({ n: 0 });
  });

  it("an exact hit listed after the CFO signed is refused before execution: the bank is never called", async () => {
    const w = world([A]);
    seedCleanSanctionsListSync(w.cloud);
    const api = await w.open(A);
    await enrol(api);
    const big = await fileBig(api);
    if (!big.ok) throw new Error(big.reason);
    const sig = sign(big.proposal);
    expect(await api.approve({ proposal_id: big.proposal.id, terms_sha256: big.proposal.terms_sha256, credential: sig, person: "u_cfo", hold: true })).toMatchObject({ status: "approved", held: true });
    // The owner uploads a list that now names the payee; the engine reads it at its next check.
    seedCleanSanctionsListSync(w.cloud, listOf(["Bergtex Textil"]));
    later();
    const before = w.transfers(A);
    const terms = (await api.terms(big.proposal.id))!;
    expect(await api.paySigned(big.proposal.id, terms.terms as unknown as Record<string, unknown>, sig)).toMatchObject({ outcome: "refused", transfers_before: before, transfers_after: before, layers: { executor: { said: expect.stringMatching(/sanctions_hit:/) } } });
    expect(w.ledger(A).prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(big.proposal.id)).toEqual({ status: "APPROVED" });
  });

  it("the FIDO Alliance's list of unsafe kinds of key is taken in at the same moment: the key signs nothing new (cloud/src/engine/keyModelsLoad.ts)", async () => {
    const w = world([A]), MODEL = "6a5f1c3e-1111-4222-8333-444455556666";
    seedCleanSanctionsListSync(w.cloud);
    const api = await w.open(A);
    await enrol(api);
    w.ledger(A).prepare("UPDATE passkeys SET aaguid = ?").run(MODEL);
    const big = await fileBig(api);
    if (!big.ok) throw new Error(big.reason);
    w.cloud.prepare("INSERT INTO key_models (id, tried_at, state, read_at, list_no, next_update, models) VALUES ('current', ?, 'read', ?, 312, '2027-01-01', ?)")
      .run(new Date().toISOString(), new Date().toISOString(), JSON.stringify([{ aaguid: MODEL, status: "REVOKED", description: "Bad Key 5" }]));
    later();
    const { approve } = await approveAndPay(api, big.proposal);
    expect(approve).toMatchObject({ status: "refused", message: expect.stringMatching(/kind of key as unsafe.*Bad Key 5: REVOKED/) as string });
    expect((await api.status()).passkeys).toEqual([expect.objectContaining({ model_stopped: { model: "Bad Key 5", status: "REVOKED" } })]);
    expect(w.cloud.prepare("SELECT COUNT(*) AS n FROM security_events WHERE tenant_id = ? AND kind = 'approval_key.model_stopped'").get(A)).toEqual({ n: 1 });
  });

  it("a company outside /try: filed while clean, the payee listed before the CFO signs: refused before execution and recorded in its ledger", async () => {
    const R = "t_screenco01";
    // A test run's own values (ENGINE_TEST_DEFAULTS, as the workerd tests run the Worker): paid once approved, no cancel window.
    const w = world([R], { ENGINE_TEST_DEFAULTS: "on" });
    seedCleanSanctionsListSync(w.cloud);
    const api = await w.open(R);
    await enrol(api);
    const big = await fileBig(api);
    if (!big.ok) throw new Error(big.reason);
    const before = w.transfers(R);
    seedCleanSanctionsListSync(w.cloud, listOf(["Bergtex Textil"]));
    later();
    const a = await api.approve({ proposal_id: big.proposal.id, terms_sha256: big.proposal.terms_sha256, credential: sign(big.proposal), person: "u_cfo" });
    expect(JSON.stringify(a)).toMatch(/sanctions_hit/);
    expect(w.transfers(R)).toBe(before);
    expect(w.audit(R, "sanctions.refused")).toEqual([expect.objectContaining({ subject: big.proposal.id, where: "before execution", list_version: expect.stringMatching(/test fixture/) })]);
    expect(w.audit(R, BLOCKED_EVENT).map((e) => String(e.reason))).toEqual([expect.stringMatching(/^sanctions_hit:/)]);
  });

  it("a close match is held for a person, never paid alone; it runs only on the CFO's passkey", async () => {
    const w = world([A]);
    seedCleanSanctionsListSync(w.cloud, listOf(["Bergtex Textill"]));
    const api = await w.open(A);
    await enrol(api);
    const before = w.transfers(A);
    const small = await fileSmall(api, "INV-SCR-2");
    if (!small.ok) throw new Error(small.reason);
    expect(small.proposal.status).toBe("PENDING_APPROVAL");
    expect(w.transfers(A)).toBe(before);
    expect(w.audit(A, "sanctions.held").map((e) => e.where)).toEqual(expect.arrayContaining(["at filing", "within the limit"]));
    const { pay } = await approveAndPay(api, small.proposal);
    expect(pay).toMatchObject({ outcome: "paid" });
    expect(w.transfers(A)).toBe(before + 1);
  });

  it("no hit passes: paid alone within the limit, no sanctions event", async () => {
    const w = world([A]);
    seedCleanSanctionsListSync(w.cloud);
    const api = await w.open(A);
    const before = w.transfers(A);
    expect(await fileSmall(api, "INV-SCR-3")).toMatchObject({ ok: true });
    expect(w.transfers(A)).toBe(before + 1);
    for (const e of ["sanctions.refused", "sanctions.held", "sanctions.stale_held"]) expect(w.audit(A, e), e).toEqual([]);
  });

  it("a stale list: warned on /v1/health and a payment above the limit held, as a missing one", async () => {
    const w = world([A]);
    seedCleanSanctionsListSync(w.cloud);
    const api = await w.open(A);
    await enrol(api);
    const big = await fileBig(api);
    if (!big.ok) throw new Error(big.reason);
    seedCleanSanctionsListSync(w.cloud, cleanSanctionsList("2026-10-01T00:00:00.000Z"));
    later();
    // The next one says it before anyone signs: nothing is filed, and its invoice stays ready to pay.
    const next = await fileOther(api);
    expect(next).toEqual({ ok: false, reason: expect.stringMatching(/^sanctions_hold: the sanctions list was last updated 2026-10-01.*nothing was filed/) });
    expect((await api.invoices()).find((i) => i.invoice_no === "INV-SCR-91")).toMatchObject({ status: "ready", proposal: null });
    expect(await sanctionsHealth(w.sql, new Date())).toMatchObject({ ok: false, status: "stale" });
    const { pay } = await approveAndPay(api, big.proposal);
    expect(pay).toMatchObject({ outcome: "refused", transfers_before: 0, transfers_after: 0, layers: { executor: { said: expect.stringMatching(/sanctions_hold: the sanctions list was last updated 2026-10-01/) } } });
  });

  it("a stale or missing list and a batch of small invoices: the batch is refused, none of its payments waits on its own, and every invoice is ready again", async () => {
    for (const list of ["stale", "missing"] as const) {
      const w = world([A]);
      seedCleanSanctionsListSync(w.cloud);
      const api = await w.open(A);
      await enrol(api);
      const ids: string[] = [];
      for (const [no, amount] of [["SM-1", "100.00"], ["SM-2", "120.00"], ["BIG-3", "900.00"]] as const) {
        const o = await api.compose({ supplier_key: "bergtex", invoice_no: no, amount, issue_date: day(0), due_date: day(14), iban: SEEDED_SUPPLIERS[0]!.iban });
        if ("refused" in o) throw new Error(o.refused.message);
        ids.push(o.invoice!.id);
      }
      const stands = async () => (await api.invoices()).filter((i) => ids.includes(i.id)).map((i) => [i.invoice_no, i.status, i.proposal]).sort();
      if (list === "stale") seedCleanSanctionsListSync(w.cloud, cleanSanctionsList("2026-10-01T00:00:00.000Z")); else unseed(w.cloud);
      later();
      for (let press = 1; press <= 2; press++) {
        expect(await api.proposeBatch(ids), `${list}, press ${press}`).toMatchObject({ ok: false, reason: expect.stringMatching(/sanctions_hold: .*nothing was filed/), not_planned: [{ id: ids[2], reason: expect.stringContaining("sanctions_hold") }] });
        expect(w.ledger(A).prepare("SELECT proposal_id FROM proposals WHERE status IN ('PENDING_APPROVAL', 'APPROVED')").all()).toEqual([]);
        expect(await stands()).toEqual([["BIG-3", "ready", null], ["SM-1", "ready", null], ["SM-2", "ready", null]]);
      }
      // The list is up to date again: the same three go in one batch, and nothing was paid meanwhile.
      seedCleanSanctionsListSync(w.cloud);
      later();
      expect(w.transfers(A)).toBe(0);
      expect(await api.proposeBatch(ids)).toMatchObject({ ok: true, not_planned: [], planned: [{ id: ids[0] }, { id: ids[1] }, { id: ids[2] }] });
    }
  });

  it("a part of the stored list changed in D1: refused, the list counts as missing (fail closed)", async () => {
    const w = world([A]);
    seedCleanSanctionsListSync(w.cloud);
    w.cloud.prepare("UPDATE sanctions_list_parts SET piece = replace(piece, 'Quorvin', 'Qu0rvin')").run();
    await w.open(A);
    expect(listState(7)).toMatchObject({ status: "missing", words: expect.stringMatching(/does not match its SHA-256/) });
  });

  it("one company's screening never reads or writes another's rows: the refusal is in A's ledger only; the list's tables hold no company", async () => {
    const w = world([A, B]);
    seedCleanSanctionsListSync(w.cloud, listOf(["Bergtex Textil"]));
    const a = await w.open(A);
    const b = await w.open(B);
    const tenantTables = (w.cloud.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).filter(({ name }) => (w.cloud.prepare(`PRAGMA table_info("${name}")`).all() as { name: string }[]).some((c) => c.name === "tenant_id"));
    const underB = () => Object.fromEntries(tenantTables.map(({ name }) => [name, (w.cloud.prepare(`SELECT COUNT(*) AS n FROM "${name}" WHERE tenant_id = ?`).get(B) as { n: number }).n]));
    const before = underB();
    expect(await fileBig(a)).toMatchObject({ ok: false });
    expect(w.audit(A, "sanctions.refused")).toHaveLength(1);
    expect(w.audit(B, "sanctions.refused")).toEqual([]);
    expect((await b.invoices()).map((i) => i.status)).toEqual(["paid"]); // the /try seed's own paid invoice, nothing filed
    // Nothing new in the cloud's tables under B: A's refusal and its screening stayed in A's own engine.
    expect(underB()).toEqual(before);
    for (const t of ["sanctions_list", "sanctions_list_parts"]) expect((w.cloud.prepare(`PRAGMA table_info("${t}")`).all() as { name: string }[]).map((c) => c.name)).not.toContain("tenant_id");
    // The code that reads and writes the list touches only its own two tables.
    for (const f of ["cloud/src/sanctionsList.ts", "cloud/src/engine/sanctionsLoad.ts"]) {
      const tables = [...readFileSync(f, "utf8").matchAll(/\b(?:FROM|INTO|UPDATE|TABLE IF NOT EXISTS)\s+([a-z_]+)/g)].map((m) => m[1]);
      expect(new Set(tables), f).toEqual(f.endsWith("sanctionsList.ts") ? new Set(["sanctions_list", "sanctions_list_parts"]) : new Set());
    }
  });
});

describe("the Node engine (cloud/src/engine/node.ts) with sanctionsFromCloud, as the Durable Object always runs", () => {
  it("no list in the cloud's database: missing before its first action; with one, that list in force", async () => {
    const { nodeEngines } = await import("../cloud/src/engine/node.js");
    const sql = sqliteSql(":memory:");
    await sql.exec(SCHEMA);
    await sql.run("INSERT INTO tenants (id, slug, name, language, created_at) VALUES ('t_nodescreen1', 'node-screen', 'Node Co', 'en', '2026-11-01')");
    const engines = nodeEngines({ sql, blobs: dirBlobs(mkdtempSync(join(tmpdir(), "screen-"))), rpId: RP, origin: ORIGIN, sanctionsFromCloud: true });
    await engines("t_nodescreen1").status();
    expect(listState(7)).toMatchObject({ status: "missing" });
    const sha = await seedFixtureSanctionsList(sql, cleanSanctionsList());
    const again = nodeEngines({ sql, blobs: dirBlobs(mkdtempSync(join(tmpdir(), "screen-"))), rpId: RP, origin: ORIGIN, sanctionsFromCloud: true });
    await again("t_nodescreen1").status();
    expect(listState(7)).toMatchObject({ status: "fresh", sha256: sha });
  });
});

describe("the owner's upload, POST /v1/admin/sanctions", () => {
  let c: TestCloud;
  beforeAll(() => { c = testCloud(); });
  afterAll(() => c.close());
  const text = committedSanctionsText();
  const post = (body: string, key: string | null = ADMIN_TOKEN, headers: Record<string, string> = {}) => c.req("POST", "/v1/admin/sanctions", { key, raw: body, headers });

  it("refused: a list changed by one byte, or another list (its SHA-256 is not the committed record's); nothing is written", async () => {
    const bad = await post(text.replace("Salim Yasin", "Salim Yasln"));
    expect([bad.status, bad.json.code]).toEqual([409, "sanctions_list_mismatch"]);
    expect(bad.json.error).toMatch(/not the list committed with this deployment.*nothing was written/);
    const other = await post(JSON.stringify(cleanSanctionsList()));
    expect([other.status, other.json.code]).toEqual([409, "sanctions_list_mismatch"]);
    expect(await storedListMeta(c.env.sql)).toBeNull();
    expect((await c.req("GET", "/v1/health")).json.sanctions).toMatchObject({ ok: false, status: "missing" });
  });

  it("refused: anyone but the owner (a company's key, an admin key without every scope, no key)", async () => {
    const T = await c.tenant("sanctions-co", { bare: true });
    expect((await post(text, T.key)).status).toBe(401);
    expect((await post(text, null)).status).toBe(401);
    const k = await newAdminKey({ id: "ops", scopes: ["tenants", "read", "recovery"], days: 30, now: c.clock.now });
    const kept = c.env.adminKeys;
    c.env.adminKeys = k.entry;
    try {
      const r = await post(text, k.key);
      expect(r.status).toBe(403);
      expect(r.json.error).toMatch(/needs the every scope/);
    } finally { c.env.adminKeys = kept; }
    expect(await storedListMeta(c.env.sql)).toBeNull();
  });

  it("refused: not JSON by its type, or larger than the cap; nothing is written", async () => {
    const plain = await c.fetch(`${CLOUD_ORIGIN}/v1/admin/sanctions`, { method: "POST", headers: { authorization: `Bearer ${ADMIN_TOKEN}`, "content-type": "text/plain", origin: CLOUD_ORIGIN }, body: text });
    expect(plain.status).toBe(415);
    const big = await post(" ".repeat(SANCTIONS_UPLOAD_MAX_BYTES + 1));
    expect(big.status).toBe(400);
    expect(big.json.error).toMatch(/larger than 8000000 bytes/);
    expect(await storedListMeta(c.env.sql)).toBeNull();
  });

  it("takes the committed list exactly: kept in parts under D1's limit on one value, read back whole; health says it is this deployment's", async () => {
    const r = await post(text);
    expect(r.status).toBe(200);
    const record = JSON.parse(readFileSync("docs/evidence/sanctions/record.json", "utf8")) as { dataset_sha256: string; entries: number; version: string };
    expect(r.json.sanctions).toMatchObject({ sha256: record.dataset_sha256, entries: record.entries, version: record.version, parts: partsOf(text).length });
    const parts = c.env.sql.all<{ piece: string }>("SELECT piece FROM sanctions_list_parts ORDER BY n");
    const pieces = (await parts).map((p) => p.piece);
    expect(pieces.join("")).toBe(text);
    expect(Math.max(...pieces.map((p) => Buffer.byteLength(p)))).toBeLessThanOrEqual(SANCTIONS_PART_CHARS * 3);
    c.clock.now = new Date("2026-12-22T09:00:00Z");
    expect((await c.req("GET", "/v1/health")).json.sanctions).toMatchObject({ ok: true, status: "fresh", deployed: true, version: record.version });
    c.clock.now = new Date("2027-01-15T09:00:00Z");
    expect((await c.req("GET", "/v1/health")).json.sanctions).toMatchObject({ ok: false, status: "stale" });
    expect((await c.req("GET", "/v1/health")).status).toBe(200);
  });

  // Newer than the committed one by an hour, whenever that was fetched: a fixed day was older than the list of 31 December.
  it("refused: the committed list over a newer one that is whole (409); over one with a damaged part it is the repair", async () => {
    const sha = await seedFixtureSanctionsList(c.env.sql, cleanSanctionsList(new Date(Date.parse((JSON.parse(readFileSync("docs/evidence/sanctions/record.json", "utf8")) as { built_at: string }).built_at) + 3_600_000).toISOString()));
    const r = await post(text);
    expect([r.status, r.json.code]).toEqual([409, "sanctions_list_older"]);
    expect(r.json.error).toMatch(/is newer .* and is whole, so it stays; nothing changed/);
    expect(await storedListMeta(c.env.sql)).toMatchObject({ sha256: sha, entries: 2 });
    expect((await readStoredSanctionsList(c.env.sql))!.dataset.entries).toHaveLength(2);
    await c.env.sql.run("DELETE FROM sanctions_list_parts");
    expect((await post(text)).status).toBe(200);
    expect((await readStoredSanctionsList(c.env.sql))!.dataset.entries.length).toBeGreaterThan(1_000);
  });
});

describe("the deployment's own list, taken from its static files after a deploy", { timeout: 60_000 }, () => {
  const text = committedSanctionsText();
  const record = JSON.parse(readFileSync("docs/evidence/sanctions/record.json", "utf8")) as { dataset_sha256: string; built_at: string; version: string };
  const now = new Date("2026-12-22T09:00:00Z");
  const file = (body: string | null, asked: string[] = []) => async (path: string) => { asked.push(path); return body === null ? null : new Response(body); };

  it("stores the committed list when none is there, asks for it once, and health says it is this deployment's", async () => {
    const { sql } = world([]), asked: string[] = [];
    expect(await seedSanctionsList(sql, file(text, asked), now)).toMatchObject({ sha256: record.dataset_sha256, uploaded_by: "platform:deploy" });
    await seedSanctionsList(sql, file(text, asked), now);
    expect(asked).toEqual([SANCTIONS_ASSET_PATH]);
    expect(await sanctionsHealth(sql, now)).toMatchObject({ ok: true, status: "fresh", deployed: true, version: record.version });
  });

  it("refused: a file changed by one name, or another list; nothing is stored and the list still counts as missing", async () => {
    for (const bad of [text.replace("Salim Yasin", "Salim Yasln"), JSON.stringify(cleanSanctionsList()), ""]) {
      const { sql } = world([]);
      await expect(seedSanctionsList(sql, file(bad), now)).rejects.toMatchObject({ code: "sanctions_list_mismatch" });
      expect(await storedListMeta(sql)).toBeNull();
      expect(await sanctionsHealth(sql, now)).toMatchObject({ ok: false, status: "missing" });
    }
  });

  it("never replaces a newer list with the deployment's older one (a rollback); replaces an older one", async () => {
    const newer = world([]), older = world([]);
    const kept = await seedFixtureSanctionsList(newer.sql, cleanSanctionsList(new Date(Date.parse(record.built_at) + 86_400_000).toISOString()));
    expect((await seedSanctionsList(newer.sql, file(text), now))?.sha256).toBe(kept);
    await seedFixtureSanctionsList(older.sql, cleanSanctionsList(new Date(Date.parse(record.built_at) - 86_400_000).toISOString()));
    expect((await seedSanctionsList(older.sql, file(text), now))?.sha256).toBe(record.dataset_sha256);
  });

  it("two versions at once: a newer list stored while the older file is being read stays in force, with all its parts", async () => {
    const { sql } = world([]);
    const newer = cleanSanctionsList(new Date(Date.parse(record.built_at) + 3_600_000).toISOString());
    let kept = "";
    const slow = async () => { kept = await seedFixtureSanctionsList(sql, newer); return new Response(text); };
    expect((await seedSanctionsList(sql, slow, now))?.sha256).toBe(kept);
    expect((await readStoredSanctionsList(sql))?.dataset.version).toBe(newer.version);
    expect((await sql.all<{ sha256: string }>("SELECT DISTINCT sha256 FROM sanctions_list_parts")).map((r) => r.sha256)).toEqual([kept]);
  });

  it("a refused file leaves the older list in force; a list too old by its own date is stale the day it is stored", async () => {
    const { sql } = world([]);
    const old = await seedFixtureSanctionsList(sql, cleanSanctionsList(new Date(Date.parse(record.built_at) - 86_400_000).toISOString()));
    await expect(seedSanctionsList(sql, file("<html>"), now)).rejects.toMatchObject({ code: "sanctions_list_mismatch" });
    expect((await storedListMeta(sql))?.sha256).toBe(old);
    const late = new Date(Date.parse(record.built_at) + 8 * 86_400_000);
    await seedSanctionsList(sql, file(text), late);
    expect(await sanctionsHealth(sql, late)).toMatchObject({ ok: false, status: "stale", deployed: true });
  });

  it("the file is for the Worker alone: a visitor asking for it gets 404", async () => {
    const c = testCloud();
    try {
      c.env.asset = async () => new Response(text);
      expect((await c.fetch(`${CLOUD_ORIGIN}${SANCTIONS_ASSET_PATH}`)).status).toBe(404);
    } finally { c.close(); }
  });

  it("no file, or an error page instead of it: nothing changes", async () => {
    const { sql } = world([]);
    expect(await seedSanctionsList(sql, undefined, now)).toBeNull();
    expect(await seedSanctionsList(sql, file(null), now)).toBeNull();
    expect(await seedSanctionsList(sql, async () => new Response("gone", { status: 404 }), now)).toBeNull();
    expect(await storedListMeta(sql)).toBeNull();
  });

  it("the engine: signed payments run once it took the file; with a tampered file they stay held", async () => {
    const assets = (body: string) => ({ ASSETS: { fetch: async () => new Response(body) } }) as never;
    const good = world([A], assets(text)), api = await good.open(A);
    expect(listState(400)).toMatchObject({ sha256: record.dataset_sha256 });
    await enrol(api);
    const big = await fileBig(api);
    if (!big.ok) throw new Error(big.reason);
    expect((await approveAndPay(api, big.proposal)).pay).toMatchObject({ outcome: "paid" });
    useSanctionsList(null);
    // The file is changed after a payment was filed and before it is signed: held at the guard, and nothing new is filed.
    let body = text;
    const bad = world([B], { ASSETS: { fetch: async () => new Response(body) } } as never), held = await bad.open(B);
    await enrol(held);
    const p = await fileBig(held);
    if (!p.ok) throw new Error(p.reason);
    unseed(bad.cloud);
    body = text.replace("Salim Yasin", "Salim Yasln");
    useSanctionsList(null);
    const reopened = await bad.open(B);
    expect(listState(7)).toMatchObject({ status: "missing" });
    const before = bad.transfers(B);
    expect(await fileOther(reopened)).toMatchObject({ ok: false, reason: expect.stringMatching(/^sanctions_hold:/) });
    expect((await approveAndPay(reopened, p.proposal)).pay).toMatchObject({ outcome: "refused", layers: { executor: { said: expect.stringMatching(/sanctions_hold:/) } } });
    expect(bad.transfers(B)).toBe(before);
  });
});

describe("the list's parts", () => {
  it("never splits a character pair: a name outside the BMP across a boundary reads back whole", () => {
    const text = `${"a".repeat(SANCTIONS_PART_CHARS - 1)}😀${"b".repeat(10)}`;
    const parts = partsOf(text);
    expect(parts.join("")).toBe(text);
    expect(parts.every((p) => !/[\ud800-\udbff]$/.test(p))).toBe(true);
    expect(parts[0]!.length).toBe(SANCTIONS_PART_CHARS - 1);
  });
});

