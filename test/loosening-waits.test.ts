// What one person loosens waits a day, or for a second person (cloud/src/looseningWait.ts): the five settings of
// Settings, Security. The refusals first: not before its time, not confirmed by who asked (with whichever passkey), by a
// key, by a clerk, for another company or over another change, nor by an account, a passkey or a role that was not there a
// day before the change was asked for; and the honest use: one owner alone, a second person, a day later. The payment rules are in test/loosening-waits-rules.test.ts.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { forwardEvidence, queueEvidence } from "../cloud/src/evidenceSink.js";
import { startDue } from "../cloud/src/looseningWait.js";
import { forgetChanges } from "../cloud/src/pendingChanges.js";
import { secondPersonChallengeOf } from "../src/lib/challengeDomain.js";
import { addPasskey, addPerson, cloudAssertion, signIn, stepUpHeaders, testCloud, usedMeanwhile, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

let c: TestCloud;
let A: TestTenant;
type Pk = TestPerson["passkey"];
interface Item { id: string; kind: string; what: string; statement: string; starts_at: string; mine: boolean; can_confirm: boolean; why_not: string | null; asked_by_name: string; changes: { from: unknown; to: unknown }[] }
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
  /** Bea has been an owner for more than a day: only then does she count as a second person. */
  beforeEach(async () => { bea = await addPerson(c, "northwind", A.session, "owner", "Bea Owner"); await aDay(bea); });
  const aDay = async (...people: TestPerson[]) => { later(25); A.session = await signIn(c, "northwind", A.ownerPasskey); for (const p of people) p.session = await signIn(c, "northwind", p.passkey); };
  const stepUpOff = async () => { expect((await ask(A.session, A.ownerPasskey, "POST", "/v1/security/settings", { step_up: false })).status).toBe(202); return (await list(A.session)).items[0]!; };
  /** Tried with this passkey: refused as too new, on the list as such, and the old value holds; stopping stays open. */
  const tooNew = async (session: string, p: Pk, i: Item) => {
    const r = await confirm(session, p, i);
    expect([r.status, r.json.code], JSON.stringify(r.json)).toEqual([409, "too_new"]);
    expect(await stepUp()).toBe(true);
  };

  it("an owner account added since, or an hour before, confirms nothing: it may be the asker's own; it can stop it", async () => {
    const before = await addPerson(c, "northwind", A.session, "owner", "Nina New");
    later(1);
    A.session = await signIn(c, "northwind", A.ownerPasskey);
    before.session = await signIn(c, "northwind", before.passkey);
    const i = await stepUpOff(), after = await addPerson(c, "northwind", A.session, "cfo", "Finn Fresh");
    for (const p of [before, after]) {
      expect((await list(p.session)).items.map((x) => [x.can_confirm, x.why_not, x.mine])).toEqual([[false, "too_new", false]]);
      await tooNew(p.session, p.passkey, i);
    }
    // Waiting longer does not help: what counts is the moment the change was asked for.
    later(23);
    before.session = await signIn(c, "northwind", before.passkey);
    A.session = await signIn(c, "northwind", A.ownerPasskey);
    await tooNew(before.session, before.passkey, i);
    expect((await c.req("POST", `/v1/waiting/${i.id}/stop`, { key: before.session })).status).toBe(200);
  });

  it("a passkey put into an old colleague's account confirms nothing; the colleague's own one does", async () => {
    const mine = await addPasskey(c, "northwind", A.session, bea.id), i = await stepUpOff();
    await tooNew(await signIn(c, "northwind", mine), mine, i);
    bea.session = await signIn(c, "northwind", bea.passkey);
    expect((await list(bea.session)).items.map((x) => [x.can_confirm, x.why_not])).toEqual([[true, null]]);
    expect((await confirm(bea.session, bea.passkey, i)).status).toBe(200);
  });

  it("nor does a viewer just made owner, a colleague just let back in, or an account just renamed", async () => {
    const vic = await addPerson(c, "northwind", A.session, "viewer", "Vic Viewer"), twin = await addPerson(c, "northwind", A.session, "owner", "NORTHWIND Second");
    await aDay(bea, vic, twin);
    const own = async (path: string, body?: unknown) => { const r = await ask(A.session, A.ownerPasskey, "POST", path, body); expect(r.status, `${path} ${JSON.stringify(r.json)}`).toBe(200); };
    await own(`/v1/users/${vic.id}/role`, { role: "owner" });
    await own(`/v1/users/${bea.id}/deactivate`);
    await own(`/v1/users/${bea.id}/reactivate`);
    await own(`/v1/users/${twin.id}/profile`, { display_name: "Tess Third" });
    const i = await stepUpOff();
    for (const p of [vic, bea, twin]) await tooNew(await signIn(c, "northwind", p.passkey), p.passkey, i);
    // An owner made CFO decides as before: that is no new standing.
    expect((await c.req("POST", `/v1/waiting/${i.id}/stop`, { key: A.session })).status).toBe(200);
    await aDay(vic, twin);
    await own(`/v1/users/${twin.id}/role`, { role: "cfo" });
    await stepUpOff();
    expect((await list(await signIn(c, "northwind", twin.passkey))).items).toMatchObject([{ can_confirm: true, why_not: null }]);
  });

  // The other way round: the second account asks, and the first owner, who has been here for years, starts it.
  describe("an asker who may be the confirmer's own second account", () => {
    const askOff = async (p: { session: string; passkey: Pk }) => { const r = await ask(p.session, p.passkey, "POST", "/v1/security/settings", { step_up: false }); expect(r.status, JSON.stringify(r.json)).toBe(202); return (await list(A.session)).items[0]!; };
    /** The first owner may not start it, and the page knows; it stays on, waits its day, and can be stopped. */
    const waitsItsDay = async (i: Item) => {
      A.session = await signIn(c, "northwind", A.ownerPasskey);
      expect((await list(A.session)).items.find((x) => x.id === i.id)).toMatchObject({ mine: false, can_confirm: false, why_not: "asker_new" });
      const r = await confirm(A.session, A.ownerPasskey, i);
      expect([r.status, r.json.code], JSON.stringify(r.json)).toEqual([409, "asker_new"]);
      expect(await stepUp()).toBe(true);
    };
    const own = async (path: string, body?: unknown, method = "POST") => { const r = await ask(A.session, A.ownerPasskey, method, path, body); expect(r.status, `${path} ${JSON.stringify(r.json)}`).toBeLessThan(300); return r; };

    it("an account added a moment ago asks: nobody starts it sooner, also not after waiting", async () => {
      const zed = await addPerson(c, "northwind", A.session, "owner", "Zed Puppet"), i = await askOff(zed);
      await waitsItsDay(i);
      expect((await confirm(bea.session, bea.passkey, i)).json.code).toBe("asker_new");
      later(23);
      await waitsItsDay(i);
      // Its day over, it starts by itself, as every change does.
      later(1.1);
      expect(await startDue(c.env, c.clock.now)).toEqual({ started: 1, dropped: 0 });
    });

    it("a new passkey in a colleague's old account asks: the same, also when that passkey is taken away again", async () => {
      const mine = await addPasskey(c, "northwind", A.session, bea.id), i = await askOff({ session: await signIn(c, "northwind", mine), passkey: mine });
      await waitsItsDay(i);
      await own(`/v1/users/${bea.id}/passkeys/${mine.credential_id}`, undefined, "DELETE");
      await waitsItsDay(i);
    });

    it("a passkey moved from the first owner's account to the colleague's asks: the same", async () => {
      const moved = await addPasskey(c, "northwind", A.session, A.owner);
      await aDay(bea);
      await own(`/v1/users/${A.owner}/passkeys/${moved.credential_id}`, undefined, "DELETE");
      A.session = await signIn(c, "northwind", A.ownerPasskey);
      const there = await addPasskey(c, "northwind", A.session, bea.id, moved);
      expect(there.credential_id).toBe(moved.credential_id);
      await waitsItsDay(await askOff({ session: await signIn(c, "northwind", there), passkey: there }));
    });

    it("someone just made owner, just let back in, or erased and invited again asks: the same", async () => {
      const vic = await addPerson(c, "northwind", A.session, "viewer", "Vic Viewer");
      await aDay(bea, vic);
      await own(`/v1/users/${vic.id}/role`, { role: "owner" });
      const stop = async (i: Item) => expect((await c.req("POST", `/v1/waiting/${i.id}/stop`, { key: A.session })).status).toBe(200);
      let i = await askOff({ session: await signIn(c, "northwind", vic.passkey), passkey: vic.passkey });
      await waitsItsDay(i); await stop(i);
      await own(`/v1/users/${bea.id}/deactivate`); await own(`/v1/users/${bea.id}/reactivate`);
      i = await askOff({ session: await signIn(c, "northwind", bea.passkey), passkey: bea.passkey });
      await waitsItsDay(i); await stop(i);
      await own(`/v1/users/${bea.id}/erase`);
      const again = await addPerson(c, "northwind", A.session, "owner", "Bea Owner");
      await waitsItsDay(await askOff(again));
    });

    it("a day later the same people are two people again", async () => {
      const mine = await addPasskey(c, "northwind", A.session, bea.id);
      await aDay(bea);
      const i = await askOff({ session: await signIn(c, "northwind", mine), passkey: mine });
      // A passkey the asker adds after asking takes nothing back.
      later(0.1);
      A.session = await signIn(c, "northwind", A.ownerPasskey);
      await addPasskey(c, "northwind", A.session, bea.id);
      expect((await confirm(A.session, A.ownerPasskey, i)).status).toBe(200);
      expect(await stepUp()).toBe(false);
    });
  });

  describe("one person with two accounts, and a rename", () => {
    let twin: TestPerson;
    beforeEach(async () => { twin = await addPerson(c, "northwind", A.session, "owner", "OWNER (Finance)"); await aDay(bea, twin); });
    const refused = async (p: { session: string; passkey: Pk }, i: Item, code: string) => {
      const r = await confirm(p.session, p.passkey, i);
      expect([r.status, r.json.code], JSON.stringify(r.json)).toEqual([409, code]);
      expect(await stepUp()).toBe(true);
      expect((await list(p.session)).items.find((x) => x.id === i.id)).toMatchObject({ can_confirm: false, why_not: code });
    };
    const named = async () => (await c.env.sql.all<{ id: string; display_name: string }>("SELECT id, display_name FROM users WHERE tenant_id = ?", [A.id]));
    const rename = async (key: string, display_name: string) => { const r = await c.req("POST", "/v1/me/name", { key, body: { display_name } }); expect(r.status, JSON.stringify(r.json)).toBe(200); };

    it("the second account renames itself (POST /v1/me/name) and tries again: refused, before and after", async () => {
      const i = await stepUpOff();
      await refused(twin, i, "own_change");
      await rename(twin.session, "Bea Second");
      await refused(twin, i, "too_new");
    });

    it("who asked renames themself after asking, or just before it: nobody starts it sooner, by either route", async () => {
      const i = await stepUpOff();
      await refused(twin, i, "own_change");
      await rename(A.session, "Zoe Else");
      // Its name when it was asked is kept with the change, so the second account is still the same person.
      await refused(twin, i, "own_change");
      // For everyone else: who asked was renamed since, so nobody can say who they are.
      await refused(bea, i, "asker_renamed");
      expect((await c.req("POST", `/v1/waiting/${i.id}/stop`, { key: bea.session })).status).toBe(200);
      // Renamed first, then asked: the same.
      later(23);
      A.session = await signIn(c, "northwind", A.ownerPasskey); twin.session = await signIn(c, "northwind", twin.passkey);
      await refused(twin, await stepUpOff(), "asker_renamed");
      // A day after the rename it is as before: a colleague confirms.
      await aDay(bea);
      await ask(A.session, A.ownerPasskey, "POST", "/v1/security/settings", { step_up: true });
      expect((await confirm(bea.session, bea.passkey, await stepUpOff())).status).toBe(200);
    });

    it("renamed by an owner's correction (POST /v1/users/{id}/profile) after asking: the same", async () => {
      const i = await stepUpOff();
      expect((await ask(A.session, A.ownerPasskey, "POST", `/v1/users/${A.owner}/profile`, { display_name: "Zoe Else" })).status).toBe(200);
      await refused(bea, i, "asker_renamed");
    });

    it("who asked is erased meanwhile: no second account of theirs starts it, and their name leaves the row", async () => {
      const i = await stepUpOff();
      expect((await ask(twin.session, twin.passkey, "POST", `/v1/users/${A.owner}/erase`)).status).toBeLessThan(300);
      const r = await confirm(twin.session, twin.passkey, i);
      expect([r.status, r.json.code]).toEqual([409, "asker_renamed"]);
      expect(await stepUp(twin.session)).toBe(true);
      expect((await c.env.sql.first<{ body: string }>("SELECT body FROM pending_changes WHERE id = ?", [i.id]))!.body).not.toMatch(/owner/i);
      later(25);
      expect(await startDue(c.env, c.clock.now)).toEqual({ started: 0, dropped: 1 });
      expect(await stepUp(await signIn(c, "northwind", twin.passkey))).toBe(true);
    });

    it("who asked can be erased after it was stopped or started and the daily job emptied its row", async () => {
      const stopped = await stepUpOff();
      expect((await c.req("POST", `/v1/waiting/${stopped.id}/stop`, { key: A.session })).status).toBe(200);
      await stepUpOff();
      await aDay(bea, twin);
      expect(await startDue(c.env, c.clock.now)).toEqual({ started: 1, dropped: 0 });
      expect(await forgetChanges(c.env.sql, c.clock.now)).toBe(2);
      const r = await ask(twin.session, twin.passkey, "POST", `/v1/users/${A.owner}/erase`);
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect((await named()).find((u) => u.id === A.owner)!.display_name).toBe("[erased]");
      expect(await c.env.sql.all("SELECT DISTINCT body FROM pending_changes WHERE tenant_id = ?", [A.id])).toEqual([{ body: "" }]);
    });

    it("a rename is written down with the name or not at all, and every owner is told", async () => {
      const mails: { to: string; text: string }[] = [];
      c.env.alerts = { email: { send: async (m: { to: string; text: string }) => { mails.push(m); return { ok: true, status: 200 }; } } } as never;
      await c.env.sql.run("UPDATE users SET email = 'bea@example.test' WHERE tenant_id = ? AND id = ?", [A.id, bea.id]);
      const events = async () => c.env.sql.all<{ actor: string; detail_json: string }>("SELECT actor, detail_json FROM security_events WHERE tenant_id = ? AND kind = 'person.contact_corrected'", [A.id]);
      await c.env.sql.exec("CREATE TRIGGER no_notice BEFORE INSERT ON security_events WHEN NEW.kind = 'person.contact_corrected' BEGIN SELECT RAISE(ABORT, 'the disk is full'); END");
      expect((await c.req("POST", "/v1/me/name", { key: twin.session, body: { display_name: "Bea Second" } })).status).toBeGreaterThanOrEqual(500);
      expect((await ask(A.session, A.ownerPasskey, "POST", `/v1/users/${twin.id}/profile`, { display_name: "Bea Second" })).status).toBeGreaterThanOrEqual(500);
      await c.env.sql.exec("DROP TRIGGER no_notice");
      expect((await named()).find((u) => u.id === twin.id)!.display_name).toBe("OWNER (Finance)");
      await rename(twin.session, "Bea Second");
      expect((await events()).map((e) => [e.actor, JSON.parse(e.detail_json).person, JSON.parse(e.detail_json).fields])).toEqual([[twin.id, twin.id, "display_name"]]);
      expect(mails.filter((m) => m.to === "bea@example.test")).toHaveLength(1);
      // The same name again changes nothing and tells nobody.
      await rename(twin.session, "Bea Second");
      expect(await events()).toHaveLength(1);
    });
  });

  it("a confirmation whose passkey counted meanwhile (a copy of it) is refused, and nothing starts", async () => {
    const i = await stepUpOff(), seen = usedMeanwhile(c);
    const r = await confirm(bea.session, bea.passkey, i);
    expect(seen()).toBe(1);
    expect([r.status, r.json.code]).toEqual([401, "signature"]);
    expect(await stepUp()).toBe(true);
    expect((await list(A.session)).items.map((x) => x.id)).toEqual([i.id]);
  });

  it("the CFO hears of it by e-mail too, the asker is named as the asker, and who left is told nothing", async () => {
    const cfo = await addPerson(c, "northwind", A.session, "cfo", "Cleo CFO"), gone = await addPerson(c, "northwind", A.session, "cfo", "Gus Gone");
    for (const [id, email] of [[A.owner, "ada@example.test"], [cfo.id, "cleo@example.test"], [gone.id, "gus@example.test"], [bea.id, "bea@example.test"]]) await c.env.sql.run("UPDATE users SET email = ? WHERE tenant_id = ? AND id = ?", [email!, A.id, id!]);
    expect((await ask(A.session, A.ownerPasskey, "POST", `/v1/users/${gone.id}/deactivate`)).status).toBe(200);
    const sent: { to: string; subject: string; text: string }[] = [];
    c.env.alerts = { email: { send: async (m: { to: string; subject: string; text: string }) => { sent.push(m); return { ok: true, status: 200 }; } } } as never;
    const i = await stepUpOff();
    const at = (to: string) => sent.filter((m) => m.to === to);
    expect(at("cleo@example.test")).toHaveLength(1);
    expect(at("cleo@example.test")[0]!.subject).toContain("made a setting less strict");
    expect(at("cleo@example.test")[0]!.text).toContain("Every owner and CFO of the company gets this notice.");
    expect(at("cleo@example.test")[0]!.text).not.toContain("You asked for this yourself.");
    expect(at("ada@example.test")[0]!.text).toContain("You asked for this yourself.");
    expect(at("gus@example.test")).toEqual([]);
    expect(at("bea@example.test")).toHaveLength(1);
    expect((await c.req("POST", `/v1/waiting/${i.id}/stop`, { key: bea.session })).status).toBe(200);
    expect(at("cleo@example.test")[1]!.subject).toContain("stopped before it started");
  });

  it("when it cannot be written down, nothing waits untold: refused, and it never starts", async () => {
    await c.env.sql.exec("CREATE TRIGGER no_notice BEFORE INSERT ON security_events WHEN NEW.kind = 'security.loosening_waits' BEGIN SELECT RAISE(ABORT, 'the disk is full'); END");
    expect((await ask(A.session, A.ownerPasskey, "POST", "/v1/security/settings", { step_up: false })).status).toBeGreaterThanOrEqual(500);
    await c.env.sql.exec("DROP TRIGGER no_notice");
    expect((await list(bea.session)).items).toEqual([]);
    later(25);
    expect(await startDue(c.env, c.clock.now)).toEqual({ started: 0, dropped: 0 });
    expect(await stepUp(await signIn(c, "northwind", A.ownerPasskey))).toBe(true);
  });

  it("not started within a day of its time, it is closed and told", async () => {
    await stepUpOff();
    later(49);
    expect(await startDue(c.env, c.clock.now)).toEqual({ started: 0, dropped: 1 });
    const s = await signIn(c, "northwind", A.ownerPasskey);
    expect(await stepUp(s)).toBe(true);
    expect(await kinds(s)).toContain("security.loosening_dropped");
    expect(await startDue(c.env, c.clock.now)).toEqual({ started: 0, dropped: 0 });
  });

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
    // A CFO who stays: without one the other two keep a passkey and wait before they are erased (./cloud-cfo-gone.test.ts).
    await addPerson(c, "northwind", A.session, "cfo", "Cas CFO");
    expect((await ask(A.session, A.ownerPasskey, "POST", `/v1/users/${bea.id}/role`, { role: "viewer" })).status).toBe(200);
    expect((await ask(A.session, A.ownerPasskey, "DELETE", `/v1/users/${cfo.id}/passkeys/${cfo.passkey.credential_id}`)).status).toBe(200);
    const gone = await ask(A.session, A.ownerPasskey, "POST", `/v1/users/${cor.id}/erase`);
    expect(gone.status, JSON.stringify(gone.json)).toBeLessThan(300);
    expect((await list(A.session)).others.map((o) => o.name).sort()).toEqual(["Bea Owner", "Cas CFO", "Cleo CFO", "[erased]"]);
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

  it("another evidence bucket is refused while one receives; other credentials for the same one replace the old only once they write", async () => {
    // A bucket that knows two keys. The colleague is there, so nobody could switch the copy off at once.
    const put: { key: string; kind: string; seq: number; about: string }[] = [], knows = new Set(["AKIATEST00000000", "AKIATEST11111111"]);
    c.env.targetActivationHours = 0; c.env.retryDelayMs = 0;
    c.env.outbound = async (url, init) => {
      if (!String(url).startsWith("https://s3.example.com/")) return new Response("{}", { status: 200 });
      const id = /Credential=([^/]+)\//.exec((init!.headers as Record<string, string>).authorization!)![1]!;
      if (!knows.has(id)) return new Response("", { status: 403 });
      const o = JSON.parse(String(init!.body)) as { kind: string; seq: number; data: { kind?: string } };
      put.push({ key: id, kind: o.kind, seq: o.seq, about: o.data.kind ?? "" });
      return new Response("", { status: 200 });
    };
    const forward = () => forwardEvidence({ sql: c.env.sql, out: c.env.outbound, now: c.clock.now, retryDelayMs: 0 }, A.id);
    const sink = { endpoint: "https://s3.example.com", bucket: "evidence", region: "eu-west-1", prefix: "p", access_key_id: "AKIATEST00000000", secret_access_key: "not-a-secret-test-value-0000000000" };
    expect((await ask(A.session, A.ownerPasskey, "POST", "/v1/evidence-sink", sink)).status).toBe(200);
    const moved = await ask(A.session, A.ownerPasskey, "POST", "/v1/evidence-sink", { ...sink, bucket: "mine" });
    expect([moved.status, moved.json.code]).toEqual([409, "remove_first"]);
    await forward();
    // An event and a checkpoint that wait to be sent, then a wrong key for the same bucket: refused, and nothing is lost.
    await c.env.sql.run("INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, 'se_before', ?, 'test.before', 'x', '{}')", [A.id, c.clock.now.toISOString()]);
    await queueEvidence(c.env.sql, A.id, "audit.checkpoint", "cp1", c.clock.now.toISOString(), { n: "1" });
    const wrong = await ask(A.session, A.ownerPasskey, "POST", "/v1/evidence-sink", { ...sink, access_key_id: "AKIAWRONG0000000" });
    expect([wrong.status, wrong.json.error], JSON.stringify(wrong.json)).toEqual([409, expect.stringContaining("the ones you had go on")]);
    expect((await forward()).sink.status).not.toBe("failed");
    expect(put.every((x) => x.key === "AKIATEST00000000")).toBe(true);
    expect([put.some((x) => x.about === "test.before"), put.some((x) => x.kind === "audit.checkpoint")]).toEqual([true, true]);
    // Credentials that write: in use at once, the chain goes on, the signing secret stays, and what was queued arrives.
    await c.env.sql.run("INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, 'se_between', ?, 'test.between', 'x', '{}')", [A.id, c.clock.now.toISOString()]);
    const ok = await ask(A.session, A.ownerPasskey, "POST", "/v1/evidence-sink", { ...sink, access_key_id: "AKIATEST11111111" });
    expect([ok.status, ok.json.signing_secret, ok.json.active_from], JSON.stringify(ok.json)).toEqual([200, null, null]);
    await forward();
    expect(put.find((x) => x.about === "test.between")!.key).toMatch(/AKIATEST/);
    expect(put.find((x) => x.kind === "sink.credentials")!.key).toBe("AKIATEST11111111");
    expect(put.at(-1)!.key).toBe("AKIATEST11111111");
    expect(put.map((x) => x.seq)).toEqual(put.map((_x, n) => n + 1));
  });

  it("other credentials while a new sink waits write their test object and nothing else; a chain that moved on meanwhile keeps the old ones, and the answer names the object left behind", async () => {
    const put: { kind: string; seq: number; url: string }[] = [];
    let race = false;
    c.env.targetActivationHours = 24; c.env.retryDelayMs = 0;
    c.env.outbound = async (url, init) => {
      if (!String(url).startsWith("https://s3.example.com/")) return new Response("{}", { status: 200 });
      const o = JSON.parse(String(init!.body)) as { kind: string; seq: number };
      put.push({ kind: o.kind, seq: o.seq, url: String(url) });
      if (race) await c.env.sql.run("UPDATE evidence_sinks SET seq = seq + 1 WHERE tenant_id = ?", [A.id]);
      return new Response("", { status: 200 });
    };
    const forward = () => forwardEvidence({ sql: c.env.sql, out: c.env.outbound, now: c.clock.now, retryDelayMs: 0 }, A.id);
    const sink = (id: string) => ({ endpoint: "https://s3.example.com", bucket: "evidence", region: "eu-west-1", prefix: "p", access_key_id: id, secret_access_key: "not-a-secret-test-value-0000000000" });
    expect((await ask(A.session, A.ownerPasskey, "POST", "/v1/evidence-sink", sink("AKIATEST00000000"))).status).toBe(200);
    const two = await ask(A.session, A.ownerPasskey, "POST", "/v1/evidence-sink", sink("AKIATEST11111111"));
    expect([two.status, typeof two.json.active_from], JSON.stringify(two.json)).toEqual([200, "string"]);
    expect((await forward()).sink.status).toBe("pending");
    expect(put.map((x) => [x.kind, x.seq])).toEqual([["sink.credentials", 1]]);
    race = true;
    const lost = await ask(A.session, A.ownerPasskey, "POST", "/v1/evidence-sink", sink("AKIATEST22222222"));
    expect(lost.status).toBe(409);
    expect(lost.json.error).toContain("the credentials you had stay in use");
    expect(put.at(-1)!.url.endsWith(/\((.+)\)$/.exec(lost.json.error as string)![1]!)).toBe(true);
    expect((await c.env.sql.first<{ access_key_id: string }>("SELECT access_key_id FROM evidence_sinks WHERE tenant_id = ?", [A.id]))!.access_key_id).toBe("AKIATEST11111111");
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
