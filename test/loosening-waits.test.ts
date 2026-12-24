// What one person loosens waits a day, or for a second person (cloud/src/looseningWait.ts): the five settings of
// Settings, Security. The refusals first: not before its time, not confirmed by who asked (with whichever passkey), by a
// key, by a clerk, for another company or over another change; and the honest use: one owner alone, a second person, a
// day later. The payment rules are in test/loosening-waits-rules.test.ts.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startDue } from "../cloud/src/looseningWait.js";
import { secondPersonChallengeOf } from "../src/lib/challengeDomain.js";
import { addPerson, cloudAssertion, signIn, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

let c: TestCloud;
let A: TestTenant;
type Pk = TestPerson["passkey"];
interface Item { id: string; kind: string; what: string; statement: string; starts_at: string; mine: boolean; can_confirm: boolean; asked_by_name: string; changes: { from: unknown; to: unknown }[] }
beforeEach(async () => { c = testCloud(); A = await c.tenant("northwind"); });
afterEach(() => c.close());

const HOUR = 3_600_000;
const later = (hours: number) => { c.clock.now = new Date(c.clock.now.getTime() + hours * HOUR); };
const list = async (key: string) => (await c.req("GET", "/v1/waiting", { key })).json as unknown as { items: Item[]; others: { name: string }[] };
const ask = async (session: string, p: Pk, method: string, path: string, body?: unknown) => c.req(method, path, { key: session, headers: await stepUpHeaders(c, session, p), ...(body === undefined ? {} : { body }) });
const confirm = async (session: string, p: Pk, item: Pick<Item, "id" | "statement">) => c.req("POST", `/v1/waiting/${item.id}/confirm`, { key: session, body: { credential_id: p.credential_id, assertion: cloudAssertion(p, await secondPersonChallengeOf(item.statement)) } });
const stepUp = async (key = A.session) => (await c.req("GET", "/v1/security/settings", { key })).json.step_up;
const kinds = async (key: string) => ((await c.req("GET", "/v1/security/events?limit=100", { key })).json.items as { kind: string }[]).map((e) => e.kind);

describe("with a colleague who could look at it", () => {
  let bea: TestPerson;
  beforeEach(async () => { bea = await addPerson(c, "northwind", A.session, "owner", "Bea Owner"); });

  it("each of the five waits: 202, the old value holds, every owner is told, and it is on the list", async () => {
    const set = async (path: string, body: unknown) => { const r = await ask(A.session, A.ownerPasskey, "POST", path, body); expect(r.status, `${path} ${JSON.stringify(r.json)}`).toBe(200); };
    // Tightening first: at once, none of it waits.
    await set("/v1/security/ip-allowlist", { cidrs: ["203.0.113.0/24", "198.51.100.7"] });
    await set("/v1/security/passkey-aaguids", { aaguids: ["ee882879-721c-4913-9775-3dfcce97072a"] });
    await set("/v1/security/sync-pq", { required: true });
    await set("/v1/evidence-sink", { endpoint: "https://s3.example.com", bucket: "evidence", region: "eu-west-1", prefix: "p", access_key_id: "AKIATEST00000000", secret_access_key: "not-a-secret-test-value-0000000000" });
    expect((await list(A.session)).items).toEqual([]);
    const loose: [string, string, unknown?][] = [["POST", "/v1/security/settings", { step_up: false }], ["POST", "/v1/security/ip-allowlist", { cidrs: [] }], ["POST", "/v1/security/passkey-aaguids", { aaguids: [] }], ["POST", "/v1/security/sync-pq", { required: false }], ["DELETE", "/v1/evidence-sink"]];
    for (const [m, path, body] of loose) {
      const r = await ask(A.session, A.ownerPasskey, m, path, body);
      expect(r.status, `${path} ${JSON.stringify(r.json)}`).toBe(202);
      expect((r.json.waiting as { starts_at: string }).starts_at).toBe(new Date(c.clock.now.getTime() + 24 * HOUR).toISOString());
    }
    expect(await stepUp()).toBe(true);
    const get = async (p: string) => (await c.req("GET", p, { key: A.session })).json;
    expect([(await get("/v1/security/ip-allowlist")).cidrs, (await get("/v1/security/passkey-aaguids")).enforced, (await get("/v1/security/sync-pq")).required, (await get("/v1/evidence-sink")).sink]).toEqual([["203.0.113.0/24", "198.51.100.7/32"], true, true, expect.objectContaining({ bucket: "evidence" })]);
    const l = await list(bea.session);
    expect(l.items.map((i) => i.what).sort()).toEqual(["evidence_sink", "ip_allowlist", "passkey_aaguids", "step_up", "sync_pq"]);
    expect((await kinds(A.session)).filter((k) => k === "security.loosening_waits")).toHaveLength(5);
    // Confirmed one by one by the colleague, each starts; none of the five is left.
    for (const i of l.items) expect((await confirm(bea.session, bea.passkey, i)).status, i.what).toBe(200);
    expect([await stepUp(), (await get("/v1/security/ip-allowlist")).cidrs, (await get("/v1/security/passkey-aaguids")).enforced, (await get("/v1/security/sync-pq")).required, (await get("/v1/evidence-sink")).sink]).toEqual([false, [], false, false, null]);
    expect((await list(A.session)).items).toEqual([]);
  });

  it("starts by itself when its day is over, not a minute earlier, once", async () => {
    await ask(A.session, A.ownerPasskey, "POST", "/v1/security/settings", { step_up: false });
    later(23.9);
    expect(await startDue(c.env, c.clock.now)).toEqual({ started: 0, dropped: 0 });
    let s = await signIn(c, "northwind", A.ownerPasskey);
    expect(await stepUp(s)).toBe(true);
    later(0.2);
    expect(await startDue(c.env, c.clock.now)).toEqual({ started: 1, dropped: 0 });
    s = await signIn(c, "northwind", A.ownerPasskey);
    expect(await stepUp(s)).toBe(false);
    expect(await startDue(c.env, c.clock.now)).toEqual({ started: 0, dropped: 0 });
    expect(await kinds(s)).toContain("security.step_up_off");
  });

  it("not confirmed by who asked, with their other passkey neither, by a key, a clerk, over another change, or for another company", async () => {
    await ask(A.session, A.ownerPasskey, "POST", "/v1/security/settings", { step_up: false });
    await ask(A.session, A.ownerPasskey, "POST", "/v1/security/sync-pq", { required: false });
    const items = (await list(A.session)).items, one = items.find((i) => i.what === "step_up")!, other = items.find((i) => i.what === "sync_pq")!;
    expect([one.mine, one.can_confirm]).toEqual([true, false]);
    const own = await confirm(A.session, A.ownerPasskey, one);
    expect([own.status, own.json.code]).toEqual([409, "own_change"]);
    // A signature that is Bea's, sent in A's session.
    expect((await confirm(A.session, bea.passkey, one)).status).toBe(409);
    expect((await c.req("GET", "/v1/waiting", { key: A.key })).status).toBe(403);
    expect((await confirm(A.key, bea.passkey, one)).status).toBe(403);
    const clerk = await addPerson(c, "northwind", bea.session, "clerk", "Cas Clerk"), viewer = await addPerson(c, "northwind", bea.session, "viewer", "Vic Viewer");
    for (const p of [clerk, viewer]) {
      expect((await c.req("GET", "/v1/waiting", { key: p.session })).status).toBe(403);
      expect((await confirm(p.session, p.passkey, one)).status).toBe(403);
      expect((await c.req("POST", `/v1/waiting/${one.id}/stop`, { key: p.session })).status).toBe(403);
    }
    // Bea's passkey over the other change does not confirm this one; nor does somebody else's passkey, or a sign-in.
    const swapped = await c.req("POST", `/v1/waiting/${one.id}/confirm`, { key: bea.session, body: { credential_id: bea.passkey.credential_id, assertion: cloudAssertion(bea.passkey, await secondPersonChallengeOf(other.statement)) } });
    expect([swapped.status, swapped.json.code]).toEqual([401, "signature"]);
    expect((await confirm(bea.session, A.ownerPasskey, one)).json.code).toBe("not_your_passkey");
    const B = await c.tenant("othercorp"), beth = await addPerson(c, "othercorp", B.session, "owner", "Beth Other");
    expect((await confirm(beth.session, beth.passkey, one)).status).toBe(404);
    expect((await c.req("POST", `/v1/waiting/${one.id}/stop`, { key: beth.session })).status).toBe(404);
    expect((await list(beth.session)).items).toEqual([]);
    expect(await stepUp()).toBe(true);
    // The routes of an API key's proposals do not know these rows.
    expect((await c.req("GET", "/v1/changes", { key: A.session })).json.items).toEqual([]);
    expect((await c.req("POST", `/v1/changes/${one.id}/challenge`, { key: bea.session })).status).toBe(404);
    expect((await c.req("POST", `/v1/changes/${one.id}/reject`, { key: bea.session })).status).toBe(404);
  });

  it("two accounts under one name are one person", async () => {
    const twin = await addPerson(c, "northwind", bea.session, "owner", "Bea Owner (Finance)");
    await ask(bea.session, bea.passkey, "POST", "/v1/security/settings", { step_up: false });
    const [i] = (await list(twin.session)).items;
    expect((await confirm(twin.session, twin.passkey, i!)).json.code).toBe("own_change");
    expect(await stepUp()).toBe(true);
  });

  it("stopped by the colleague it never starts; who asked may take it back; the CFO sees and stops it too", async () => {
    const cfo = await addPerson(c, "northwind", A.session, "cfo", "Cleo CFO");
    await ask(A.session, A.ownerPasskey, "POST", "/v1/security/settings", { step_up: false });
    const [i] = (await list(cfo.session)).items;
    expect((await c.req("POST", `/v1/waiting/${i!.id}/stop`, { key: cfo.session })).status).toBe(200);
    expect((await confirm(bea.session, bea.passkey, i!)).status).toBe(404);
    later(30);
    expect(await startDue(c.env, c.clock.now)).toEqual({ started: 0, dropped: 0 });
    const s = await signIn(c, "northwind", A.ownerPasskey);
    expect(await stepUp(s)).toBe(true);
    expect(await kinds(s)).toContain("security.loosening_stopped");
  });

  it("removing the colleague first does not help: who could look within the last day still counts", async () => {
    const off = await ask(A.session, A.ownerPasskey, "POST", `/v1/users/${bea.id}/deactivate`);
    expect(off.status, JSON.stringify(off.json)).toBe(200);
    expect((await ask(A.session, A.ownerPasskey, "POST", "/v1/security/settings", { step_up: false })).status).toBe(202);
    later(25);
    const s = await signIn(c, "northwind", A.ownerPasskey);
    expect((await list(s)).others).toEqual([]);
    expect((await ask(s, A.ownerPasskey, "POST", "/v1/security/settings", { step_up: false })).status).toBe(200);
  });

  it("demoted, erased, or their passkey removed: the same", async () => {
    const cfo = await addPerson(c, "northwind", A.session, "cfo", "Cleo CFO"), cor = await addPerson(c, "northwind", A.session, "cfo", "Cor CFO");
    expect((await ask(A.session, A.ownerPasskey, "POST", `/v1/users/${bea.id}/role`, { role: "viewer" })).status).toBe(200);
    expect((await ask(A.session, A.ownerPasskey, "DELETE", `/v1/users/${cfo.id}/passkeys/${cfo.passkey.credential_id}`)).status).toBe(200);
    const gone = await ask(A.session, A.ownerPasskey, "POST", `/v1/users/${cor.id}/erase`);
    expect(gone.status, JSON.stringify(gone.json)).toBeLessThan(300);
    expect((await list(A.session)).others.map((o) => o.name).sort()).toEqual(["Bea Owner", "Cleo CFO", "[erased]"]);
  });

  it("widening a list waits as clearing it does; a shorter list and the switch back on do not, and close what waited", async () => {
    await ask(A.session, A.ownerPasskey, "POST", "/v1/security/ip-allowlist", { cidrs: ["203.0.113.0/24", "198.51.100.7"] });
    expect((await ask(A.session, A.ownerPasskey, "POST", "/v1/security/ip-allowlist", { cidrs: ["0.0.0.0/8"] })).status).toBe(202);
    expect((await ask(A.session, A.ownerPasskey, "POST", "/v1/security/ip-allowlist", { cidrs: ["203.0.113.0/24"] })).status).toBe(200);
    expect((await list(A.session)).items).toEqual([]);
    expect((await ask(A.session, A.ownerPasskey, "POST", "/v1/security/settings", { step_up: false })).status).toBe(202);
    const first = (await list(A.session)).items[0]!;
    later(0.1);
    // Asked again: the same wait from the first time, no second one.
    expect(((await ask(A.session, A.ownerPasskey, "POST", "/v1/security/settings", { step_up: false })).json.waiting as { id: string }).id).toBe(first.id);
    expect((await ask(bea.session, bea.passkey, "POST", "/v1/security/settings", { step_up: true })).status).toBe(200);
    expect((await list(A.session)).items).toEqual([]);
  });

  it("another evidence bucket is refused while one receives; new credentials for the same one are not", async () => {
    const sink = { endpoint: "https://s3.example.com", bucket: "evidence", region: "eu-west-1", prefix: "p", access_key_id: "AKIATEST00000000", secret_access_key: "not-a-secret-test-value-0000000000" };
    expect((await ask(A.session, A.ownerPasskey, "POST", "/v1/evidence-sink", sink)).status).toBe(200);
    const moved = await ask(A.session, A.ownerPasskey, "POST", "/v1/evidence-sink", { ...sink, bucket: "mine" });
    expect([moved.status, moved.json.code]).toEqual([409, "remove_first"]);
    expect((await ask(A.session, A.ownerPasskey, "POST", "/v1/evidence-sink", { ...sink, access_key_id: "AKIATEST11111111" })).status).toBe(200);
  });

  it("a row changed in the database starts nothing, and neither does one whose asker is no owner any more", async () => {
    await ask(A.session, A.ownerPasskey, "POST", "/v1/security/settings", { step_up: false });
    await c.env.sql.run("UPDATE pending_changes SET params_json = ? WHERE tenant_id = ?", [JSON.stringify([c.clock.now.toISOString()]), A.id]);
    expect(await startDue(c.env, c.clock.now)).toEqual({ started: 0, dropped: 1 });
    expect(await stepUp()).toBe(true);
    const third = await addPerson(c, "northwind", A.session, "owner", "Dee Owner");
    await ask(bea.session, bea.passkey, "POST", "/v1/security/settings", { step_up: false });
    expect((await ask(A.session, A.ownerPasskey, "POST", `/v1/users/${bea.id}/role`, { role: "viewer" })).status).toBe(200);
    later(25);
    expect(await startDue(c.env, c.clock.now)).toEqual({ started: 0, dropped: 1 });
    const s = await signIn(c, "northwind", third.passkey);
    expect(await stepUp(s)).toBe(true);
    expect((await kinds(s)).filter((k) => k === "security.loosening_dropped")).toHaveLength(2);
  });
});

describe("one person alone", () => {
  it("changes a setting at once, as before; a colleague who only reads makes no difference", async () => {
    await addPerson(c, "northwind", A.session, "accountant", "Ann Accountant");
    expect((await list(A.session)).others).toEqual([]);
    const r = await ask(A.session, A.ownerPasskey, "POST", "/v1/security/settings", { step_up: false });
    expect([r.status, r.json.step_up, r.json.waiting]).toEqual([200, false, undefined]);
  });
});
