// Two choices of the company on its Security settings page (cloud/src/securityChoices.ts): how soon a session nobody uses
// ends, and how long an e-mail stays that brought no invoice. Stricter starts at once, for whoever is signed in too; less
// strict waits a day where someone else decides as well; nobody but a signed-in owner with a fresh passkey changes them,
// for their own company only; and no value makes a session last longer than the role allows.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startDue, loosensSetting } from "../cloud/src/looseningWait.js";
import { runMailEnds } from "../cloud/src/mailEnds.js";
import { idleWithin, SECURITY_CHOICES_SCHEMA, securityChoices, setSecurityChoice } from "../cloud/src/securityChoices.js";
import { addPerson, cloudAssertion, signIn, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";
import { signInChallengeFor } from "../src/passkey/storedSignature.js";

let c: TestCloud, A: TestTenant;
beforeEach(async () => { c = testCloud(); A = await c.tenant("northwind"); });
afterEach(() => c.close());

const minutes = (m: number) => { c.clock.now = new Date(c.clock.now.getTime() + m * 60_000); };
const set = async (session: string, pk: TestPerson["passkey"], body: unknown) => c.req("POST", "/v1/security/settings", { key: session, headers: await stepUpHeaders(c, session, pk), body });
const now = async (key: string) => { const { idle_minutes, mail_days } = (await c.req("GET", "/v1/security/settings", { key })).json; return { idle_minutes, mail_days }; };
const alive = async (key: string) => (await c.req("GET", "/v1/me", { key })).status === 200;
const kinds = async (key: string) => ((await c.req("GET", "/v1/security/events?limit=100", { key })).json.items as { kind: string }[]).map((e) => e.kind);
/** A colleague who decides here for longer than a day, so that what the owner makes less strict waits. */
const colleague = async () => {
  const bea = await addPerson(c, "northwind", A.session, "owner", "Bea Owner");
  minutes(25 * 60);
  A.session = await signIn(c, "northwind", A.ownerPasskey);
  return bea;
};

describe("the table", () => {
  it("is the same in the code, the migration and a new database's schema", () => {
    for (const f of ["0120_security_choices", "0001_init"]) expect(readFileSync(`cloud/migrations/${f}.sql`, "utf8")).toContain(`${SECURITY_CHOICES_SCHEMA};`);
  });
});

describe("how long a session nobody uses lasts", () => {
  it("starts as the role says; five minutes holds at once, for a colleague signed in already too", async () => {
    expect(await now(A.session)).toEqual({ idle_minutes: 0, mail_days: 30 });
    const vera = await addPerson(c, "northwind", A.session, "viewer", "Vera Viewer");
    const r = await set(A.session, A.ownerPasskey, { idle_minutes: 5 });
    expect([r.status, r.json]).toEqual([200, { idle_minutes: 5, mail_days: 30 }]);
    expect(await kinds(A.session)).toContain("security.session_shorter");
    // Used within five minutes, both go on; six minutes unused, both have ended (a viewer's role alone gives 30).
    minutes(4); expect([await alive(A.session), await alive(vera.session)]).toEqual([true, true]);
    minutes(4); expect(await alive(vera.session)).toBe(true);
    minutes(6); expect([await alive(A.session), await alive(vera.session)]).toEqual([false, false]);
  });

  it("a new sign-in says the shorter time, and ends by it", async () => {
    await set(A.session, A.ownerPasskey, { idle_minutes: 10 });
    const ch = (await c.req("POST", "/v1/auth/challenge", { body: { tenant: "northwind" } })).json;
    const login = await c.req("POST", "/v1/auth/login", { body: { tenant: "northwind", challenge_id: ch.challenge_id, credential_id: A.ownerPasskey.credential_id, assertion: cloudAssertion(A.ownerPasskey, signInChallengeFor(ch.challenge as string)) } });
    expect(login.json).toMatchObject({ expires_in: 600 });
    minutes(11); expect(await alive(login.json.session as string)).toBe(false);
  });

  it("the choice and the sessions it shortens are written together: when one fails, neither is", async () => {
    await c.env.sql.exec("CREATE TRIGGER no_shorter BEFORE UPDATE OF expires_at ON sessions BEGIN SELECT RAISE(ABORT, 'the disk is full'); END");
    await setSecurityChoice(c.env.sql, A.id, { idle_minutes: 5 }, "u_owner", c.clock.now).catch(() => undefined);
    expect(await securityChoices(c.env.sql, A.id)).toMatchObject({ idle_minutes: 0 });
    await c.env.sql.exec("DROP TRIGGER no_shorter");
  });

  it("never lasts longer than the role allows, whatever is written", async () => {
    expect([idleWithin(900_000, 5), idleWithin(300_000, 15), idleWithin(900_000, 480), idleWithin(900_000, 0), idleWithin(900_000, -5), idleWithin(900_000, null)]).toEqual([300_000, 300_000, 900_000, 900_000, 900_000, 900_000]);
    await set(A.session, A.ownerPasskey, { idle_minutes: 5 });
    await c.env.sql.run("UPDATE security_choices SET idle_minutes = 480 WHERE tenant_id = ?", [A.id]);
    minutes(1); expect(await alive(A.session)).toBe(true);
    minutes(16); expect(await alive(A.session)).toBe(false);
  });

  it("longer again waits a day where someone else decides too: the short time holds, and the other can stop it", async () => {
    const bea = await colleague();
    expect((await set(A.session, A.ownerPasskey, { idle_minutes: 5 })).status).toBe(200);
    const r = await set(A.session, A.ownerPasskey, { idle_minutes: 0 });
    expect(r.status).toBe(202);
    expect(r.json).toMatchObject({ idle_minutes: 5, waiting: { starts_at: new Date(c.clock.now.getTime() + 86_400_000).toISOString() } });
    expect(await now(A.session)).toMatchObject({ idle_minutes: 5 });
    const s = await signIn(c, "northwind", bea.passkey), items = (await c.req("GET", "/v1/waiting", { key: s })).json.items as { id: string; what: string }[];
    expect(items.map((i) => i.what)).toEqual(["session_idle"]);
    minutes(25 * 60);
    expect(await startDue(c.env, c.clock.now)).toEqual({ started: 1, dropped: 0 });
    const again = await signIn(c, "northwind", A.ownerPasskey);
    expect(await now(again)).toMatchObject({ idle_minutes: 0 });
    expect(await kinds(again)).toContain("security.session_longer");
  });
});

describe("how long an e-mail stays that brought no invoice", () => {
  /** An e-mail someone called "not an invoice" this many days ago (cloud/src/mailEnds.ts); `said` false: nobody looked at it. */
  const mail = async (id: string, tenant: string, days: number, said = true) => {
    for (const col of ["filed INTEGER", "left_json TEXT", "settled_at TEXT", "settled_by TEXT", "settled_as TEXT"]) await c.env.sql.exec(`ALTER TABLE inbound_mail ADD COLUMN ${col}`).catch(() => undefined);
    await c.env.blobs.put(`t/${tenant}/mail/${id}`, new TextEncoder().encode("x"));
    const at = new Date(c.clock.now.getTime() - days * 86_400_000).toISOString();
    await c.env.sql.run("INSERT INTO inbound_mail (tenant_id, id, blob_key, sha256, size, received_at, status, note, filed, settled_as, settled_at) VALUES (?, ?, ?, ?, 1, ?, 'refused', NULL, 0, ?, ?)", [tenant, id, `t/${tenant}/mail/${id}`, id, at, said ? "not_invoice" : null, said ? at : null]);
  };
  const left = async () => { const ids: string[] = []; for (const r of await c.env.sql.all<{ id: string; blob_key: string }>("SELECT id, blob_key FROM inbound_mail ORDER BY id")) if (await c.env.blobs.get(r.blob_key)) ids.push(r.id); return ids; };
  const ends = () => runMailEnds({ sql: c.env.sql, blobs: c.env.blobs }, c.clock.now);

  it("seven days for the company that chose it, thirty for every other", async () => {
    const B = await c.tenant("othercorp");
    expect((await set(A.session, A.ownerPasskey, { mail_days: 7 })).json).toEqual({ idle_minutes: 0, mail_days: 7 });
    expect(await kinds(A.session)).toContain("security.mail_days_fewer");
    expect(await now(B.session)).toEqual({ idle_minutes: 0, mail_days: 30 });
    await mail("a_6", A.id, 6); await mail("a_8", A.id, 8); await mail("b_29", B.id, 29); await mail("b_31", B.id, 31);
    // One nobody looked at is never deleted: its owners are asked, after the days they chose.
    await mail("a_unseen", A.id, 8, false); await mail("b_unseen", B.id, 8, false);
    expect(await ends()).toEqual({ deleted: 2, failed: 0, reminded: 1 });
    expect(await left()).toEqual(["a_6", "a_unseen", "b_29", "b_unseen"]);
  });

  it("sooner waits a day where someone else decides too, since what is deleted does not come back; later starts at once", async () => {
    await colleague();
    const r = await set(A.session, A.ownerPasskey, { mail_days: 7 });
    expect([r.status, (await now(A.session)).mail_days]).toEqual([202, 30]);
    await mail("a_8", A.id, 8);
    expect(await ends()).toMatchObject({ deleted: 0 });
    await c.env.sql.run("INSERT INTO security_choices (tenant_id, id, idle_minutes, mail_days, updated_at, updated_by) VALUES (?, 'main', 0, 7, '2026-12-01', 'u_test')", [A.id]);
    expect((await set(A.session, A.ownerPasskey, { mail_days: 30 })).status).toBe(200);
    expect(await kinds(A.session)).toContain("security.mail_days_more");
  });

  it("the page about your data says the days this company chose", async () => {
    await c.env.sql.exec("ALTER TABLE inbound_mail ADD COLUMN settled_as TEXT").catch(() => undefined);
    await c.env.sql.exec("ALTER TABLE inbound_mail ADD COLUMN filed INTEGER").catch(() => undefined);
    await c.env.sql.exec("ALTER TABLE inbound_mail ADD COLUMN left_json TEXT").catch(() => undefined);
    await set(A.session, A.ownerPasskey, { mail_days: 14 });
    expect(JSON.stringify((await c.req("GET", "/v1/records/data", { key: A.session })).json.retention)).toContain("14 days after someone said so");
  });
});

describe("who may, and what is refused", () => {
  it("not a key, not without a fresh passkey, not a colleague who does not decide, and nothing that is no choice", async () => {
    expect((await c.req("POST", "/v1/security/settings", { key: A.key, body: { idle_minutes: 5 } })).status).toBe(403);
    expect((await c.req("POST", "/v1/security/settings", { key: A.session, body: { idle_minutes: 5 } })).json.code).toBe("step_up_required");
    const cleo = await addPerson(c, "northwind", A.session, "clerk", "Cleo Clerk");
    expect((await set(cleo.session, cleo.passkey, { idle_minutes: 5 })).status).toBe(403);
    for (const body of [{ idle_minutes: 60 }, { idle_minutes: 1 }, { idle_minutes: "5" }, { mail_days: 0 }, { mail_days: 365 }, { idle_minutes: 5, mail_days: 7 }, { step_up: true, mail_days: 7 }, {}]) expect((await set(A.session, A.ownerPasskey, body)).status, JSON.stringify(body)).toBe(400);
    expect(await now(A.session)).toEqual({ idle_minutes: 0, mail_days: 30 });
  });

  it("which way is less strict", () => {
    const idle = (a: string, b: string) => loosensSetting(a, b, "session_idle"), days = (a: string, b: string) => loosensSetting(a, b, "mail_days");
    expect([idle("", "5"), idle("15", "10"), idle("5", "10"), idle("5", ""), idle("", "")]).toEqual([false, false, true, true, false]);
    expect([days("30", "7"), days("14", "30"), days("7", "7")]).toEqual([true, false, false]);
  });
});
