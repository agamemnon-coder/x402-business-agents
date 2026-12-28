// What one person loosens in the payment rules waits a day, or for a second person (src/policy/loosenWait.ts). The wait
// is in the terms the CFO signs, so another waiting time is another hash; signed by one person alone the old rule holds
// until then. First in the engine itself, then through the Cloud's routes, with an invoice that the old limit still holds.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startDue } from "../cloud/src/looseningWait.js";
import { useDocStore } from "../src/ap/docStore.js";
import { openDb } from "../src/db/open.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { standInBank } from "../src/engine/standInBank.js";
import { executePolicyChange, proposePolicyChange } from "../src/executors/policyChange.js";
import { termsHash } from "../src/lib/terms.js";
import { secondPersonChallengeOf } from "../src/lib/challengeDomain.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { addPasskey, addPerson, cloudAssertion, ORIGIN, RP, signIn, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const HOUR = 3_600_000;
/** A day after `d`, as the terms write it. */
const day = (d: Date) => new Date(d.getTime() + 24 * HOUR).toISOString().replace(/\.\d{3}Z$/, "Z");
const KEY = "approval.four_eyes_eur"; // "" asks nobody for a second approver, so clearing it loosens

async function world(others: string[] | "fails" = ["u_carla", "u_olaf"], keysFor = 48) {
  const db = openDb(":memory:");
  const kept = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, b) => { kept.set(sha, Buffer.from(b)); return sha; }, get: (p) => kept.get(p)! });
  // The executors read the machine's own clock: the date is held, and moved here.
  const clock = { get now() { return new Date(); }, set now(d: Date) { vi.setSystemTime(d); } };
  /** `fresh`: who decides here for less than a day, as the Cloud says (cloud/src/deciders.ts decidedBefore). */
  const who = { others, fresh: [] as string[] };
  let text: string | null = null;
  const bank = standInBank({ load: () => text, save: (t: string) => { text = t; } });
  const host = new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, rp: { rpId: RP, origin: ORIGIN }, company: { name: "Wait Co", lang: "en" }, vault: null, feed: null, now: () => clock.now,
    others: async (p) => { if (who.others === "fails") throw new Error("no database"); return who.others.filter((x) => x !== p); },
    decidesLong: async (p) => !who.fresh.includes(p) });
  const keys: Record<string, FakeAuthenticator> = {};
  for (const [label, person] of [["Carla CFO", "u_carla"], ["Olaf Owner", "u_olaf"]] as const) {
    keys[label] = new FakeAuthenticator();
    const start = await host.passkeyStart(undefined, label === "Carla CFO" ? undefined : { person });
    const done = await host.passkeyFinish({ code: start.code, credential: keys[label]!.register({ challenge: start.challenge, origin: ORIGIN, rpId: RP }), label, person, ...(label === "Carla CFO" ? {} : { cosigned: { by: "u_carla", at: clock.now.toISOString() } }) } as never);
    if (!done.ok) throw new Error(done.reason);
  }
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, '5000.00', '2026-11-01') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(KEY);
  clock.now = new Date(clock.now.getTime() + keysFor * HOUR); // past any wait of the second passkey
  let n = 0;
  const approve = (label: string, p: { id: string; terms_sha256: string; challenge: string }) => host.approve({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: keys[label]!.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++n }) });
  const value = () => (db.prepare("SELECT value FROM settings WHERE key = ?").get(KEY) as { value: string }).value;
  const ask = async (by: "Carla CFO" | "Olaf Owner" = "Carla CFO", to = "") => {
    const out = await host.changeSecurity([{ key: KEY, to }], { by, byId: by === "Carla CFO" ? "u_carla" : "u_olaf", freshPasskey: true });
    if (!out.ok || !out.proposal) throw new Error(JSON.stringify(out));
    return out.proposal;
  };
  const status = (id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
  const second = { by: "Olaf Owner", by_id: "u_olaf", credential_id: "cred", assertion: { authenticatorData: "a", clientDataJSON: "c", signature: "s" } };
  return { db, host, clock, who, approve, value, ask, status, second };
}

describe("in the engine", () => {
  beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); });
  beforeEach(() => { vi.setSystemTime(new Date("2026-11-08T12:00:00Z")); });
  afterAll(() => { vi.useRealTimers(); });

  it("signed by the one who asked: the old rule holds for a day, then it starts by itself", async () => {
    const w = await world(), p = await w.ask(), starts = day(w.clock.now);
    const out = await w.approve("Carla CFO", p);
    expect(out.status, out.message).toBe("approved");
    expect(out.message).toContain(`starts on ${starts.slice(0, 16).replace("T", " ")} UTC, or when another owner or CFO confirms it`);
    expect(out.cooldown_until).toBe(starts);
    expect(w.value()).toBe("5000.00");
    // The executor itself refuses, whoever calls it.
    await expect((async () => executePolicyChange(w.db, p.id, w.clock.now))()).rejects.toThrow(/one person signed it: it starts at/);
    expect([w.value(), w.status(p.id)]).toEqual(["5000.00", "APPROVED"]);
    w.clock.now = new Date(w.clock.now.getTime() + 23 * HOUR);
    expect(await w.host.retry(p.id)).toMatchObject({ status: "nothing_to_retry", again_at: starts });
    expect(w.value()).toBe("5000.00");
    w.clock.now = new Date(w.clock.now.getTime() + 2 * HOUR);
    await w.host.retry(p.id);
    expect([w.value(), w.status(p.id)]).toEqual(["", "EXECUTED"]);
  });

  it("the waiting time is in the signed terms: another one is another hash, and a change in the database is refused", async () => {
    const w = await world(), p = await w.ask();
    const terms = JSON.parse((w.db.prepare("SELECT terms_json AS t FROM proposals WHERE proposal_id = ?").get(p.id) as { t: string }).t) as { wait: { not_before: string; asked_by_id: string } };
    expect(terms.wait).toMatchObject({ not_before: day(w.clock.now), asked_by_id: "u_carla" });
    const sooner = { ...terms, wait: { ...terms.wait, not_before: day(new Date(w.clock.now.getTime() - 24 * HOUR)) } };
    expect(termsHash(sooner as never)).not.toBe(p.terms_sha256);
    await w.approve("Carla CFO", p);
    try { w.db.prepare("UPDATE proposals SET terms_json = ? WHERE proposal_id = ?").run(JSON.stringify(sooner), p.id); } catch { /* the ledger's own trigger refuses the write */ }
    await w.host.retry(p.id).catch(() => undefined);
    expect(w.value()).toBe("5000.00");
  });

  it("asked by one and signed by the other, two people looked: at once", async () => {
    const w = await world(), p = await w.ask("Olaf Owner");
    const out = await w.approve("Carla CFO", p);
    expect([out.status, out.cooldown_until, w.value()], out.message).toEqual(["approved", undefined, ""]);
  });

  it("asked by an account of less than a day, or signed with a key of less than a day: one person, so it waits", async () => {
    const w = await world();
    w.who.fresh = ["u_olaf"];
    const p = await w.ask("Olaf Owner"), out = await w.approve("Carla CFO", p);
    expect([out.status, out.cooldown_until !== undefined, w.value()], out.message).toEqual(["approved", true, "5000.00"]);
    await expect((async () => executePolicyChange(w.db, p.id, w.clock.now))()).rejects.toThrow(/one person signed it: it starts at/);
    w.clock.now = new Date(w.clock.now.getTime() + 25 * HOUR);
    await w.host.retry(p.id);
    expect(w.value()).toBe("");
    // The other way round: the asker was here long, the signing key was made an hour ago.
    const v = await world(undefined, 1), q = await v.ask("Olaf Owner"), said = await v.approve("Carla CFO", q);
    expect([said.status, said.cooldown_until !== undefined, v.value()], said.message).toEqual(["approved", true, "5000.00"]);
  });

  it("where segregation of duties asks for two people, a fresh account that asks is not the other one either", async () => {
    const w = await world();
    w.db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('approval.policy_sod_eur', '0.00', '2026-11-01') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
    const waitOf = (id: string) => (JSON.parse((w.db.prepare("SELECT terms_json AS t FROM proposals WHERE proposal_id = ?").get(id) as { t: string }).t) as { wait?: object }).wait;
    expect(waitOf((await w.ask("Olaf Owner")).id)).toBeUndefined();
    w.who.fresh = ["u_olaf"];
    const p = await w.ask("Olaf Owner", "9000.00");
    expect(waitOf(p.id)).toMatchObject({ not_before: day(w.clock.now) });
    expect(waitOf(p.id)).not.toHaveProperty("asked_by");
    await w.approve("Carla CFO", p);
    expect(w.value()).toBe("5000.00");
  });

  it("confirmed by a second person it starts now; by the signer, by name or by account, or over other terms: refused", async () => {
    const w = await world(), p = await w.ask();
    const b = { ...w.second, proposal_id: p.id, terms_sha256: p.terms_sha256 };
    expect(await w.host.policyWaitConfirm(b)).toMatchObject({ ok: false }); // not signed yet
    await w.approve("Carla CFO", p);
    expect(await w.host.policyWaitConfirm({ ...b, by_id: "u_carla" })).toMatchObject({ ok: false, reason: expect.stringMatching(/signed this yourself/) });
    expect(await w.host.policyWaitConfirm({ ...b, by: "Carla CFO (Finance)", by_id: "u_carla2" })).toMatchObject({ ok: false, reason: expect.stringMatching(/signed this yourself/) });
    expect(await w.host.policyWaitConfirm({ ...b, terms_sha256: "0".repeat(64) })).toMatchObject({ ok: false });
    await w.host.retry(p.id);
    expect(w.value()).toBe("5000.00");
    expect((await w.host.policyWaits()).map((x) => [x.proposal_id, x.signed_by_id])).toEqual([[p.id, "u_carla"]]);
    expect(await w.host.policyWaitConfirm(b)).toEqual({ ok: true });
    await w.host.retry(p.id);
    expect([w.value(), w.status(p.id), await w.host.policyWaits()]).toEqual(["", "EXECUTED", []]);
  });

  it("signed with an approval passkey of less than a day: nobody starts it sooner, whoever they are; it waits its day", async () => {
    const w = await world(undefined, 1), p = await w.ask();
    await w.approve("Carla CFO", p);
    expect(await w.host.policyWaitConfirm({ ...w.second, proposal_id: p.id, terms_sha256: p.terms_sha256 })).toMatchObject({ ok: false, reason: expect.stringMatching(/here for less than a day/) });
    await w.host.retry(p.id);
    expect(w.value()).toBe("5000.00");
    expect((await w.host.policyWaits()).map((x) => x.signer_new)).toEqual([true]);
    w.clock.now = new Date(w.clock.now.getTime() + 25 * HOUR);
    await w.host.retry(p.id);
    expect(w.value()).toBe("");
  });

  it("stopped while it waits: it never runs, not a day later either", async () => {
    const w = await world(), p = await w.ask();
    await w.approve("Carla CFO", p);
    expect(await w.host.policyWaitStop({ proposal_id: p.id, by: "Olaf Owner", by_id: "u_olaf" })).toEqual({ ok: true });
    expect(await w.host.policyWaitStop({ proposal_id: p.id, by: "Olaf Owner", by_id: "u_olaf" })).toMatchObject({ ok: false });
    expect(await w.host.policyWaitConfirm({ ...w.second, proposal_id: p.id, terms_sha256: p.terms_sha256 })).toMatchObject({ ok: false });
    w.clock.now = new Date(w.clock.now.getTime() + 30 * HOUR);
    await w.host.retry(p.id);
    expect(w.value()).toBe("5000.00");
  });

  it("a tightening starts at once; so does everything when nobody else decides", async () => {
    const w = await world();
    const out = await w.host.changeSecurity([{ key: KEY, to: "1000.00" }], { by: "Carla CFO", byId: "u_carla", freshPasskey: false });
    expect(out).toMatchObject({ ok: true, proposal: null });
    expect(w.value()).toBe("1000.00");
    w.who.others = [];
    const p = await w.ask();
    expect((await w.approve("Carla CFO", p)).cooldown_until).toBeUndefined();
    expect(w.value()).toBe("");
  });

  it("lifting the emergency stop does not wait", async () => {
    const w = await world();
    w.db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('freeze', 'on', '2026-11-01') ON CONFLICT(key) DO UPDATE SET value = 'on'").run();
    const out = await w.host.emergencyStop(false, "Olaf Owner", "u_olaf");
    if (!out.ok) throw new Error(out.reason);
    const done = await w.approve("Carla CFO", out.proposal);
    expect([done.status, done.cooldown_until]).toEqual(["approved", undefined]);
    expect((w.db.prepare("SELECT value FROM settings WHERE key = 'freeze'").get() as { value: string }).value).toBe("off");
  });

  it("a loosening an agent filed without a wait is not signed while others could look, nor when nobody can say who they are", async () => {
    const w = await world();
    const file = () => { const p = proposePolicyChange(w.db, { changes: [{ key: KEY, to: "" }], reason: "an agent asks" }, "claude", w.clock.now); return w.host.proposal(p.proposal_id); };
    const p = (await file())!;
    expect(await w.approve("Carla CFO", p)).toMatchObject({ status: "refused", message: expect.stringMatching(/without a waiting time/) });
    w.who.others = "fails";
    expect((await w.approve("Carla CFO", p)).status).toBe("refused");
    expect([w.value(), w.status(p.id)]).toEqual(["5000.00", "PENDING_APPROVAL"]);
  });

  it("not signed within ten minutes, it is asked for again, though its terms run on", async () => {
    const w = await world(), p = await w.ask();
    w.clock.now = new Date(w.clock.now.getTime() + 11 * 60_000);
    expect((await w.approve("Carla CFO", p)).status).not.toBe("approved");
    expect([w.value(), w.status(p.id)]).toEqual(["5000.00", "EXPIRED"]);
  });
});

describe("through the Cloud", () => {
  let c: TestCloud, A: TestTenant, bea: TestPerson, phone: FakeAuthenticator, n = 0;
  beforeEach(async () => {
    c = testCloud({ engine: true });
    // The engine reads the machine's clock, the Cloud the test's: one moment here, as in production.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(c.clock.now);
    A = await c.tenant("northwind");
    await c.req("POST", "/v1/company", { key: A.session, body: { language: "en" } });
    phone = new FakeAuthenticator();
    const st = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
    const fin = await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: st.json.code, credential: phone.register({ challenge: st.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
    if (fin.status !== 200) throw new Error(JSON.stringify(fin.json));
    bea = await addPerson(c, "northwind", A.session, "owner", "Bea Owner");
    await aDay();
  }, 60_000);
  const aDay = async () => {
    c.clock.now = new Date(c.clock.now.getTime() + 25 * HOUR);
    vi.setSystemTime(c.clock.now);
    A.session = await signIn(c, "northwind", A.ownerPasskey);
    bea.session = await signIn(c, "northwind", bea.passkey);
  };
  afterEach(() => { vi.useRealTimers(); c.close(); });

  const four = async (key: string) => ((await c.req("GET", "/v1/engine/policy/security", { key })).json.groups as { settings: { key: string; value: string }[] }[]).flatMap((g) => g.settings).find((s) => s.key === KEY)!.value;
  const sign = async (session: string, id: string, p: { terms_sha256: string; challenge: string }) => c.req("POST", `/v1/engine/proposals/${id}/approve`, { key: session, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++n }) } });
  const loosen = async () => {
    expect((await c.req("POST", "/v1/engine/policy/security", { key: A.session, body: { changes: [{ key: KEY, to: "100.00" }] } })).status).toBe(200);
    const r = await c.req("POST", "/v1/engine/policy/security", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { changes: [{ key: KEY, to: "" }] } });
    const p = r.json.proposal as { id: string; terms_sha256: string; challenge: string };
    const s = await sign(A.session, p.id, p);
    expect(s.json, JSON.stringify(s.json)).toMatchObject({ status: "approved" });
    return p.id;
  };
  interface Item { id: string; kind: string; statement: string; mine: boolean; can_confirm: boolean; why_not: string | null }
  const items = async (key: string) => (await c.req("GET", "/v1/waiting", { key })).json.items as Item[];

  it("the old limit still refuses the payment; a colleague's passkey starts the new one; nobody else's does", async () => {
    const id = await loosen();
    expect(await four(A.session)).toBe("100.00");
    // An invoice above the old limit, signed by one person: it still waits for the second approver.
    expect((await c.req("POST", "/v1/engine/documents", { key: A.session, body: { filename: "b.pdf", mime: "application/pdf", base64: (await pdfOf(EN)).toString("base64") } })).status).toBe(200);
    const pay = (await c.req("POST", "/v1/engine/invoices/AP-0001/pay", { key: A.session })).json.proposal as { id: string; terms_sha256: string; challenge: string };
    await sign(A.session, pay.id, pay);
    expect(((await c.req("GET", `/v1/engine/proposals/${pay.id}`, { key: A.session })).json.proposal as { status: string }).status).toBe("PENDING_APPROVAL");

    const [mine] = await items(A.session), [i] = await items(bea.session);
    expect([mine!.id, mine!.kind, mine!.mine, mine!.can_confirm, i!.can_confirm]).toEqual([id, "rule", true, false, true]);
    const confirm = async (session: string, p: TestPerson["passkey"], statement = i!.statement) => c.req("POST", `/v1/waiting/${id}/confirm`, { key: session, body: { credential_id: p.credential_id, assertion: cloudAssertion(p, await secondPersonChallengeOf(statement)) } });
    expect((await confirm(A.session, A.ownerPasskey)).json.code).toBe("own_change");
    expect((await confirm(A.key, bea.passkey)).status).toBe(403);
    expect((await confirm(bea.session, bea.passkey, `${i!.statement}x`)).status).toBe(401);
    const B = await c.tenant("othercorp"), beth = await addPerson(c, "othercorp", B.session, "owner", "Beth Other");
    expect((await confirm(beth.session, beth.passkey)).status).toBe(404);
    expect((await c.req("POST", `/v1/waiting/${id}/stop`, { key: beth.session })).status).toBe(404);
    expect(await four(A.session)).toBe("100.00");

    const ok = await confirm(bea.session, bea.passkey);
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect(await four(A.session)).toBe("");
    expect(await items(bea.session)).toEqual([]);
    const kinds = ((await c.req("GET", "/v1/security/events?limit=100", { key: A.session })).json.items as { kind: string }[]).map((e) => e.kind);
    expect(kinds).toEqual(expect.arrayContaining(["policy.waits", "security.loosening_confirmed"]));
    expect(kinds).not.toContain("policy.signed");
  }, 120_000);

  it("an owner added since starts no rule, and can stop it; the CFO is told by e-mail", async () => {
    const cfo = await addPerson(c, "northwind", A.session, "cfo", "Cleo CFO");
    // With a CFO in the company the CFO signs, so she is taken for someone invited who has no passkey yet.
    await c.env.sql.run("DELETE FROM credentials WHERE tenant_id = ? AND user_id = ?", [A.id, cfo.id]);
    await c.env.sql.run("UPDATE users SET email = 'cleo@example.test' WHERE tenant_id = ? AND id = ?", [A.id, cfo.id]);
    const sent: { to: string; text: string }[] = [];
    c.env.alerts = { email: { send: async (m: { to: string; text: string }) => { sent.push(m); return { ok: true, status: 200 }; } } } as never;
    const nina = await addPerson(c, "northwind", A.session, "owner", "Nina New"), id = await loosen();
    expect(sent.filter((m) => m.to === "cleo@example.test" && m.text.includes("makes a payment rule less strict"))).toHaveLength(1);
    const [i] = await items(nina.session);
    expect(i).toMatchObject({ id, can_confirm: false, why_not: "too_new" });
    const r = await c.req("POST", `/v1/waiting/${id}/confirm`, { key: nina.session, body: { credential_id: nina.passkey.credential_id, assertion: cloudAssertion(nina.passkey, await secondPersonChallengeOf(i!.statement)) } });
    expect([r.status, r.json.code]).toEqual([409, "too_new"]);
    expect(await four(A.session)).toBe("100.00");
    expect((await c.req("POST", `/v1/waiting/${id}/stop`, { key: nina.session })).status).toBe(200);
  }, 120_000);

  it("the other way round: the signer's account just got a new passkey, so a colleague of years starts no rule sooner either", async () => {
    const mine = await addPasskey(c, "northwind", A.session, A.owner), id = await loosen();
    const refusedToBea = async () => {
      const i = (await items(bea.session)).find((x) => x.id === id)!;
      expect(i).toMatchObject({ can_confirm: false, why_not: "asker_new" });
      const r = await c.req("POST", `/v1/waiting/${id}/confirm`, { key: bea.session, body: { credential_id: bea.passkey.credential_id, assertion: cloudAssertion(bea.passkey, await secondPersonChallengeOf(i.statement)) } });
      expect([r.status, r.json.code], JSON.stringify(r.json)).toEqual([409, "asker_new"]);
      expect(await four(A.session)).toBe("100.00");
    };
    await refusedToBea();
    expect((await c.req("DELETE", `/v1/users/${A.owner}/passkeys/${mine.credential_id}`, { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey) })).status).toBe(200);
    A.session = await signIn(c, "northwind", A.ownerPasskey);
    await refusedToBea();
  }, 120_000);

  it("nor when the approval passkey that signed is new, or the signer was just added", async () => {
    const id = await loosen(), kept = c.env.engine!;
    c.env.engine = (t) => { const e = kept(t); return new Proxy(e, { get: (o, k) => k === "policyWaits" ? async () => (await o.policyWaits()).map((w) => ({ ...w, signer_new: true })) : Reflect.get(o, k) as unknown }); };
    expect((await items(bea.session))[0]).toMatchObject({ id, can_confirm: false, why_not: "asker_new" });
    c.env.engine = kept;
    expect((await items(bea.session))[0]).toMatchObject({ can_confirm: true });
    await c.env.sql.run("UPDATE users SET created_at = ? WHERE tenant_id = ? AND id = ?", [c.clock.now.toISOString(), A.id, A.owner]);
    expect((await items(bea.session))[0]).toMatchObject({ can_confirm: false, why_not: "asker_new" });
  }, 120_000);

  it("one person with two accounts: renaming either one, or both, starts no rule sooner", async () => {
    const mine = (await c.env.sql.first<{ n: string }>("SELECT display_name AS n FROM users WHERE tenant_id = ? AND id = ?", [A.id, A.owner]))!.n;
    const twin = await addPerson(c, "northwind", A.session, "owner", `${mine} (Finance)`);
    await aDay();
    twin.session = await signIn(c, "northwind", twin.passkey);
    const id = await loosen();
    const refused = async (p: TestPerson, code: string) => {
      const i = (await items(p.session)).find((x) => x.id === id)!;
      expect(i).toMatchObject({ can_confirm: false, why_not: code });
      const r = await c.req("POST", `/v1/waiting/${id}/confirm`, { key: p.session, body: { credential_id: p.passkey.credential_id, assertion: cloudAssertion(p.passkey, await secondPersonChallengeOf(i.statement)) } });
      expect([r.status, r.json.code], JSON.stringify(r.json)).toEqual([409, code]);
      expect(await four(A.session)).toBe("100.00");
    };
    const rename = async (key: string, display_name: string) => expect((await c.req("POST", "/v1/me/name", { key, body: { display_name } })).status).toBe(200);
    await refused(twin, "own_change");
    await rename(A.session, "Zoe Else");
    await refused(twin, "own_change"); // the name it was signed under
    await refused(bea, "asker_renamed");
    await rename(twin.session, "Yves Other");
    await refused(twin, "too_new");
  }, 120_000);

  it("signed while nobody can be told: it does not wait untold, it is closed and the old rule stays", async () => {
    await c.env.sql.exec("CREATE TRIGGER no_notice BEFORE INSERT ON security_events WHEN NEW.kind = 'policy.waits' BEGIN SELECT RAISE(ABORT, 'the disk is full'); END");
    expect((await c.req("POST", "/v1/engine/policy/security", { key: A.session, body: { changes: [{ key: KEY, to: "100.00" }] } })).status).toBe(200);
    const p = (await c.req("POST", "/v1/engine/policy/security", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { changes: [{ key: KEY, to: "" }] } })).json.proposal as { id: string; terms_sha256: string; challenge: string };
    const s = await sign(A.session, p.id, p);
    expect([s.status, s.json.code], JSON.stringify(s.json)).toEqual([503, "not_told"]);
    expect(await items(bea.session)).toEqual([]);
    await aDay();
    await c.req("POST", `/v1/engine/proposals/${p.id}/retry`, { key: A.session });
    expect(await four(A.session)).toBe("100.00");
  }, 120_000);

  it("removed first, the colleague still counts; stopped, it never starts", async () => {
    expect((await c.req("POST", `/v1/users/${bea.id}/deactivate`, { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey) })).status).toBe(200);
    const id = await loosen();
    expect(await four(A.session)).toBe("100.00");
    expect((await c.req("POST", `/v1/waiting/${id}/stop`, { key: A.session })).status).toBe(200);
    c.clock.now = new Date(c.clock.now.getTime() + 30 * HOUR);
    vi.setSystemTime(c.clock.now);
    const s = await signIn(c, "northwind", A.ownerPasskey);
    await startDue(c.env, c.clock.now);
    await c.req("POST", `/v1/engine/proposals/${id}/retry`, { key: s });
    expect(await four(s)).toBe("100.00");
    expect(await items(s)).toEqual([]);
  }, 120_000);
});
