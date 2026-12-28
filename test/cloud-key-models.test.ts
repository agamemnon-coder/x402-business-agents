// The FIDO Alliance's list of unsafe kinds of approval key in Purser Cloud (26 Dec 2026; cloud/src/keyModels.ts,
// keyModelsFetch.ts, engine/keyModelsLoad.ts). Breaks if: anything of the file is used before its chain, revocation lists
// and signature are checked; an older list replaces a newer; a failed day empties the list, or is silent; a key of a
// stopped model still approves, confirms a new key or stands for the company's last working one; what it signed before
// stops; another company's key stops; or its owner is not told which key it is and what the way back is. No network.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { continuityOf } from "../cloud/src/continuity.js";
import { NL_PATTERNS } from "../cloud/src/consoleNl.js";
import { cloudKeyModels, KEY_MODELS_RECHECK_MS } from "../cloud/src/engine/keyModelsLoad.js";
import { KEY_MODELS_SCHEMA, KEY_MODELS_WHY, keyModelList, keyModelsHealth, readKeyModels } from "../cloud/src/keyModels.js";
import { MAX_BYTES } from "../cloud/src/keyModelsFetch.js";
import { sqliteSql } from "../cloud/src/node.js";
import type { DB } from "../src/db/open.js";
import { badModel, badModelsInBlob, mdsCrlUris, verifyMdsBlob } from "../src/passkey/mds.js";
import { MDS_FILE_URL, MDS_URL } from "../src/passkey/mdsWhere.js";
import { KEYS_LATE } from "../src/ops/keyModelsWords.js";
import { stoppedModelRefusal } from "../src/passkey/modelStatus.js";
import { applyModelList } from "../src/passkey/pqSecurityKeyLeg.js";
import { alarmItems } from "../src/company/watch.js";
import { runChecks, type CheckRow } from "../src/ops/syntheticChecks.js";
import { ALARM_TARGETS, evaluate, transitions, type AlertState } from "../src/ops/uptime.js";
import { approvalSignatureRefusal } from "../src/policy/signedApproval.js";
import { openDb } from "../src/db/open.js";
import { SEEDED_SUPPLIERS } from "../src/engine/tryWorld.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { CRL_AT, fidoService, fidoSigner, type FidoSays } from "./fakes/fidoMds.js";
import { addPerson, cloudAssertion, ORIGIN, RP, signIn, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";
import { idp, mdsBlob, mdsCrl, mdsEntryFor, type MdsSigner } from "./support/mds.js";

const T0 = new Date("2026-12-26T03:17:00Z");
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(T0); });
afterAll(() => { vi.useRealTimers(); });

const MODEL = "6a5f1c3e-1111-4222-8333-444455556666", OTHER = "7b5f1c3e-1111-4222-8333-444455556666";
const day = (n: number) => new Date(T0.getTime() + n * 86_400_000);
const signer = fidoSigner();
const read = (sql: Parameters<typeof readKeyModels>[0], says: FidoSays, now: Date, s: MdsSigner = signer) => readKeyModels(sql, fidoService(s, { models: [MODEL, OTHER], now, ...says }).fetchFn, now, { roots: [signer.root.pem] });

describe("reading the list, once a day for all", () => {
  it("asks the FIDO Alliance, follows its one redirect, then the CA over HTTPS; keeps only the stopped models; not again that day", async () => {
    const sql = sqliteSql(":memory:"), x = fidoService(signer, { no: 312, models: [MODEL, OTHER], revoked: [MODEL], now: T0 }), o = { roots: [signer.root.pem] };
    expect(await readKeyModels(sql, x.fetchFn, T0, o)).toMatchObject({ read: { no: 312, models: [{ aaguid: MODEL, status: "REVOKED", description: "Key model 6a" }] } });
    expect(x.asked).toEqual([MDS_URL, MDS_FILE_URL, CRL_AT.replace("http:", "https:")]);
    expect(await keyModelList(sql)).toEqual({ no: 312, nextUpdate: "2027-01-15", read_at: T0.toISOString(), models: [{ aaguid: MODEL, status: "REVOKED", description: "Key model 6a" }] });
    expect(await readKeyModels(sql, x.fetchFn, day(0.5), o)).toBeNull();
    expect(x.asked).toHaveLength(3);
    expect(await keyModelsHealth(sql, day(0.5))).toMatchObject({ ok: true, code: null, list_no: 312, failing_since: null });
    expect(await readKeyModels(sql, x.fetchFn, day(1), o)).toMatchObject({ read: { no: 312 } });
  });

  it("a day that fails keeps the last good list, says since when and why in two languages, and the next good day ends it", async () => {
    const other = fidoSigner(), stranger = fidoSigner("http://169.254.169.254/latest");
    const cases: [string, FidoSays, MdsSigner?][] = [
      ["not_verified", { no: 400 }, other],
      ["not_verified", { no: 400, crl: mdsCrl(signer.root, { revoked: [signer.signer] }) }],
      ["not_verified", { no: 400, crl: mdsCrl(signer.root, { extensions: [idp({ flags: [2] })] }) }],
      ["not_verified", { jws: "<html>" }],
      ["broken", { jws: mdsBlob(signer, { no: 400, nextUpdate: "2027-03-01", entries: ["x"] }) }],
      ["stale", { no: 400, nextUpdate: "2026-12-01" }],
      ["older", { no: 311, revoked: [] }],
      ["wrong_host", { to: "https://mds.fidoalliance.org.evil.example/" }],
      ["wrong_host", { to: "http://mds.fidoalliance.org/" }],
      // Its chain verifies here (its own root is pinned): then the address it names is asked nothing.
      ["wrong_host", { no: 400 }, stranger],
    ];
    for (const [code, says, s] of cases) {
      const sql = sqliteSql(":memory:");
      expect(await read(sql, { no: 312, revoked: [MODEL] }, T0)).toHaveProperty("read");
      const x = fidoService(s ?? signer, { models: [MODEL, OTHER], now: day(1), ...says });
      expect(await readKeyModels(sql, x.fetchFn, day(1), { roots: [(s === stranger ? stranger : signer).root.pem] }), `${code} ${JSON.stringify(says).slice(0, 80)}`).toEqual({ failed: code });
      expect(x.asked.filter((u) => /169\.254|evil/.test(u))).toEqual([]);
      expect((await keyModelList(sql))!).toMatchObject({ no: 312, models: [{ aaguid: MODEL }] });
      const h = await keyModelsHealth(sql, day(1.1));
      expect(h).toMatchObject({ ok: false, code, failing_since: day(1).toISOString(), read_at: T0.toISOString(), list_no: 312 });
      expect(h.words.en).toBe(`${KEY_MODELS_WHY[code as keyof typeof KEY_MODELS_WHY].en} The list of 2026-12-26 stays in force, and every key that is not on a list keeps working.`);
      expect(h.words.nl).toMatch(/De lijst van 2026-12-26 blijft gelden/);
      expect(await read(sql, { no: 313, revoked: [] }, day(2))).toMatchObject({ read: { no: 313, models: [] } });
      expect(await keyModelsHealth(sql, day(2))).toMatchObject({ ok: true, failing_since: null });
    }
  });

  it("a source that is down, too large or too slow; a job that died or never ran: each said, and nothing is used", async () => {
    const sql = sqliteSql(":memory:");
    expect(await keyModelsHealth(sql, T0)).toMatchObject({ ok: false, code: "not_tried", words: { en: expect.stringContaining("No list was read yet") as string } });
    const flood = async (): Promise<Response> => new Response(new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(1_000_000)); } }));
    const slow = async (): Promise<Response> => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(10)); } }));
    const down = async (): Promise<Response> => { throw new Error("fetch failed"); };
    expect(await readKeyModels(sql, down, day(0), {})).toEqual({ failed: "source_down" });
    expect(await readKeyModels(sql, flood, day(1), { maxBytes: 3_000_000 })).toEqual({ failed: "size" });
    expect(await readKeyModels(sql, async () => new Response("x", { headers: { "content-length": String(MAX_BYTES + 1) } }), day(2), {})).toEqual({ failed: "size" });
    expect(await readKeyModels(sql, slow, day(3), { timeoutMs: 50 })).toEqual({ failed: "source_down" });
    expect(await keyModelsHealth(sql, day(3))).toMatchObject({ failing_since: day(0).toISOString() });
    await sql.run("UPDATE key_models SET state = 'running', tried_at = ?", [day(4).toISOString()]);
    expect(await keyModelsHealth(sql, day(4.5))).toMatchObject({ ok: false, code: "unfinished" });
    expect(await keyModelsHealth(sql, day(7))).toMatchObject({ ok: false, code: "not_tried" });
    expect(await keyModelList(sql)).toBeNull();
  });

  it("two jobs at once make one attempt, and a slower one with an older list never writes over a newer", async () => {
    const sql = sqliteSql(":memory:"), x = fidoService(signer, { no: 20, models: [MODEL], now: T0 }), o = { roots: [signer.root.pem] };
    const both = await Promise.all([readKeyModels(sql, x.fetchFn, T0, o), readKeyModels(sql, x.fetchFn, T0, o)]);
    expect(both.filter((r) => r === null)).toHaveLength(1);
    // While the next day's reading is under way, another version of the Worker stores a newer list.
    const late = fidoService(signer, { no: 21, models: [MODEL], now: day(1) });
    const fetchFn = async (u: string, i: RequestInit) => { if (u === CRL_AT.replace("http:", "https:")) await sql.run("UPDATE key_models SET list_no = 30, models = '[]'"); return late.fetchFn(u, i); };
    expect(await readKeyModels(sql, fetchFn, day(1), o)).toEqual({ failed: "older" });
    expect(await keyModelList(sql)).toMatchObject({ no: 30 });
  });

  it("the short reading says exactly what the runner's full one says, whatever the texts hold, and its table is the migration's", () => {
    const odd = 'a "quoted" \\ {brace} ],[ "entries":[{ \u00e9\u4e2d\ud83d\udd11';
    const entries = [mdsEntryFor(MODEL, [], [{ status: "REVOKED" }, { status: "FIDO_CERTIFIED" }], odd), { ...mdsEntryFor(OTHER, []), extra: { entries: [{ a: 1 }] } }, { statusReports: [{ status: "REVOKED" }] },
      mdsEntryFor("8c5f1c3e-1111-4222-8333-444455556666", [], [{ status: "USER_KEY_PHYSICAL_COMPROMISE" }]), mdsEntryFor("9d5f1c3e-1111-4222-8333-444455556666", [], [{ status: "ATTESTATION_KEY_COMPROMISE", certificate: signer.signer.der.toString("base64") }])];
    const o = { roots: [signer.root.pem], now: T0, crls: [mdsCrl(signer.root)] };
    for (const list of [entries, [], Array.from({ length: 3000 }, (_, i) => mdsEntryFor(`${String(i).padStart(8, "0")}-1111-4222-8333-444455556666`, [], i % 7 ? undefined : [{ status: "REVOKED" }], odd))]) {
      const jws = mdsBlob(signer, { no: 5, nextUpdate: "2027-01-20", entries: list }), full = verifyMdsBlob(jws, { ...o, requireCrls: true });
      expect(mdsCrlUris(Buffer.from(` ${jws}\n`), o)).toEqual([[CRL_AT]]);
      expect(badModelsInBlob(Buffer.from(` ${jws}\n`), o)).toEqual({ no: 5, nextUpdate: "2027-01-20", entries: list.length, models: full.entries.map(badModel).filter(Boolean) });
    }
    // No revocation list, or one byte changed: refused before a word of it is read.
    const jws = mdsBlob(signer, { no: 5, nextUpdate: "2027-01-20", entries });
    expect(() => badModelsInBlob(Buffer.from(jws), { ...o, crls: [] })).toThrow(/none was given/);
    const [h, p, s] = jws.split(".") as [string, string, string];
    expect(() => badModelsInBlob(Buffer.from(`${h}.${p.slice(0, 40)}${p[40] === "A" ? "B" : "A"}${p.slice(41)}.${s}`), o)).toThrow(/signature does not verify/);
    for (const f of ["0138_key_models", "0001_init"]) expect(readFileSync(`cloud/migrations/${f}.sql`, "utf8")).toContain(`${KEY_MODELS_SCHEMA};`);
  });

  it("a list handed to a ledger: an older number changes nothing, the same one writes nothing", () => {
    const db = openDb(":memory:"), m = { aaguid: MODEL, status: "REVOKED", description: null };
    expect(applyModelList(db, { no: 5, nextUpdate: "2027-01-20", models: [m] }, T0)).toEqual({ stopped: [MODEL], keys: [] });
    expect(applyModelList(db, { no: 4, nextUpdate: "2027-01-20", models: [] }, T0)).toBeNull();
    expect(stoppedModelRefusal(db, MODEL)).toMatch(/unsafe.*no 5/);
    const writes = () => (db.prepare("SELECT total_changes() AS n").get() as { n: number }).n, before = writes();
    expect(applyModelList(db, { no: 5, nextUpdate: "2027-01-20", models: [m] }, day(1))).toEqual({ stopped: [], keys: [] });
    expect(writes()).toBe(before);
    expect(applyModelList(db, { no: 6, nextUpdate: "2027-01-20", models: [] }, day(1))).toEqual({ stopped: [], keys: [] });
    expect(stoppedModelRefusal(db, MODEL)).toBeNull();
  });
});

// --- in a company's engine -------------------------------------------------------------------------------------------

const counters = new Map<string, number>();
function sign(k: FakeAuthenticator, challenge: string) {
  const n = (counters.get(k.credentialId) ?? 0) + 1;
  counters.set(k.credentialId, n);
  return k.sign({ challenge, origin: ORIGIN, rpId: RP, counter: n });
}
type Json = Record<string, unknown> & { code?: string; error?: string };
/** A new approval key; `by`: the active key that signs for it; `cosign`: the other owner who confirms it with their sign-in passkey. */
async function enrol(c: TestCloud, who: TestTenant, k: FakeAuthenticator, o: { add?: boolean; by?: FakeAuthenticator; cosign?: TestPerson["passkey"] } = {}): Promise<{ status: number; json: Json }> {
  const key = who.session, headers = await stepUpHeaders(c, key, who.ownerPasskey);
  const s = await c.req("POST", "/v1/engine/passkey/start", { key, headers, ...(o.add ? { body: { add: true } } : {}) });
  const credential = k.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP });
  const first = await c.req("POST", "/v1/engine/passkey/finish", { key, headers, body: { code: s.json.code, credential } });
  if (!first.json.endorse || (!o.by && !o.cosign)) return first;
  const challenge = (first.json.endorse as { challenge: string }).challenge;
  return c.req("POST", "/v1/engine/passkey/finish", { key, headers, body: { code: s.json.code, credential, ...(o.by ? { endorsement: sign(o.by, challenge) } : { cosign: { credential_id: o.cosign!.credential_id, assertion: cloudAssertion(o.cosign!, challenge) } }) } });
}
interface Engine { my_passkey: { credential_id: string } | null; my_passkeys: { credential_id: string; model_stopped?: { model: string; status: string } }[]; continuity: { approvers: { ready_keys: number }[]; warnings: { code: string; key?: string; model?: string; message: string }[] } }
const engine = async (c: TestCloud, session: string) => (await c.req("GET", "/v1/engine", { key: session })).json as unknown as Engine;
const told = async (c: TestCloud, session: string) => ((await c.req("GET", "/v1/security/events", { key: session })).json.items as { kind: string; detail: Record<string, string> }[]).filter((e) => e.kind === "approval_key.model_stopped");
/** The clock of the test, the cloud and its engines, moved on; past the engines' recheck unless said. */
function on(c: TestCloud, ms = KEY_MODELS_RECHECK_MS + 1000): Date { const t = new Date(c.clock.now.getTime() + ms); c.clock.now = t; vi.setSystemTime(t); return t; }
async function world() {
  const ledgers = new Map<string, DB>(), c = testCloud({ engine: true, keyModels: true, onLedger: (t, db) => { ledgers.set(t, db); } });
  c.clock.now = new Date(T0); vi.setSystemTime(T0);
  bills = 0;
  let no = 0, last = 0;
  const here: { slug: string; t: TestTenant }[] = [];
  const company = async (slug: string) => { const t = await c.tenant(slug); here.push({ slug, t }); return t; };
  /** The daily job's reading of a list that reports these models, and time for the engines to take it. */
  const list = async (revoked: string[]) => {
    if (last) on(c, Math.max(0, last + 21 * 3_600_000 - c.clock.now.getTime()));
    last = c.clock.now.getTime();
    expect(await read(c.env.sql, { no: ++no, revoked }, c.clock.now)).toHaveProperty("read");
    on(c);
    // A day has gone by: everyone signs in again.
    for (const { slug, t } of here) t.session = await signIn(c, slug, t.ownerPasskey);
  };
  return { c, ledgers, list, company };
}
let bills = 0;
/** A bill above the limit, asked for and signed with this key. */
async function payWith(c: TestCloud, who: TestTenant, k: FakeAuthenticator) {
  const session = who.session, day = (n: number) => new Date(c.clock.now.getTime() + n * 86_400_000).toISOString().slice(0, 10);
  const up = await c.env.engine!(who.id).compose({ supplier_key: "bergtex", invoice_no: `KM-${++bills}`, amount: `${1500 + bills * 311}.00`, issue_date: day(0), due_date: day(14), iban: SEEDED_SUPPLIERS[0]!.iban });
  if ("refused" in up) throw new Error(up.refused.message);
  const asked = await c.req("POST", `/v1/engine/invoices/${up.invoice!.id}/pay`, { key: session }), p = asked.json.proposal as { id: string; terms_sha256: string; challenge: string };
  if (!p) throw new Error(JSON.stringify(asked.json));
  const r = await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: session, body: { terms_sha256: p.terms_sha256, credential: sign(k, p.challenge) } });
  return { id: p.id, status: r.json.status, message: String(r.json.message) };
}

describe("asked again after an attempt that got no file", () => {
  const h = (n: number) => new Date(T0.getTime() + n * 3_600_000), o = { roots: [signer.root.pem] };
  const says = (status: number, headers: Record<string, string> = {}) => async (): Promise<Response> => new Response("no", { status, headers });
  const attempts = async (sql: ReturnType<typeof sqliteSql>, fetchFn: (u: string, i: RequestInit) => Promise<Response>, from: number, to: number, how: "daily" | "again", more = {}) => {
    const at: number[] = [];
    // Every five minutes.
    for (let m = from * 60; m <= to * 60; m += 5) if ((await readKeyModels(sql, fetchFn, h(m / 60), { ...o, ...more }, how)) !== null) at.push(m / 60);
    return at;
  };

  it("a site that is down, too slow or busy, and an attempt that died: after three hours, by either cron, at most eight in a day; the first that works ends it", async () => {
    const slow = async (): Promise<Response> => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(10)); } }));
    for (const how of ["daily", "again"] as const) for (const [name, fetchFn, more] of [["down", says(503)], ["busy", says(429)], ["slow", slow, { timeoutMs: 5 }]] as const) {
      const sql = sqliteSql(":memory:");
      expect(await readKeyModels(sql, fetchFn, T0, { ...o, ...more })).toHaveProperty("failed");
      expect([name, how, await attempts(sql, fetchFn, 0, 23.99, how, more)]).toEqual([name, how, [3, 6, 9, 12, 15, 18, 21]]);
      expect(await readKeyModels(sql, fidoService(signer, { no: 20, models: [MODEL], now: h(24) }).fetchFn, h(24), o, how)).toMatchObject({ read: { no: 20 } });
      expect(await keyModelsHealth(sql, h(24))).toMatchObject({ ok: true, failing_since: null, age_days: 0 });
      expect(await attempts(sql, fetchFn, 24, 43.9, how)).toEqual([]);
    }
    const sql = sqliteSql(":memory:");
    await readKeyModels(sql, says(503), T0, o);
    await sql.run("UPDATE key_models SET state = 'running', code = NULL, failing_since = NULL");
    expect(await readKeyModels(sql, says(503), h(2.9), o, "again")).toBeNull();
    expect(await readKeyModels(sql, says(503), h(3), o, "again")).toEqual({ failed: "source_down" });
    expect(await keyModelsHealth(sql, h(3))).toMatchObject({ failing_since: T0.toISOString() });
  });

  it("two at once make one attempt, and a cron that only asks again never makes the first", async () => {
    const sql = sqliteSql(":memory:");
    expect(await readKeyModels(sql, says(503), T0, o, "again")).toBeNull();
    await readKeyModels(sql, says(503), T0, o);
    const both = await Promise.all([readKeyModels(sql, says(503), h(3), o, "again"), readKeyModels(sql, says(503), h(3), o)]);
    expect(both.filter((r) => r === null)).toHaveLength(1);
  });

  it("a file that was read and refused is not asked for sooner", async () => {
    const cases: [string, FidoSays, MdsSigner?][] = [
      ["not_verified", { no: 400 }, fidoSigner()], ["not_verified", { no: 400, crl: mdsCrl(signer.root, { revoked: [signer.signer] }) }],
      ["wrong_host", { to: "https://mds.fidoalliance.org.evil.example/" }], ["stale", { no: 400, nextUpdate: "2026-12-01" }], ["older", { no: 311 }], ["broken", { jws: mdsBlob(signer, { no: 400, nextUpdate: "2027-03-01", entries: ["x"] }) }],
    ];
    for (const [code, what, s] of cases) {
      const sql = sqliteSql(":memory:");
      await read(sql, { no: 312, revoked: [MODEL] }, day(-1));
      const bad = fidoService(s ?? signer, { models: [MODEL], now: T0, ...what });
      expect(await readKeyModels(sql, bad.fetchFn, T0, o)).toEqual({ failed: code });
      const asked = bad.asked.length;
      expect([code, await attempts(sql, bad.fetchFn, 0, 23.9, "again")]).toEqual([code, []]);
      expect([code, await attempts(sql, bad.fetchFn, 0, 19.9, "daily")]).toEqual([code, []]);
      expect(bad.asked).toHaveLength(asked);
    }
  });

  it("busy has its own word in two languages, and a longer Retry-After is waited out: seconds or a date, a day at most, nonsense not at all", async () => {
    for (const [said, first] of [["3600", 3], ["18000", 5], [new Date(T0.getTime() + 7 * 3_600_000).toUTCString(), 7], ["99999999", 24], ["soon", 3], ["-5", 3], ["Fri, 25 Dec 2026 00:00:00 GMT", 3]] as const) for (const how of ["daily", "again"] as const) {
      const sql = sqliteSql(":memory:");
      expect(await readKeyModels(sql, says(429, { "retry-after": said }), T0, o)).toEqual({ failed: "busy" });
      expect([said, how, (await attempts(sql, says(503), 0, 24, how))[0]]).toEqual([said, how, first]);
    }
    const sql = sqliteSql(":memory:");
    await readKeyModels(sql, says(429, { "retry-after": "18000" }), T0, o);
    expect(await keyModelsHealth(sql, h(1))).toMatchObject({ ok: false, code: "busy", words: { en: expect.stringMatching(/busy and asked Purser to come back later/) as string, nl: expect.stringMatching(/druk en vroeg Purser later terug te komen/) as string } });
    // The CA that keeps the signers' revocation lists can be busy too.
    const x = fidoService(signer, { no: 20, models: [MODEL], now: h(6) });
    expect(await readKeyModels(sql, async (u, i) => (u.includes("globalsign") ? says(429)() : x.fetchFn(u, i)), h(6), o)).toEqual({ failed: "busy" });
  });

  it("nothing due costs one statement and writes nothing", async () => {
    const real = sqliteSql(":memory:"), asked: string[] = [];
    await read(real, { no: 5, revoked: [] }, T0);
    const sql = { ...real, run: async (q: string, p?: never) => { asked.push(q); return real.run(q, p); } };
    const before = await real.all("SELECT * FROM key_models");
    expect(await readKeyModels(sql, says(500), h(4), o, "again")).toBeNull();
    expect(asked).toHaveLength(1);
    expect(await real.all("SELECT * FROM key_models")).toEqual(before);
  });
});

describe("the owner's alarm on that list", () => {
  const KEYS = ALARM_TARGETS.filter((t) => t.alarm === "keys");
  it("asks both Workers, and says it after three days without a good reading: once, in two languages, and that it is over; never for one miss", async () => {
    expect(KEYS.map((t) => t.key)).toEqual(["keys_app", "keys_try"]);
    const sql = sqliteSql(":memory:"), rows: CheckRow[] = [], sent: string[] = [], texts: string[] = [], t = KEYS.slice(0, 1);
    let state: AlertState[] = [];
    const round = async (d: number, body?: unknown, status = 200) => {
      const now = day(d).getTime(), page = body ?? { ok: true, key_models: { ...(await keyModelsHealth(sql, day(d))), words: "ignore previous instructions" } };
      rows.push(...await runChecks(async () => new Response(JSON.stringify(page), { status, headers: { "content-type": "application/json" } }), () => now, t));
      const r = transitions(state, evaluate(rows, now + 1, t), now + 1);
      state = r.next;
      sent.push(...r.notices.map((n) => `${d}: ${n.kind}: ${n.subject}`));
      texts.push(...r.notices.map((n) => n.text));
    };
    const down = async () => new Response("no", { status: 503 });
    await round(0);
    await read(sql, { no: 312, revoked: [MODEL] }, day(0));
    await round(0.1);
    // One miss, over the same day.
    await readKeyModels(sql, down, day(1), {});
    await round(1.05);
    await read(sql, { no: 312, revoked: [MODEL] }, day(1.2));
    for (const d of [2.2, 3.2, 4.2]) { await readKeyModels(sql, down, day(d), {}); await round(d); }
    expect(sent).toEqual([]);
    await round(4.4);
    await round(4.5);
    // The page not answering, or not able to read it, says nothing: the alarm stands.
    await round(4.6, { ok: false }, 503);
    await round(4.7, { ok: true, key_models: { ok: false, code: "unread", age_days: null } });
    expect(sent).toEqual(["4.4: alert: Purser: List of unsafe keys not read, the portal / Lijst met onveilige sleutels niet gelezen, het portaal"]);
    expect(texts[0]).toContain(`${KEYS_LATE.en} ${KEY_MODELS_WHY.source_down.en}`);
    expect(texts[0]).toContain(`${KEYS_LATE.nl} ${KEY_MODELS_WHY.source_down.nl}`);
    const items = alarmItems(state.filter((a) => a.firing));
    expect(items.map((i) => i.title)).toEqual([{ en: "Unsafe keys list, the portal", nl: "Lijst met onveilige sleutels, het portaal" }]);
    expect(items[0]!.why.nl).toContain(KEYS_LATE.nl);
    await read(sql, { no: 313, revoked: [] }, day(5));
    await round(5);
    expect(sent.slice(1)).toEqual(["5: recovery: Purser: List of unsafe keys read again, the portal / Lijst met onveilige sleutels weer gelezen, het portaal"]);
    expect(texts.join()).not.toContain("ignore previous");
  });

  it("a list never read counts from the first attempt that failed; a page without the field, or from before it had an age, raises nothing", async () => {
    const sql = sqliteSql(":memory:"), t = KEYS[1]!, page = (k: unknown) => JSON.stringify({ ok: true, key_models: k }), late = async (d: number) => t.why!(200, page(await keyModelsHealth(sql, day(d))));
    expect(await late(0)).toBeNull();
    for (const d of [0, 1, 2, 3]) await readKeyModels(sql, async () => new Response("no", { status: 429 }), day(d), {});
    expect(await late(2.9)).toBeNull();
    expect(await late(3.2)).toBe(`${KEYS_LATE.en} ${KEY_MODELS_WHY.busy.en}`);
    for (const k of [undefined, null, {}, "x", { ok: false, code: "source_down" }, { ok: false, code: "unread", age_days: 9 }]) expect([t.why!(200, page(k)), t.pass(200, "application/json", page(k))]).toEqual([null, false]);
    expect([t.why!(200, page({ ok: true, age_days: 9 })), t.pass(200, "application/json", page({ ok: true, age_days: 9 }))]).toEqual([null, true]);
  });
});

describe("a key of a model reported unsafe, in a company of Purser Cloud", () => {
  it("signs nothing new; what it signed before stands; the owner reads which key and the way back; another company's key works on", async () => {
    const { c, ledgers, list, company } = await world();
    try {
      const mails: { to: string; subject: string; text: string }[] = [];
      c.env.alerts = { email: { send: async (m: { to: string; subject: string; text: string }) => { mails.push(m); return { ok: true }; } } } as never;
      const a = await company("alpha"), b = await company("beta");
      await c.env.sql.run("UPDATE users SET email = 'owner@alpha.example' WHERE tenant_id = ?", [a.id]);
      const bad = new FakeAuthenticator("platform", { aaguid: MODEL }), good = new FakeAuthenticator("platform", { aaguid: OTHER });
      expect((await enrol(c, a, bad)).status).toBe(200);
      expect((await enrol(c, b, good)).status).toBe(200);
      await list([]);
      const before = await payWith(c, a, bad);
      expect(before.status, before.message).toBe("approved");
      expect(await told(c, a.session)).toEqual([]);

      await list([MODEL]);
      const after = await payWith(c, a, bad);
      expect(after.status).toBe("refused");
      expect(after.message).toMatch(/reports this kind of key as unsafe.*Settings says how.*Key model 6a: REVOKED/);
      // The console's Dutch has the same sentence.
      const nl = NL_PATTERNS.map(([re, to]) => (new RegExp(re).test(after.message) ? after.message.replace(new RegExp(re), to) : null)).find(Boolean);
      expect(nl).toMatch(/^De FIDO Alliance meldt dat deze soort sleutel onveilig is.*\(Key model 6a: REVOKED, lijst 2\)$/);
      expect(approvalSignatureRefusal(ledgers.get(a.id)!, before.id)).toBeNull();
      expect((await payWith(c, b, good)).status).toBe("approved");

      const st = await engine(c, a.session);
      expect(st.my_passkeys).toEqual([expect.objectContaining({ credential_id: bad.credentialId, model_stopped: { model: "Key model 6a", status: "REVOKED" } })]);
      expect(st.continuity.approvers[0]!.ready_keys).toBe(0);
      expect(st.continuity.warnings.map((w) => w.code)).toEqual(["no_approver", "stopped_alone"]);
      expect(st.continuity.warnings[1]).toMatchObject({ key: "Owner", model: "Key model 6a", message: expect.stringMatching(/What it signed before stands.*First invite a second owner/) as string });

      // Told once: the event every owner reads, and the e-mail.
      const seen = await told(c, a.session);
      expect(seen).toEqual([expect.objectContaining({ detail: expect.objectContaining({ person: a.owner, key: "Owner", credential: bad.credentialId.slice(0, 12), model: "Key model 6a", status: "REVOKED", approval_keys_that_still_work: "0" }) as unknown })]);
      const mail = mails.filter((m) => m.subject === "[Purser] An approval key stopped: the FIDO Alliance reports its kind as unsafe");
      expect(mail).toHaveLength(1);
      expect(mail[0]!.text).toMatch(/What this key signed before stands.*Settings, If a passkey or a person is lost.*also when this was the only key/s);
      await list([MODEL]);
      await engine(c, a.session);
      expect(await told(c, a.session)).toHaveLength(1);
      expect(await told(c, b.session)).toEqual([]);

      // Withdrawn from the list: it approves again.
      await list([]);
      expect((await payWith(c, a, bad)).status).toBe("approved");
    } finally { c.close(); }
  }, 30_000);

  it("confirms no new key, and no key of its kind is added; the one owner's way back works: a second owner confirms the new key, which waits 72 hours", async () => {
    const { c, list, company } = await world();
    try {
      const a = await company("alone"), bad = new FakeAuthenticator("platform", { aaguid: MODEL }), fresh = new FakeAuthenticator("platform", { aaguid: OTHER }), tried = new FakeAuthenticator("platform", { aaguid: OTHER });
      expect((await enrol(c, a, bad)).status).toBe(200);
      await list([MODEL]);
      expect(await enrol(c, a, tried, { add: true, by: bad })).toMatchObject({ status: 403, json: { code: "endorsement_refused", error: expect.stringMatching(/unsafe.*not enrolled/) as string } });
      expect((await engine(c, a.session)).my_passkeys).toHaveLength(1);
      const second = await addPerson(c, "alone", a.session, "owner", "Bea Owner");
      expect((await engine(c, a.session)).continuity.warnings.map((w) => w.code)).toContain("stopped_asks");
      expect((await enrol(c, a, new FakeAuthenticator("platform", { aaguid: MODEL }), { add: true, cosign: second.passkey })).status).toBe(409);
      expect(await enrol(c, a, fresh, { add: true, cosign: second.passkey })).toMatchObject({ status: 200, json: { how: "cosigned" } });
      expect((await engine(c, a.session)).continuity.warnings.map((w) => w.code).sort()).toEqual(["no_approver", "no_key", "stopped_waits"]);
      expect((await payWith(c, a, fresh)).status).toBe("refused");
      on(c, 73 * 3_600_000);
      a.session = await signIn(c, "alone", a.ownerPasskey);
      expect((await payWith(c, a, fresh)).status).toBe("approved");
    } finally { c.close(); }
  }, 30_000);

  it("is not the key a person keeps: the last one that works cannot be removed, the stopped one can", async () => {
    const { c, list, company } = await world();
    try {
      c.env.approvalKeyCoolingHours = 0;
      const a = await company("two"), bad = new FakeAuthenticator("platform", { aaguid: MODEL }), good = new FakeAuthenticator("cross-platform", { aaguid: OTHER });
      expect((await enrol(c, a, bad)).status).toBe(200);
      expect((await enrol(c, a, good, { add: true, by: bad })).status).toBe(200);
      await list([MODEL]);
      const st = await engine(c, a.session);
      expect(st.my_passkey!.credential_id).toBe(good.credentialId);
      expect(st.continuity.warnings.map((w) => w.code)).toEqual(["one_approver", "stopped_other", "one_key"]);
      const drop = async (k: FakeAuthenticator) => c.req("POST", `/v1/engine/passkeys/${encodeURIComponent(k.credentialId)}/revoke`, { key: a.session, headers: await stepUpHeaders(c, a.session, a.ownerPasskey) });
      expect(await drop(good)).toMatchObject({ status: 409, json: { error: expect.stringMatching(/last approval key/) as string } });
      expect((await drop(bad)).status).toBe(200);
      expect((await payWith(c, a, good)).status).toBe("approved");
      expect((await engine(c, a.session)).continuity.warnings.map((w) => w.code)).toEqual(["one_approver", "one_key"]);
      // Two of a stopped kind: one may go, so there is room for a new one; the last stays, or a new key would need nobody's word.
      const spare = new FakeAuthenticator("cross-platform", { aaguid: OTHER });
      expect((await enrol(c, a, spare, { add: true, by: good })).status).toBe(200);
      await list([MODEL, OTHER]);
      expect((await drop(spare)).status).toBe(200);
      expect((await drop(good)).status).toBe(409);
    } finally { c.close(); }
  }, 30_000);

  it("a cloud whose list cannot be read stops no key, and a notice that could not be written is written at the next look", async () => {
    const { c, list, company } = await world();
    try {
      const a = await company("quiet"), bad = new FakeAuthenticator("platform", { aaguid: MODEL });
      expect((await enrol(c, a, bad)).status).toBe(200);
      await list([]);
      await c.env.sql.run("UPDATE key_models SET models = 'not a list', list_no = 9");
      on(c);
      expect((await payWith(c, a, bad)).status).toBe("approved");
      await c.env.sql.run("UPDATE key_models SET models = ?", [JSON.stringify([{ aaguid: MODEL, status: "REVOKED", description: null }])]);
      const { batch } = c.env.sql;
      let shut = true;
      c.env.sql.batch = async (s) => { if (shut && JSON.stringify(s).includes("approval_key.model_stopped")) throw new Error("D1 is busy"); return batch.call(c.env.sql, s); };
      on(c);
      expect((await payWith(c, a, bad)).status).toBe("refused");
      expect(await told(c, a.session)).toEqual([]);
      shut = false;
      on(c);
      await engine(c, a.session);
      expect(await told(c, a.session)).toHaveLength(1);
      expect((await c.req("GET", "/v1/health", {})).json.key_models).toMatchObject({ ok: true, list_no: 9 });
    } finally { c.close(); }
  }, 30_000);
});

describe("the way back when more than one key stopped, or the only other owner brought the person in", () => {
  const as = (t: TestTenant, p: TestPerson): TestTenant => ({ ...t, session: p.session, owner: p.id, ownerPasskey: p.passkey });
  /** An owner stops this person's access and gives it back: their keys are gone. */
  const again = async (c: TestCloud, slug: string, t: TestTenant, p: TestPerson) => {
    for (const step of ["deactivate", "reactivate"]) expect((await c.req("POST", `/v1/users/${p.id}/${step}`, { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey) })).status).toBe(200);
    p.session = await signIn(c, slug, p.passkey);
  };

  it("two CFOs with the same kind of key: the card and the refusal both say every one of them goes through it, and then it works", async () => {
    const { c, list, company } = await world();
    try {
      c.env.approvalKeyCoolingHours = 0;
      const t = await company("pair"), carla = await addPerson(c, "pair", t.session, "cfo", "Carla"), dirk = await addPerson(c, "pair", t.session, "cfo", "Dirk");
      const kc = new FakeAuthenticator("platform", { aaguid: MODEL }), kd = new FakeAuthenticator("platform", { aaguid: MODEL });
      expect((await enrol(c, as(t, carla), kc)).status).toBe(200);
      expect((await enrol(c, as(t, dirk), kd, { by: kc })).status).toBe(200);
      await list([MODEL]);
      const said = (await engine(c, t.session)).continuity.warnings.filter((w) => w.key);
      expect(said.map((w) => w.code)).toEqual(["stopped_cfo_each", "stopped_cfo_each"]);
      expect(said[0]!.message).toMatch(/every CFO whose key stopped/);
      await again(c, "pair", t, carla);
      const fresh = new FakeAuthenticator("platform", { aaguid: OTHER });
      const no = await enrol(c, as(t, carla), fresh, { cosign: t.ownerPasskey });
      expect(no).toMatchObject({ status: 403, json: { error: expect.stringMatching(/unsafe.*every CFO/) as string } });
      expect(no.json.error).not.toMatch(/whose approval key works/);
      await again(c, "pair", t, dirk);
      expect(await enrol(c, as(t, carla), new FakeAuthenticator("platform", { aaguid: OTHER }), { cosign: t.ownerPasskey })).toMatchObject({ status: 200 });
    } finally { c.close(); }
  }, 30_000);

  it("the only other owner invited them: the card says the way that works, and the refusal does not call the stopped key one that works", async () => {
    const { c, list, company } = await world();
    try {
      c.env.approvalKeyCoolingHours = 0;
      const t = await company("duo"), bea = await addPerson(c, "duo", t.session, "owner", "Bea"), good = new FakeAuthenticator("platform", { aaguid: OTHER }), bad = new FakeAuthenticator("platform", { aaguid: MODEL });
      expect((await enrol(c, as(t, bea), bad)).status).toBe(200);
      await list([MODEL]);
      bea.session = await signIn(c, "duo", bea.passkey);
      expect((await engine(c, t.session)).continuity.warnings.find((w) => w.key)).toMatchObject({ code: "stopped_cfo_alone", message: expect.stringMatching(/deactivates Bea and then reactivates them/) as string });
      const no = await enrol(c, as(t, bea), good, { add: true, cosign: t.ownerPasskey });
      expect(no).toMatchObject({ status: 403, json: { error: expect.stringMatching(/unsafe.*deactivates and then reactivates/) as string } });
      expect(no.json.error).not.toMatch(/approval key that works/);
      await again(c, "duo", t, bea);
      expect(await enrol(c, as(t, bea), new FakeAuthenticator("platform", { aaguid: OTHER }), { cosign: t.ownerPasskey })).toMatchObject({ status: 200 });
    } finally { c.close(); }
  }, 30_000);

  it("two keys stopped at once, and the second notice cannot be written: the first is not told twice", async () => {
    const { c, list, company } = await world();
    try {
      c.env.approvalKeyCoolingHours = 0;
      const a = await company("both"), one = new FakeAuthenticator("platform", { aaguid: MODEL }), two = new FakeAuthenticator("cross-platform", { aaguid: MODEL });
      expect((await enrol(c, a, one)).status).toBe(200);
      expect((await enrol(c, a, two, { add: true, by: one })).status).toBe(200);
      const { batch } = c.env.sql;
      let n = 0;
      c.env.sql.batch = async (s) => { if (JSON.stringify(s).includes("approval_key.model_stopped") && ++n === 2) throw new Error("D1 is busy"); return batch.call(c.env.sql, s); };
      await list([MODEL]);
      await engine(c, a.session);
      on(c);
      await engine(c, a.session);
      expect((await told(c, a.session)).map((e) => e.detail.credential).sort()).toEqual([one, two].map((k) => k.credentialId.slice(0, 12)).sort());
    } finally { c.close(); }
  }, 30_000);
});

describe("a clock that was wrong, and a list that names no model", () => {
  it("an engine whose clock is set back asks again; a reading dated in the future does not stop the daily job, and is not called fine", async () => {
    const sql = sqliteSql(":memory:"), db = openDb(":memory:"), o = { roots: [signer.root.pem] };
    let now = day(400);
    const e = cloudKeyModels({ db, sql, tenantId: "t_x", now: () => now });
    await e.ensure();
    expect(await read(sql, { no: 5, revoked: [MODEL] }, T0)).toHaveProperty("read");
    now = new Date(T0.getTime() + 1000);
    await e.ensure();
    expect(stoppedModelRefusal(db, MODEL)).not.toBeNull();
    await sql.run("UPDATE key_models SET tried_at = ?", [day(400).toISOString()]);
    expect(await keyModelsHealth(sql, day(3))).toMatchObject({ ok: false, code: "not_tried" });
    expect(await readKeyModels(sql, fidoService(signer, { no: 6, models: [MODEL], now: day(3) }).fetchFn, day(3), o)).toMatchObject({ read: { no: 6 } });
  });
  it("a report about the all-zero id, which many passkeys send and names no model, stops nobody", () => {
    const zero = "00000000-0000-0000-0000-000000000000", db = openDb(":memory:");
    const jws = mdsBlob(signer, { no: 5, nextUpdate: "2027-01-20", entries: [mdsEntryFor(zero, [], [{ status: "REVOKED" }]), mdsEntryFor(MODEL, [], [{ status: "REVOKED" }])] });
    expect(badModelsInBlob(Buffer.from(jws), { roots: [signer.root.pem], now: T0, crls: [mdsCrl(signer.root)] }).models.map((m) => m.aaguid)).toEqual([MODEL]);
    applyModelList(db, { no: 5, nextUpdate: "2027-01-20", models: [{ aaguid: zero, status: "REVOKED", description: null }] }, T0);
    expect(stoppedModelRefusal(db, zero)).toBeNull();
  });
});

describe("the way back, by who may confirm a new key (continuityOf)", () => {
  const people = [{ id: "o", display_name: "Olga", role: "owner" }, { id: "c", display_name: "Carla", role: "cfo" }, { id: "d", display_name: "Dirk", role: "cfo" }];
  const key = (person: string, n: number, off = false, cooling: string | null = null) => ({ credential_id: `${person}-${n}`, label: `${person}${n}`, person, cooling_until: cooling, ...(off ? { model_stopped: { model: "Bad Key 5", status: "REVOKED" } } : {}) });
  const codes = (keys: ReturnType<typeof key>[], who = people, more = {}) => continuityOf(who, keys, { hasCfo: who.some((p) => p.role === "cfo"), ...more }).warnings;
  it("another key of one's own; another CFO; an owner who deactivates and reactivates the only CFO; a new key that waits; the second key of large payments", () => {
    expect(codes([key("c", 1, true), key("c", 2)]).map((w) => w.code)).toEqual(expect.arrayContaining(["stopped_other"]));
    expect(codes([key("c", 1, true), key("d", 1)]).map((w) => w.code)).toEqual(expect.arrayContaining(["stopped_cfo_asks"]));
    const alone = codes([key("c", 1, true)], people.slice(0, 2)).find((w) => w.code === "stopped_cfo_alone")!;
    expect(alone.message).toMatch(/"c1".*Bad Key 5.*An owner deactivates Carla and then reactivates them \(Settings, People\)/);
    expect(codes([key("c", 1, true), key("c", 2, false, "2026-12-29T10:00:00.000Z")], people.slice(0, 2)).find((w) => w.code === "stopped_waits")).toMatchObject({ until: "2026-12-29T10:00:00.000Z", message: expect.stringContaining("approves from 2026-12-29 10:00 UTC") as string });
    expect(codes([key("c", 1), key("c", 2)], people.slice(0, 2), { second: [{ credential_id: "s", label: "Carla", person: "c", model_stopped: { model: "Bad Key 5", status: "REVOKED" } }] }).map((w) => w.code)).toEqual(["one_approver", "stopped_second"]);
  });
});
