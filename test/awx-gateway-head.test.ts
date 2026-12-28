// The bank gateway remembers how far each company's signed record had come (checklist P14-007, P14-006, P10-014;
// worker/src/awxHead.ts, cloud/src/engine/proofForGateway.ts, cloud/src/gatewayRecord.ts). A ledger put back together with
// its own checkpoints looks whole from inside; the gateway, which kept the newest one it saw, refuses the next payment and
// an alarm goes out. After a real restore one named step by a platform admin lets payments go on, and it is never needed
// for an ordinary day: a next checkpoint, a yearly key change and a lost answer all pass.
import Database from "better-sqlite3";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { newAdminKey } from "../cloud/src/adminKeys.js";
import { ADMIN_STEP_UP_HEADER } from "../cloud/src/adminPasskeys.js";
import { companyCheckpoints, companyCheckpointKey, ROTATE_AFTER_DAYS } from "../cloud/src/engine/checkpoints.js";
import { gatewayWithRecord, recordToShow } from "../cloud/src/engine/proofForGateway.js";
import type { GatewayAnswer, GatewayPort } from "../src/airwallex/gateway.js";
import { RECORD_REFUSED } from "../src/airwallex/gatewayProof.js";
import { checkpointId, INTENT_SCHEMA, parseCheckpoint, signCheckpoint, type Checkpoint } from "../src/audit/checkpoint.js";
import { resetCheckpointMemory, writeCheckpoint } from "../src/audit/checkpointer.js";
import { audit } from "../src/audit/log.js";
import { loadPq } from "../src/audit/pq.js";
import { openDb, type DB } from "../src/db/open.js";
import { softPasskey } from "../src/metal/softPasskey.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { AwxGatewayDesk } from "../worker/src/awxGateway.js";
import { ProofLedger, withOld, type ProofMemory } from "../worker/src/awxProof.js";
import { signInAssertion, testCloud, type TestCloud } from "./support/cloud.js";
import { bill, COMPANY, signedProof, sqlOf, transfer } from "./support/gatewayProof.js";
import { TEST_RP } from "./support/signedApproval.js";

const ANCHORS = ["engine_checkpoint_anchors", "engine_checkpoint_anchor_sigs"];
const SECRET = "test-only-cloud-checkpoint-secret-0123456789ABCDEFabcdef";
beforeAll(async () => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(new Date("2026-12-25T10:00:00Z")); await loadPq(); });
afterAll(() => { vi.useRealTimers(); });
let clouds: TestCloud[] = [];
afterEach(() => { resetCheckpointMemory(); for (const c of clouds) c.close(); clouds = []; });

interface Copy { ledger: Buffer; anchors: Record<string, unknown>[][] }
interface World {
  memory: ProofMemory; sent: string[]; alarms: string[]; desk: AwxGatewayDesk; port: GatewayPort; ledger: DB; n: number;
  start(): Promise<void>; work(times?: number): void; pay(port?: GatewayPort): Promise<GatewayAnswer>; copy(): Promise<Copy>; restore(b: Copy): Promise<void>;
}
/** A company whose ledger keeps signed checkpoints, and a gateway with a memory of its own. */
async function company(memory: ProofMemory = withOld(new ProofLedger(sqlOf()), undefined)): Promise<World> {
  const c = testCloud(); clouds.push(c);
  const sent: string[] = [], alarms: string[] = [], cfo = new FakeAuthenticator();
  const desk = new AwxGatewayDesk({ AWX_ACT_CLIENT_ID: "id", AWX_ACT_API_KEY: "key", AWX_GATEWAY_WRITE: "on" }, { hosts: [TEST_RP], memory, now: () => Date.now(),
    fetchImpl: (async (u: string, i: RequestInit) => { if (!u.endsWith("/login")) sent.push(String(i.body)); return u.endsWith("/login") ? Response.json({ token: "t" }) : Response.json({ id: "tr" }); }) as unknown as typeof fetch });
  const w: World = {
    memory, sent, alarms, desk, port: desk as GatewayPort, ledger: openDb(":memory:"), n: 0,
    start: async () => { resetCheckpointMemory(); await companyCheckpoints({ db: w.ledger, sql: c.env.sql, tenantId: COMPANY, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: SECRET }, otherLedger: null }); },
    work: (times = 1) => { for (let i = 0; i < times; i++) { audit(w.ledger, "system", "note.kept", null, { at: Date.now(), i }); expect(writeCheckpoint(w.ledger).ok).toBe(true); } },
    pay: async (port = w.port) => { const t = bill(++w.n, { amount: "10.00" }); return gatewayWithRecord(port, w.ledger, COMPANY, async (why) => void alarms.push(why))!.call({ ...transfer(t), proof: signedProof(t, cfo) }); },
    /** Everything Purser itself keeps: the ledger with its checkpoints, and the anchor of them in the cloud's database. */
    copy: async () => ({ ledger: w.ledger.serialize(), anchors: await Promise.all(ANCHORS.map((t) => c.env.sql.all<Record<string, unknown>>(`SELECT * FROM ${t}`))) }),
    restore: async (b) => {
      w.ledger = new Database(b.ledger) as unknown as DB;
      for (const [i, t] of ANCHORS.entries()) {
        await c.env.sql.run(`DELETE FROM ${t}`);
        for (const r of b.anchors[i]!) await c.env.sql.run(`INSERT INTO ${t} (${Object.keys(r).join(", ")}) VALUES (${Object.keys(r).map(() => "?").join(", ")})`, Object.values(r) as never);
      }
      await w.start();
    },
  };
  await w.start();
  return w;
}
const newest = (l: DB) => JSON.parse(recordToShow(l, null)!.newest) as Checkpoint;

describe("a ledger that went back in time", () => {
  it("passes with the next checkpoint, a hundred later, and the same one again; the gateway keeps the highest", async () => {
    const w = await company();
    for (const more of [1, 0, 1, 100]) { w.work(more); expect(await w.pay()).toMatchObject({ ok: true }); }
    expect(await w.desk.record(COMPANY)).toBe(newest(w.ledger).n);
    expect(w.alarms).toEqual([]);
    expect(w.sent.join()).not.toContain("purser.checkpoint");
  });
  it("put back together with its checkpoints: the next payment is refused, an alarm goes out, and working on does not help", async () => {
    const w = await company();
    w.work(3);
    const copy = await w.copy();
    w.work(4); expect(await w.pay()).toMatchObject({ ok: true });
    await w.restore(copy);
    expect(await w.pay()).toMatchObject({ ok: false, code: "gateway_unproven", refused: expect.stringMatching(/ends at checkpoint \d+; the gateway has seen \d+/) });
    // The same key goes on signing after the restore, past the number the gateway saw: another chain, and said so.
    w.work(9);
    expect(await w.pay()).toMatchObject({ ok: false, refused: expect.stringMatching(/is not the one the gateway has seen/) });
    expect(w.alarms).toHaveLength(2);
    expect(w.alarms.every((a) => a.startsWith(RECORD_REFUSED))).toBe(true);
    expect(w.sent).toHaveLength(1);
  });
  it("a call that shows no record is refused once the gateway saw one; a company that keeps none is as before", async () => {
    const w = await company(), t = bill(77, { amount: "10.00" });
    expect(await w.desk.call({ ...transfer(t), proof: signedProof(t, new FakeAuthenticator(), "t_other") })).toMatchObject({ ok: true });
    await w.pay();
    const next = bill(78, { amount: "10.00" });
    expect(await w.desk.call({ ...transfer(next), proof: signedProof(next) })).toMatchObject({ ok: false, refused: expect.stringMatching(/does not show it/) });
  });
});

describe("who may sign the record", () => {
  const shown = async (w: Awaited<ReturnType<typeof company>>, change: (cp: Checkpoint) => Checkpoint | string) => {
    const t = bill(++w.n, { amount: "10.00" }), r = recordToShow(w.ledger, await w.memory.record(COMPANY, Date.now()))!, to = change(JSON.parse(r.newest) as Checkpoint);
    return w.desk.call({ ...transfer(t), proof: { ...signedProof(t, new FakeAuthenticator(), COMPANY), record: { ...r, newest: typeof to === "string" ? to : JSON.stringify(to) } } });
  };
  it("a forged checkpoint is refused: a changed line, another company's key, the Ed25519 half alone, no line at all", async () => {
    const w = await company();
    w.work(); await w.pay(); w.work();
    const own = companyCheckpointKey(SECRET, COMPANY), other = companyCheckpointKey(SECRET, "t_other");
    const again = (cp: Checkpoint, s: typeof own | typeof other, pq: boolean) => { const { sig: _s, pq_sig: _p, sig_scheme: _c, pq_public_key: _k, ...body } = cp; return signCheckpoint({ ...body, public_key: s.publicKey, key_id: s.keyId, head: "0".repeat(64) }, s.key, pq ? s.pq! : undefined); };
    expect(await shown(w, (cp) => ({ ...cp, head: "0".repeat(64) }))).toMatchObject({ ok: false, refused: expect.stringMatching(/does not verify/) });
    expect(await shown(w, (cp) => ({ ...cp, pq_sig: `${cp.pq_sig!.slice(0, 40)}AAAA${cp.pq_sig!.slice(44)}` }))).toMatchObject({ ok: false, refused: expect.stringMatching(/does not verify/) });
    expect(await shown(w, (cp) => again(cp, other, true))).toMatchObject({ ok: false, refused: expect.stringMatching(/a key its record did not hand over to/) });
    expect(await shown(w, (cp) => again(cp, own, false))).toMatchObject({ ok: false, refused: expect.stringMatching(/a key its record did not hand over to/) });
    expect(await shown(w, () => "{}")).toMatchObject({ ok: false, refused: expect.stringMatching(/does not verify/) });
    expect(w.sent).toHaveLength(1);
  });
  it("the gateway names a checkpoint as the company's own code does, and follows the yearly change of its key", async () => {
    const w = await company();
    w.work(); await w.pay();
    const before = newest(w.ledger);
    expect((w.memory as unknown as object) && await w.memory.record(COMPANY, 0)).toBe(before.n);
    vi.setSystemTime(new Date(Date.now() + ROTATE_AFTER_DAYS * 864e5));
    await w.start(); w.work(2);
    expect(newest(w.ledger).key_id).not.toBe(before.key_id);
    expect(recordToShow(w.ledger, before.n)).toMatchObject({ hand_overs: [expect.stringContaining("rotate_to")], at: { n: before.n, id: checkpointId(before) } });
    expect(await w.pay()).toMatchObject({ ok: true });
    // The year's key is out: what it signs from now on is not the company's record any more.
    const old = companyCheckpointKey(SECRET, COMPANY);
    w.work();
    const forged = await shown(w, (cp) => { const { sig: _s, pq_sig: _p, ...body } = cp; return signCheckpoint({ ...body, public_key: old.publicKey, key_id: old.keyId }, old.key, old.pq!); });
    expect(forged).toMatchObject({ ok: false, refused: expect.stringMatching(/did not hand over/) });
  });
});

describe("no lock-out", () => {
  it("a lost answer, a gateway that does not answer, one from before this rule, and two calls that cross", async () => {
    const w = await company();
    w.work();
    const lost: GatewayPort = { ...port(w.desk), call: async (r) => { await w.desk.call(r); throw new Error("no answer"); } };
    await expect(w.pay(lost)).rejects.toThrow(/no answer/);
    w.work(); expect(await w.pay()).toMatchObject({ ok: true });
    // The question fails: nothing is sent, and it is no refusal of the payment.
    const n = w.sent.length;
    await expect(w.pay({ ...port(w.desk), record: async () => { throw new Error("network"); } })).rejects.toThrow(/network/);
    expect(w.sent).toHaveLength(n);
    // Another call moved it between the question and this one: shown again, and paid.
    let first = true;
    w.work();
    expect(await w.pay({ ...port(w.desk), record: async (c) => { const k = await w.desk.record(c); if (first) { first = false; await w.pay(); w.work(); } return k; } })).toMatchObject({ ok: true });
    expect(w.alarms).toEqual([]);
    // A gateway without this rule takes the call as it always did.
    let got: unknown;
    await gatewayWithRecord({ call: async (r) => { got = r.proof; return { ok: true, status: 200, json: {} }; }, record: async () => { throw new TypeError('The RPC receiver does not implement the method "record".'); } }, w.ledger, COMPANY)!.call({ ...transfer(bill(90)), proof: signedProof(bill(90)) });
    expect(got).not.toHaveProperty("record");
  });
  const port = (d: AwxGatewayDesk): GatewayPort => ({ call: (r) => d.call(r), keys: (a) => d.keys(a), record: (c) => d.record(c), acceptRecord: (a) => d.acceptRecord(a) });

  it("after the documented step payments go on from the restored line, and the gateway holds it from there", async () => {
    const w = await company();
    w.work(2);
    const copy = await w.copy();
    w.work(5); await w.pay();
    const kept = (await w.desk.record(COMPANY))!;
    await w.restore(copy);
    expect(await w.pay()).toMatchObject({ ok: false });
    for (const bad of [{ kept: kept - 1 }, { by: "someone" }, { reason: "x" }, { company: "t_never" }]) expect(await w.desk.acceptRecord({ company: COMPANY, kept, by: "platform:ops", reason: "restored after a lost disk", ...bad })).not.toBeNull();
    expect(await w.pay()).toMatchObject({ ok: false });
    expect(await w.desk.acceptRecord({ company: COMPANY, kept, by: "platform:ops", reason: "restored after a lost disk" })).toBeNull();
    w.work(); expect(await w.pay()).toMatchObject({ ok: true });
    expect(await w.desk.record(COMPANY)).toBe(newest(w.ledger).n);
    // Once: the next step back is refused again.
    await w.restore(copy);
    expect(await w.pay()).toMatchObject({ ok: false, refused: expect.stringContaining(RECORD_REFUSED) });
  });

  it("the step is a named admin's with a fresh passkey check: an owner, a key alone and an unreachable gateway accept nothing; the owners are told", async () => {
    const c = testCloud(); clouds.push(c);
    const t = await c.tenant("northwind"), path = `/v1/admin/tenants/${t.id}/gateway-record`, body = { kept: 7, reason: "restored after a lost disk" };
    const k = await newAdminKey({ id: "ops-record", scopes: ["read", "recovery"], days: 30, now: c.clock.now });
    c.env.adminKeys = [c.env.adminKeys, k.entry].filter(Boolean).join(",");
    const pk = { pk: softPasskey(), credential_id: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url") }, xy = (h: string) => Buffer.from(h.slice(2), "hex").toString("base64url");
    const ask = async (purpose: string) => (await c.req("POST", "/v1/admin/passkey/challenge", { key: k.key, body: { purpose } })).json as { challenge_id: string; challenge: string };
    const reg = await ask("register");
    expect((await c.req("POST", "/v1/admin/passkey", { key: k.key, body: { challenge_id: reg.challenge_id, credential_id: pk.credential_id, x: xy(pk.pk.key.qx), y: xy(pk.pk.key.qy), assertion: signInAssertion(pk, reg.challenge) } })).status).toBe(201);
    const stepUp = async () => { const s = await ask("step-up"); return { [ADMIN_STEP_UP_HEADER]: String((await c.req("POST", "/v1/admin/step-up", { key: k.key, body: { challenge_id: s.challenge_id, credential_id: pk.credential_id, assertion: signInAssertion(pk, s.challenge) } })).json.step_up) }; };
    const asked: unknown[] = [];
    expect((await c.req("POST", path, { key: k.key, body, headers: await stepUp() })).status).toBe(503);
    c.env.awxGateway = { call: async () => ({ ok: false, status: 503, code: null, trace_id: null }), record: async () => 7, acceptRecord: async (a) => { asked.push(a); return a.kept === 7 ? null : "the gateway has seen checkpoint 7"; } };
    for (const who of [{ key: t.session }, { key: k.key }]) expect([401, 403]).toContain((await c.req("POST", path, { ...who, body })).status);
    expect((await c.req("GET", path, { key: k.key, headers: await stepUp() })).json).toEqual({ kept: 7 });
    // A gateway that cannot say what it keeps: no act that waits its day, and none that is done at once either.
    const good = c.env.awxGateway!;
    c.env.awxGateway = { ...good, record: async () => { throw new Error("the object was reset"); } };
    expect((await c.req("POST", path, { key: k.key, body, headers: await stepUp() })).status).toBe(503);
    expect(asked).toEqual([]);
    c.env.awxGateway = good;
    // A company that is not there is not found; the gateway is not asked about it.
    expect((await c.req("GET", path.replace(t.id, "t_nobody"), { key: k.key, headers: await stepUp() })).status).toBe(404);
    expect(asked).toEqual([]);
    const up = await stepUp();
    expect((await c.req("POST", path, { key: k.key, body: { ...body, kept: 6 }, headers: up })).status).toBe(409);
    expect(await c.env.sql.all("SELECT 1 FROM security_events WHERE kind = 'payments.record_accepted'")).toEqual([]);
    expect(await c.req("POST", path, { key: k.key, body, headers: up })).toMatchObject({ status: 200, json: { accepted: true, kept: 7 } });
    expect(asked.at(-1)).toEqual({ company: t.id, kept: 7, by: "platform:ops-record", reason: body.reason });
    expect(await c.env.sql.all("SELECT actor FROM security_events WHERE tenant_id = ? AND kind = 'payments.record_accepted'", [t.id])).toEqual([{ actor: "platform:ops-record" }]);
  });

  it("the alarm: in the platform's log and to the owners, once a day for the same finding", async () => {
    const { recordAlarm } = await import("../cloud/src/gatewayRecord.js");
    const c = testCloud(); clouds.push(c);
    const t = await c.tenant("northwind"), alarm = recordAlarm(c.env, t.id, () => c.clock.now);
    for (const n of [5, 6, 7]) await alarm(`${RECORD_REFUSED}: the company's signed record ends at checkpoint ${n}; the gateway has seen 9`);
    expect(await c.env.sql.all("SELECT kind FROM security_log WHERE tenant_id = ? AND kind = 'integrity.alarm'", [t.id])).toHaveLength(1);
    expect(await c.env.sql.all("SELECT kind FROM security_events WHERE tenant_id = ? AND kind = 'payments.record_refused'", [t.id])).toHaveLength(1);
  });
});

it("reads the ledger's record from its end: intents are passed over, and a chain that lacks the kept number says so", async () => {
  const w = await company();
  w.work(20);
  const all = (w.ledger.prepare("SELECT line FROM engine_audit_checkpoints").all() as { line: string }[]).map((r) => parseCheckpoint(r.line)).filter((x): x is Checkpoint => typeof x === "object" && (x.v as string) !== INTENT_SCHEMA);
  expect(recordToShow(w.ledger, all[2]!.n)).toEqual({ newest: JSON.stringify(all.at(-1)), hand_overs: [], at: { n: all[2]!.n, id: checkpointId(all[2]!) } });
  expect(recordToShow(w.ledger, 9_999)).toMatchObject({ at: null });
  expect(recordToShow(openDb(":memory:"), null)).toBeNull();
});
