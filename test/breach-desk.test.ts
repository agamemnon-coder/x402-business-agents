// The breach desk against the real Worker's handler (cloud/src/breach/): who may use it, what it freezes and that the
// freeze holds, the record nobody can change, the counts against made-up books whose numbers are known, every refusal,
// and that one company never sees another's notice. Nothing leaves: there is no network here.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { BREACH_SCHEMA, readCase } from "../cloud/src/breach/store.js";
import { sealLog } from "../cloud/src/breach/desk.js";
import { purgeExpired } from "../cloud/src/privacy.js";
import { recordSecurityEvent } from "../cloud/src/securityLog.js";
import { breachAdmin, LEAK_CONTACTS, madeUpBooks } from "./support/breach.js";
import { ADMIN_TOKEN, addPerson, signIn, testCloud, type TestCloud } from "./support/cloud.js";

const clouds: TestCloud[] = [];
afterEach(() => { for (const c of clouds.splice(0)) c.close(); });
const cloud = () => { const c = testCloud(); clouds.push(c); return c; };
const base = { kind: "unknown", since: null, companies: null, own_data: false, ongoing: "no" } as const;
const later = (c: TestCloud, h: number) => { c.clock.now = new Date(c.clock.now.getTime() + h * 3_600_000); };

async function desk() {
  const c = cloud(), a = await c.tenant("alder"), b = await c.tenant("birch"), admin = await breachAdmin(c);
  const open = async (o: object) => { const r = await admin.call("POST", "/v1/admin/breach", { ...base, ...o }); expect(r.status, JSON.stringify(r.json)).toBe(201); return r.json; };
  const add = (id: string, body: object) => admin.call("POST", `/v1/admin/breach/${id}`, body);
  return { c, a, b, admin, open, add };
}

describe("who may use the desk", () => {
  it("only a named admin with a fresh passkey: not the old token, not the key alone, not a customer, not for reading either", async () => {
    const { c, a, admin } = await desk();
    for (const [m, p] of [["GET", "/v1/admin/breach"], ["POST", "/v1/admin/breach"], ["GET", "/v1/admin/breach/BR-2026-001"], ["POST", "/v1/admin/breach/BR-2026-001"], ["GET", "/v1/admin/breach/BR-2026-001/papers"]] as const) {
      const body = m === "POST" ? { body: base } : {};
      // This admin has a passkey, so the old token is no key at all any more (26 Dec 2026): not even let in to be told why.
      expect((await c.req(m, p, { key: ADMIN_TOKEN, ...body })).status, p).toBe(401);
      expect((await c.req(m, p, { key: admin.key, ...body })).json.code, p).toBe("admin_step_up_required");
      for (const key of [a.key, a.session]) expect((await c.req(m, p, { key, ...body })).status, p).toBe(401);
    }
    expect((await admin.call("GET", "/v1/admin/breach")).json.items).toEqual([]);
  });
});

describe("starting a case", () => {
  it("a customer's lost laptop: everyone at that company is signed out, the other company goes on", async () => {
    const { c, a, b, open } = await desk();
    expect((await c.req("GET", "/v1/me", { key: a.session })).status).toBe(200);
    const r = await open({ kind: "device", companies: [a.id] });
    expect(r.id).toBe("BR-2026-001");
    expect(r.state.frozen.end_sessions).toMatchObject({ ok: true, count: 1 });
    expect((await c.req("GET", "/v1/me", { key: a.session })).status).toBe(401);
    expect((await c.req("GET", "/v1/me", { key: b.session })).status).toBe(200);
    expect(r.next).toMatchObject({ code: "manual", action: "wipe_device" });
  });

  it("what the thief made on the open session stops too: a key and an invitation; an older key goes on, and a new passkey is said first", async () => {
    const { c, a, open, add } = await desk();
    c.clock.now = new Date(c.clock.now.getTime() + 5 * 86_400_000);
    const stolen = await signIn(c, "alder", a.ownerPasskey), since = c.clock.now.toISOString();
    const key = (await c.req("POST", "/v1/keys", { key: stolen, body: { name: "back", scopes: ["read"] } })).json.api_key as string;
    const helper = await addPerson(c, "alder", stolen, "viewer");
    const other = await c.req("POST", "/v1/users", { key: stolen, body: { display_name: "Made-up", role: "viewer" } });
    const link = await c.req("POST", `/v1/users/${other.json.id as string}/enrolment`, { key: stolen });
    expect((await c.req("GET", "/v1/invoices", { key })).status).toBe(200);
    const r = await open({ kind: "device", companies: [a.id], since });
    expect(r.state.frozen.end_new_access).toMatchObject({ ok: true, count: 2 });
    expect((await c.req("GET", "/v1/invoices", { key })).status).toBe(401);
    expect((await c.env.sql.first<{ cancelled_at: string | null }>("SELECT cancelled_at FROM enrolments WHERE id = ?", [link.json.enrolment_id as string]))!.cancelled_at).not.toBeNull();
    expect((await c.req("GET", "/v1/invoices", { key: a.key })).status).toBe(200);
    // Purser cannot take a customer's passkey away: the desk counts it and says to call, before any paper.
    await add(r.id, { kind: "done", action: "wipe_device" });
    const n = (await add(r.id, { kind: "count", tenant: a.id })).json;
    expect(n.state.counted[a.id].impact.left_behind).toEqual({ keys: 0, people: 2, passkeys: 1, invitations: 0, addresses: 0 });
    expect(n.next).toMatchObject({ code: "manual", action: "customer_remove_passkey" });
    expect(helper.id).toBeTruthy();
  });

  it("says whom to call at a touched company, says so when nobody is on file, and keeps the contact out of the case, the drafts and the portal", async () => {
    const { c, a, b, admin, open, add } = await desk();
    const r = await open({ kind: "device", companies: [a.id, b.id] }), of = (v: { companies: { id: string; contact: unknown }[] }, id: string) => v.companies.find((x) => x.id === id)!.contact;
    // The table may not be there yet (another branch's migration): nobody is on file, and the desk works.
    await c.env.sql.run("DROP TABLE IF EXISTS pilot_leak_contacts", []);
    expect(of((await admin.call("GET", `/v1/admin/breach/${r.id}`)).json, a.id)).toBeNull();
    await c.env.sql.run(LEAK_CONTACTS, []);
    await c.env.sql.run("INSERT INTO pilot_leak_contacts (tenant_id, name, email, phone, recorded_by, recorded_at) VALUES (?, 'Mx Made-up', 'call@example.com', '+31200000000', 'x', '2026-11-01T00:00:00.000Z')", [a.id]);
    const v = (await add(r.id, { kind: "count", tenant: a.id })).json;
    expect(of(v, a.id)).toMatchObject({ name: "Mx Made-up", email: "call@example.com", phone: "+31200000000" });
    expect(of(v, b.id)).toBeNull();
    // A company outside the case is not in the answer at all: its contact is nobody's business here.
    const only = await open({ kind: "device", companies: [b.id] });
    expect(JSON.stringify(only)).not.toContain("example.com");
    await add(r.id, { kind: "show", tenant: a.id });
    const kept = JSON.stringify([await c.env.sql.all("SELECT * FROM breach_events", []), await c.env.sql.all("SELECT * FROM breach_notices", []), await c.env.sql.all("SELECT * FROM security_log", []),
      (await admin.call("GET", `/v1/admin/breach/${r.id}/papers?tenant=${a.id}`)).json, (await c.req("GET", "/v1/incident", { key: a.session })).json]);
    expect(kept).not.toMatch(/Mx Made-up|call@example\.com|31200000000/);
  });

  it("the portal still opens when the code is live before its migration", async () => {
    const { c, a } = await desk();
    await c.env.sql.run("DROP TABLE breach_notices", []);
    const me = await c.req("GET", "/v1/me", { key: a.session });
    expect(me.status).toBe(200);
    expect(me.json.incident).toBe(false);
  });

  it("a leaked key: that key and the keys it made stop, and the case finds whose key it is", async () => {
    const { c, a, b, open } = await desk();
    const child = await c.req("POST", "/v1/keys", { key: a.key, body: { name: "child", scopes: ["read"] } });
    const key_id = /^pck_(k[A-Za-z0-9]{12})_/.exec(a.key)![1]!;
    const r = await open({ kind: "api_key", key_id });
    expect(r.state.companies).toEqual([a.id]);
    expect(r.state.frozen.revoke_key).toMatchObject({ ok: true, count: child.status === 201 ? 2 : 1 });
    expect((await c.req("GET", "/v1/invoices", { key: a.key })).status).toBe(401);
    if (child.status === 201) expect((await c.req("GET", "/v1/invoices", { key: child.json.api_key as string })).status).toBe(401);
    expect((await c.req("GET", "/v1/invoices", { key: b.key })).status).toBe(200);
  });

  it("a hacked supplier: the platform freezes, and the desk still works under its own freeze, and lifts it", async () => {
    const { c, a, open, add } = await desk();
    const r = await open({ kind: "supplier", companies: "all", ongoing: "unknown" });
    expect(r.state.companies).toHaveLength(2);
    expect((await c.req("POST", "/v1/keys", { key: a.session, body: { name: "x", scopes: ["read"] } })).json.code).toBe("platform_frozen");
    expect((await add(r.id, { kind: "fact", text: "The supplier wrote to us", state: "known", share: false })).status).toBe(200);
    expect((await add(r.id, { kind: "lift" })).json.state.platform_frozen).toBe(false);
    expect((await add(r.id, { kind: "lift" })).json.code).toBe("breach_not_frozen");
  });

  it("does not lift a freeze another case or person set", async () => {
    const { open, add } = await desk();
    const first = await open({ kind: "supplier", companies: "all", ongoing: "yes" }), second = await open({ kind: "supplier", ongoing: "yes" });
    expect(second.state.frozen.platform_freeze.note).toMatch(/^already frozen/);
    expect((await add(second.id, { kind: "lift" })).json.code).toBe("breach_not_frozen");
    expect((await add(first.id, { kind: "lift" })).status).toBe(200);
  });

  it("a preview says what it would freeze and writes nothing; practice freezes nothing and shows a customer nothing", async () => {
    const { c, a, admin, open, add } = await desk();
    const p = await admin.call("POST", "/v1/admin/breach", { ...base, kind: "device", companies: [a.id], preview: true });
    expect(p.json.plan.auto).toContain("end_sessions");
    expect((await admin.call("GET", "/v1/admin/breach")).json.items).toEqual([]);
    const r = await open({ kind: "our_device", companies: "all", ongoing: "yes", practice: true });
    expect(r.id).toBe("DR-2026-001");
    expect((await c.req("GET", "/v1/me", { key: a.session })).json.frozen).toBeNull();
    await add(r.id, { kind: "count", tenant: a.id });
    expect((await add(r.id, { kind: "show", tenant: a.id })).json.code).toBe("breach_practice");
  });

  it("refuses a whole key, an unknown key or company, a key id for another kind, and a start in the future; nothing is written", async () => {
    const { a, admin } = await desk();
    const post = (o: object) => admin.call("POST", "/v1/admin/breach", { ...base, ...o });
    expect((await post({ kind: "api_key", key_id: a.key })).status).toBe(400);
    expect((await post({ kind: "api_key", key_id: "kAAAAAAAAAAAA" })).json.code).toBe("breach_no_key");
    expect((await post({ kind: "device", key_id: "kAAAAAAAAAAAA" })).json.code).toBe("breach_key_kind");
    expect((await post({ companies: ["t-nobody"] })).json.code).toBe("breach_no_company");
    expect((await post({ since: "2027-01-01T00:00:00Z" })).json.code).toBe("breach_future");
    expect((await admin.call("GET", "/v1/admin/breach")).json.items).toEqual([]);
  });
});

describe("the record", () => {
  it("cannot be changed or deleted, and a changed line would show", async () => {
    const { c, open } = await desk();
    const r = await open({});
    await expect(c.env.sql.run("UPDATE breach_events SET body_json = '{}' WHERE case_id = ?", [r.id])).rejects.toThrow(/append-only/);
    await expect(c.env.sql.run("DELETE FROM breach_events")).rejects.toThrow(/append-only/);
    expect(r.intact).toBe(true);
    // Whoever could take the trigger away still breaks the chain.
    await c.env.sql.run("DROP TRIGGER breach_events_no_update");
    await c.env.sql.run("UPDATE breach_events SET at = '2020-01-01T00:00:00.000Z' WHERE case_id = ? AND n = 1", [r.id]);
    expect((await readCase(c.env.sql, r.id))!.intact).toBe(false);
  });

  it("seals the security log: the same rows give the same fingerprint, a row that went missing does not", async () => {
    const { c, a, open } = await desk();
    const r = await open({ kind: "device", companies: [a.id], since: "2026-11-01T00:00:00Z" });
    const seal = JSON.parse(r.state.frozen.seal_evidence.note);
    expect(seal).toMatchObject({ whole: true });
    expect(seal.rows).toBeGreaterThan(3);
    // Rows of the same moment written after the seal are not in it: it names its last row.
    const only = async () => { return sealLog(c.env.sql, seal.from, seal.to, seal.last); };
    expect((await only()).sha256).toBe(seal.sha256);
    expect(r.evidence).toBe(true);
    await c.env.sql.run("DROP TRIGGER security_log_keep");
    await c.env.sql.run("DELETE FROM security_log WHERE seq = ?", [seal.first]);
    expect((await only()).sha256).not.toBe(seal.sha256);
  });

  it("the migration makes the tables as the code does", () => {
    const sql = readFileSync("cloud/migrations/0099_breach_desk.sql", "utf8"), init = readFileSync("cloud/migrations/0001_init.sql", "utf8");
    for (const s of BREACH_SCHEMA) expect(sql).toContain(`${s};`);
    const notices = /CREATE TABLE IF NOT EXISTS breach_notices .*;/;
    expect(notices.exec(init)![0]).toBe(notices.exec(sql)![0]);
  });

  it("stays when a company is purged, by its id only; the notice goes with the company", async () => {
    const { c, a, open, add } = await desk();
    const r = await open({ kind: "device", companies: [a.id] });
    await add(r.id, { kind: "count", tenant: a.id }); await add(r.id, { kind: "show", tenant: a.id });
    const left = async () => (await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM breach_notices WHERE tenant_id = ?", [a.id]))!.n;
    expect(await left()).toBe(1);
    await c.env.sql.run("UPDATE tenants SET closed_at = '2026-01-01T00:00:00Z', purge_after = '2026-02-01' WHERE id = ?", [a.id]);
    expect(await purgeExpired(c.env.sql, c.env.blobs, c.clock.now)).toContain(a.id);
    expect(await left()).toBe(0);
    expect((await readCase(c.env.sql, r.id))!.intact).toBe(true);
  });
});

describe("counting", () => {
  it("finds the made-up books' own numbers, and says what it does not know", async () => {
    const { c, a, b, open, add } = await desk();
    await madeUpBooks(c, a.id, { suppliers: 7, invoices: 20, people: 3 });
    await madeUpBooks(c, b.id, { suppliers: 2, invoices: 5, people: 1 });
    const r = await open({ kind: "device", companies: [a.id], since: "2026-03-11T00:00:00Z" });
    const im = (await add(r.id, { kind: "count", tenant: a.id })).json.state.counted[a.id].impact;
    // Three made-up people and the owner; every second supplier has an account number.
    expect(im.groups).toMatchObject({ people: 4, suppliers: 7, accounts: 4, invoices: 20, files: 20, mail: 0 });
    expect(im).toMatchObject({ oldest: "2026-03-01", newest: "2026-03-20", invoices_in_period: 10 });
    expect(im.unknown).toEqual(expect.arrayContaining(["whether_read", "names_inside_files"]));
    expect(JSON.stringify(im)).not.toMatch(/Made-up|supplier 1|@/);
  });

  it("an engine that does not answer makes the counts unknown, never zero", async () => {
    const { c, a, open, add } = await desk();
    await madeUpBooks(c, a.id, { suppliers: 2, invoices: 2, people: 1 });
    await c.env.sql.run("CREATE TABLE IF NOT EXISTS engine_companies (tenant_id TEXT PRIMARY KEY, first_at TEXT)").catch(() => undefined);
    const cols = (await c.env.sql.all<{ name: string }>("SELECT name FROM pragma_table_info('engine_companies') WHERE \"notnull\" = 1 OR pk > 0")).map((x) => x.name);
    await c.env.sql.run(`INSERT INTO engine_companies (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`, cols.map((k) => (k === "tenant_id" ? a.id : "2026-11-01T00:00:00Z")));
    c.env.engine = () => ({ invoices: async () => { throw new Error("down"); } }) as never;
    const r = await open({ kind: "supplier", companies: [a.id] });
    const im = (await add(r.id, { kind: "count", tenant: a.id })).json.state.counted[a.id].impact;
    expect(im.groups).toMatchObject({ invoices: null, suppliers: null, payments: null, files: null });
    expect(im.unknown).toEqual(expect.arrayContaining(["engine_not_counted", "files_not_counted"]));
  });

  it("says the log is a minimum when its own limit was reached", async () => {
    const { c, a, open, add } = await desk();
    for (let i = 0; i < 40; i++) await recordSecurityEvent(c.env.sql, { kind: "data.access", tenant: a.id, actor: "u-1", ip: "192.0.2.9", route: "GET /v1/invoices", status: 200 }, c.clock.now);
    const r = await open({ kind: "device", companies: [a.id], since: "2026-11-01T00:00:00Z" });
    const im = (await add(r.id, { kind: "count", tenant: a.id })).json.state.counted[a.id].impact;
    expect(im.log.reads).toBe(30);
    expect(im.unknown).toContain("log_partial");
  });
});

describe("deciding and telling", () => {
  it("Purser's own data: 72 hours from being sure, a decision not to report is kept with its reason, and only at an unlikely risk", async () => {
    const { c, open, add } = await desk();
    const r = await open({ own_data: true });
    expect(r.clocks.find((x: { id: string }) => x.id === "supervisor")).toMatchObject({ state: "waiting", due: null, safe_due: "2026-11-11T12:00:00.000Z" });
    later(c, 2);
    const s = await add(r.id, { kind: "aware", certain: "yes", since: c.clock.now.toISOString(), reason: "The list was on a public page" });
    expect(s.json.clocks.find((x: { id: string }) => x.id === "supervisor").due).toBe("2026-11-11T14:00:00.000Z");
    expect(s.json.next.code).toBe("decide_supervisor");
    const not = { kind: "decision", about: "supervisor", report: false, reason: "Only addresses that were public already" };
    expect((await add(r.id, { ...not, risk: "risk" })).json.code).toBe("breach_must_report");
    const d = await add(r.id, { ...not, risk: "unlikely" });
    expect(d.json.state.supervisor.decision).toMatchObject({ report: false, reason: not.reason, by: "desk-2026q4" });
    expect(d.json.clocks.find((x: { id: string }) => x.id === "supervisor").state).toBe("decided_no");
    expect((await add(r.id, { kind: "decision", about: "people", report: false, risk: "high", reason: "It seems fine to me" })).json.code).toBe("breach_high_risk");
  });

  it("refuses words with personal data or a key, a moment to come, a report without its number, and closing with an open end", async () => {
    const { a, b, open, add } = await desk();
    const r = await open({ kind: "device", companies: [a.id], own_data: true, ongoing: "unknown" });
    const fact = (text: string, share = false) => add(r.id, { kind: "fact", text, state: "known", share });
    for (const t of ["mail from j.doe@example.com", "account NL91 ABNA 0417 1643 00", "call +31 6 1234 5678", `it was ${a.key}`]) expect((await fact(t)).json.code, t).toBe("breach_personal_data");
    expect((await add(r.id, { kind: "stopped", when: "2027-01-01T00:00:00Z" })).json.code).toBe("breach_future");
    expect((await add(r.id, { kind: "told", who: "supervisor", tenant: null, when: "2026-11-08T11:00:00Z", how: "form", ref: null })).json.code).toBe("breach_no_ref");
    expect((await add(r.id, { kind: "told", who: "company", tenant: null, when: "2026-11-08T11:00:00Z", how: "mail", ref: null })).json.code).toBe("breach_who");
    for (const k of ["count", "show"]) expect((await add(r.id, { kind: k, tenant: b.id })).json.code).toBe("breach_not_touched");
    expect((await add(r.id, { kind: "show", tenant: a.id })).json.code).toBe("breach_not_counted");
    // A shared note goes to every touched customer: it may name none.
    expect((await fact("The key of birch leaked", true)).json.code).toBe("breach_names_company");
    expect((await fact("The key of birch leaked", false)).status).toBe(200);
    const shut = await add(r.id, { kind: "closed", reason: "I would like to be done" });
    expect(shut.json.code).toBe("breach_open_ends");
    expect(shut.json.error).toMatch(/company_not_told.*supervisor_open.*not_stopped/);
  });

  it("no decision about reporting for a customer's data: that is the customer's", async () => {
    const { a, open, add } = await desk();
    const r = await open({ kind: "device", companies: [a.id] });
    expect((await add(r.id, { kind: "decision", about: "supervisor", report: true, risk: "risk", reason: "They should report this" })).json.code).toBe("breach_not_ours");
  });

  it("walks a case to its end one step at a time, then refuses more until it is opened again", async () => {
    const { a, open, add } = await desk();
    const now = "2026-11-08T12:00:00Z";
    let r = await open({ kind: "device", companies: [a.id], own_data: true });
    const id = r.id, seen: string[] = [];
    const DO: Record<string, object> = {
      count: { kind: "count", tenant: a.id }, aware: { kind: "aware", certain: "yes", since: now, reason: "The laptop was open and unlocked" },
      tell_company: { kind: "told", who: "company", tenant: a.id, when: now, how: "mail", ref: null },
      decide_supervisor: { kind: "decision", about: "supervisor", report: true, risk: "risk", reason: "Names were readable on it" }, file_supervisor: { kind: "told", who: "supervisor", tenant: null, when: now, how: "form", ref: "AP-made-up" },
      decide_people: { kind: "decision", about: "people", report: true, risk: "high", reason: "They can be sent false invoices" }, tell_people: { kind: "told", who: "people", tenant: null, when: now, how: "mail", ref: null },
      close: { kind: "closed", reason: "Laptops now lock after a minute" },
    };
    while (r.next.code !== "none" && seen.length < 20) { seen.push(r.next.code); const x = await add(id, DO[r.next.code] ?? { kind: "done", action: r.next.action }); expect(x.status, `${r.next.code} ${JSON.stringify(x.json)}`).toBe(200); r = x.json; }
    // The company is new, so its own passkey counts as one added in the period: the desk asks about it.
    expect(seen).toEqual(["manual", "count", "manual", "aware", "tell_company", "decide_supervisor", "file_supervisor", "decide_people", "tell_people", "close"]);
    expect((await add(id, { kind: "own_data" })).json.code).toBe("breach_closed");
    expect((await add(id, { kind: "reopened", reason: "A second laptop turned up" })).status).toBe(200);
  });
});

describe("what a company sees", () => {
  it("nothing until the owner shows it; then its own numbers, and the other company nothing", async () => {
    const { c, a, b, open, add } = await desk();
    await madeUpBooks(c, a.id, { suppliers: 7, invoices: 20, people: 3 });
    const r = await open({ kind: "supplier", companies: [a.id, b.id] });
    await add(r.id, { kind: "count", tenant: a.id });
    const see = (key: string) => c.req("GET", "/v1/incident", { key });
    expect((await see(a.session)).json.items).toEqual([]);
    expect((await c.req("GET", "/v1/me", { key: a.session })).json.incident).toBe(false);
    expect((await add(r.id, { kind: "show", tenant: a.id })).status).toBe(200);
    const mine = await see(a.session), items = mine.json.items as { case_id: string; words: { en: { data: string[] } } }[];
    expect(items).toHaveLength(1);
    expect(items[0]!.words.en.data.join()).toContain("Invoices: number, date, amount, supplier: 20");
    expect((await c.req("GET", "/v1/me", { key: a.session })).json.incident).toBe(true);
    // Birch is in the same case and was not shown anything: it sees nothing, by list or by the reference.
    expect((await see(b.session)).json.items).toEqual([]);
    expect((await c.req("GET", "/v1/me", { key: b.session })).json.incident).toBe(false);
    expect((await c.req("GET", `/v1/incident/${r.id}/register.csv`, { key: b.session })).status).toBe(404);
    // Nor does the notice of one tell that there is another.
    expect(JSON.stringify(mine.json)).not.toMatch(/birch/i);
    const csv = await c.req("GET", `/v1/incident/${r.id}/register.csv?lang=nl`, { key: a.session });
    expect(await csv.res.text()).toMatch(/Wat is er gebeurd,.*\r\n[\s\S]*\[VUL IN: wat u deed\]/);
  });

  /** One case with both companies in it, counted at the first. */
  const counted = async () => { const d = await desk(), r = await d.open({ kind: "supplier", companies: [d.a.id, d.b.id] }); await d.add(r.id, { kind: "lift" }); await d.add(r.id, { kind: "count", tenant: d.a.id }); return { ...d, id: r.id as string }; };
  type Kept = { source: string; purser_ref: string; aware_at: string; due_at: string; lines: { kind: string; what: string }[] };
  const kept = async (c: TestCloud, key: string) => (await c.req("GET", "/v1/incidents", { key })).json.items as Kept[];
  const notice = (c: TestCloud, over: object = {}) => ({ confirm_name: "alder test company", reference: "BR-2026-001", aware_at: c.clock.now.toISOString(), what: "The supplier wrote that files were taken.", ...over });

  it("one record and one clock: what is shown stands in Records under the case's number, and an e-mail about it adds a line there", async () => {
    const { c, a, b, admin, open, add, id } = await counted();
    expect((await add(id, { kind: "show", tenant: a.id })).status).toBe(200);
    const first = c.clock.now.toISOString(), [i] = await kept(c, a.session);
    expect(i).toMatchObject({ source: "purser", purser_ref: id, aware_at: first, lines: [{ kind: "opened", what: expect.stringContaining("gehackt") }] });
    expect((await c.req("GET", "/v1/incidents?running=1", { key: a.session })).json.running).toHaveLength(1);
    expect(await kept(c, b.session)).toEqual([]);
    later(c, 5);
    // Told twice is one record: the notice by e-mail goes in the same entry, and its hours do not start again.
    const twice = await admin.call("POST", `/v1/admin/tenants/${a.id}/breach-notice`, notice(c));
    expect([twice.status, twice.json.code]).toEqual([409, "already_told"]);
    const incident = /inc_[A-Za-z0-9]+/.exec(twice.json.error as string)![0];
    const mails: string[] = [];
    c.env.alerts = { email: { send: async (m: { text: string }) => { mails.push(m.text); return { ok: true }; } } } as never;
    await c.env.sql.run("UPDATE users SET email = 'owner@alder.example' WHERE id = ?", [a.owner]);
    const more = await admin.call("POST", `/v1/admin/tenants/${a.id}/breach-notice`, notice(c, { incident }));
    expect([more.status, more.json.due_at], JSON.stringify(more.json)).toEqual([201, i!.due_at]);
    expect(mails[0]).toMatch(/does not start them again/);
    // An entry of one case takes no notice of another.
    const second = await open({ kind: "unknown", companies: [a.id] });
    expect((await admin.call("POST", `/v1/admin/tenants/${a.id}/breach-notice`, notice(c, { incident, reference: second.id }))).json.code).toBe("other_case");
    // The case knows who was told, and showing a newer version adds a line too.
    expect((await admin.call("GET", `/v1/admin/breach/${id}`)).json.state.told[a.id]).toMatchObject({ how: "mail" });
    expect((await add(id, { kind: "show", tenant: a.id })).status).toBe(200);
    const now = await kept(c, await signIn(c, "alder", a.ownerPasskey));
    expect(now).toHaveLength(1);
    expect(now[0]!.due_at).toBe(i!.due_at);
    expect(now[0]!.lines.map((l) => l.kind)).toEqual(["opened", "added", "added"]);
  });

  it("told by e-mail first, then shown: still one record; the page about a leak never says there is none", async () => {
    const { c, a, admin, add, id } = await counted();
    expect((await admin.call("POST", `/v1/admin/tenants/${a.id}/breach-notice`, notice(c))).status).toBe(201);
    // Nobody got an e-mail (no mail service here), so the case does not say that the company was told.
    expect((await admin.call("GET", `/v1/admin/breach/${id}`)).json.state.told[a.id]).toBeUndefined();
    expect((await c.req("GET", "/v1/me", { key: a.session })).json.incident).toBe(true);
    expect((await c.req("GET", "/v1/incident", { key: a.session })).json).toEqual({ items: [], in_records: [{ reference: id, at: c.clock.now.toISOString() }] });
    await add(id, { kind: "show", tenant: a.id });
    expect((await c.req("GET", "/v1/incident", { key: a.session })).json).toMatchObject({ items: [{ case_id: id }], in_records: [] });
    expect((await kept(c, a.session)).map((x) => x.lines.length)).toEqual([2]);
  });

  it("refuses a notice under a number of its own while the company is in a case, a case that is not there, one without this company, and a closed one", async () => {
    const { c, a, admin, open, add, id } = await counted();
    const send = async (o: object) => { const r = await admin.call("POST", `/v1/admin/tenants/${a.id}/breach-notice`, notice(c, o)); return [r.status, r.json.code]; };
    expect(await send({ reference: "INC-2026-001" })).toEqual([409, "use_case"]);
    expect(await send({ reference: "BR-2026-900" })).toEqual([404, "no_case"]);
    const other = await open({ kind: "unknown" });
    expect(await send({ reference: other.id })).toEqual([404, "no_case"]);
    expect(await send({ reference: "DR-2026-001" })).toEqual([400, "bad_request"]);
    await add(id, { kind: "no_breach", reason: "The supplier holds none of it" });
    expect((await add(id, { kind: "closed", reason: "It was never a leak" })).status).toBe(200);
    expect(await send({})).toEqual([409, "case_closed"]);
    expect(await kept(c, a.session)).toEqual([]);
    // No open case holds this company now: a number from the incident record is fine again.
    expect(await send({ reference: "INC-2026-001" })).toEqual([201, undefined]);
  });

  it("a key is refused, and so is a person who is not the owner, CFO or accountant", async () => {
    const { c, a } = await desk();
    expect((await c.req("GET", "/v1/incident", { key: a.key })).json.code).toBe("incident_person_only");
    const viewer = await addPerson(c, "alder", a.session, "viewer");
    for (const p of ["/v1/incident", "/v1/incident/BR-2026-001/register.csv"]) expect((await c.req("GET", p, { key: viewer.session })).json.code).toBe("incident_role");
  });

  it("the drafts for one company hold no other company's name and are marked as drafts", async () => {
    const { a, b, admin, open, add } = await desk();
    const r = await open({ kind: "supplier", companies: [a.id, b.id] });
    await add(r.id, { kind: "count", tenant: a.id });
    const p = await admin.call("GET", `/v1/admin/breach/${r.id}/papers?tenant=${a.id}`);
    expect(p.json.draft).toBe(true);
    expect(p.json.nl.customer.text).toContain("alder test company");
    expect(JSON.stringify(p.json)).not.toMatch(/birch/i);
    // The customer decides about its own report: no hours of ours are promised anywhere.
    // Its own id stands in the answer too, and is drawn at random: a 48 in it is no promise.
    expect(JSON.stringify(p.json)).toContain(a.id);
    expect(JSON.stringify(p.json).replaceAll(a.id, "")).not.toMatch(/48/);
    expect((await admin.call("GET", `/v1/admin/breach/${r.id}/papers`)).json.code).toBe("breach_not_ours");
  });
});
