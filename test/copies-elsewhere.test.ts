// Copies outside Purser Cloud after an erasure (cloud/src/copiesElsewhere.ts, P15-018): the list is made with the erasure
// or not at all, each place has words, what code can delete is deleted, the rest waits for the owner with a day, and the
// person or the company reads what came of it. The refusals first: a proof that names someone, a key, another company.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ADMIN_STEP_UP_ALWAYS, ADMIN_STEP_UP_HEADER } from "../cloud/src/adminPasskeys.js";
import { keepNumber } from "../cloud/src/alerts.js";
import { newAdminKey } from "../cloud/src/adminKeys.js";
import { ASKS, copiesOf, copyList, copiesToAsk, deleteAtServices, ITSELF_DAYS, KEEP_DAYS, namesSomeone, OFFSITE, OWNER_DAYS, runCopiesElsewhere, TRY_DAYS, WITNESSES, type CopyAnswer } from "../cloud/src/copiesElsewhere.js";
import { closeTenant, eraseUser, offboardTenant, purgeExpired } from "../cloud/src/privacy.js";
import { RULES } from "../cloud/src/whoGets.js";
import { softPasskey } from "../src/metal/softPasskey.js";
import { AGREEMENT_JS } from "../cloud/src/consoleAgreement.js";
import { FakeDocument, textOf, type FakeElement } from "./support/fakeDom.js";
import { addPerson, signInAssertion, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const DAY = 86_400_000, twilio = { accountSid: "ACtest", authToken: "not-a-secret", whatsappFrom: "+14155550100" };
const sid = (n: number) => `SM${String(n).padStart(32, "0")}`;
let c: TestCloud, admin: { key: string; keyUp: string; session: string; up: string };
const t0 = Date.parse("2026-11-10T09:00:00Z"), at = (days: number) => new Date(t0 + days * DAY), dayOf = (days: number) => at(days).toISOString().slice(0, 10);

beforeAll(async () => {
  c = testCloud({ engine: true });
  c.clock.now = at(0);
  const k = await newAdminKey({ id: "copies-admin", scopes: ["tenants", "recovery", "read", "try"], days: 60, now: c.clock.now });
  c.env.adminKeys = [c.env.adminKeys, k.entry].filter(Boolean).join(",");
  const pk = softPasskey(), credential_id = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url"), p = { pk, credential_id }, xy = (h: string) => Buffer.from(h.slice(2), "hex").toString("base64url");
  const reg = await c.req("POST", "/v1/admin/passkey/challenge", { key: k.key, body: { purpose: "register" } });
  await c.req("POST", "/v1/admin/passkey", { key: k.key, body: { challenge_id: reg.json.challenge_id, credential_id, x: xy(pk.key.qx), y: xy(pk.key.qy), assertion: signInAssertion(p, reg.json.challenge as string) } });
  const ch = await c.req("POST", "/v1/admin/passkey/challenge", { key: k.key, body: { purpose: "step-up" } });
  const keyUp = (await c.req("POST", "/v1/admin/step-up", { key: k.key, body: { challenge_id: ch.json.challenge_id, credential_id, assertion: signInAssertion(p, ch.json.challenge as string) } })).json.step_up as string;
  const si = await c.req("POST", "/v1/admin/signin/challenge", {});
  const s = await c.req("POST", "/v1/admin/signin", { body: { challenge_id: si.json.challenge_id, credential_id, assertion: signInAssertion(p, si.json.challenge as string) } });
  admin = { key: k.key, keyUp, session: s.json.session as string, up: s.json.step_up as string };
}, 60_000);
afterAll(() => c.close());

const lines = (a: CopyAnswer | null) => Object.fromEntries((a?.items ?? []).map((i) => [i.place, i]));
const place = { off: "Purser's sealed copy, kept elsewhere", wit: "Outside witnesses of the log" };
const sent = (t: TestTenant, n: number, channel = "whatsapp") => c.env.sql.run("INSERT INTO alert_deliveries (tenant_id, id, event_key, invoice_id, channel, target_id, target_mask, status, attempts, http_status, provider_ref, created_at, updated_at) VALUES (?, ?, ?, 'AP-1', ?, 'at_1', '+31***', 'sent', 1, 201, ?, '2026-11-09T00:00:00Z', '2026-11-09T00:00:00Z')", [t.id, `ad_${t.id}_${channel}_${n}`, `k${channel}${n}`, channel, channel === "whatsapp" ? sid(n) : `re_${n}`]);
const doneBy = (path: string, body: unknown, who: "person" | "key" = "person") => c.req("POST", path, { key: who === "person" ? admin.session : admin.key, headers: { [ADMIN_STEP_UP_HEADER]: who === "person" ? admin.up : admin.keyUp }, body });

vi.setConfig({ testTimeout: 60_000 });

describe("every place has its words", () => {
  it("each service that can get a company's data, the sealed copy and the witnesses: for a person and a company, in two languages", () => {
    expect(Object.keys(ASKS).sort()).toEqual([...Object.keys(RULES), OFFSITE, WITNESSES].sort());
    for (const [id, a] of Object.entries(ASKS)) for (const x of [a.person, a.company]) {
      for (const s of [x.ask.en, x.ask.nl]) { expect(s.length, id).toBeGreaterThan(20); expect(s, id).not.toMatch(/partner|certified|end-to-end/i); }
      expect(x.ask.en).not.toBe(x.ask.nl);
    }
    // What the owner has to do is told to the owner alone: who left reads what Purser does, never an order or a command.
    for (const [id, a] of Object.entries(ASKS)) for (const x of [a.person, a.company]) {
      expect(!!x.todo, id).toBe(x.way === "owner");
      if (!x.todo) continue;
      for (const l of ["en", "nl"] as const) { expect(x.todo[l], id).not.toBe(x.ask[l]); expect(x.ask[l], id).toMatch(/^Purser /); expect(x.ask[l], id).not.toMatch(/npm run/); }
    }
    // The bank and the sealed copy are never "nothing to do" for a company.
    for (const id of ["airwallex", OFFSITE, "anthropic"]) expect(ASKS[id]!.company.way).toBe("owner");
  });
  it("the owner's day lies inside the month of the law", () => { expect(OWNER_DAYS).toBeLessThan(28); expect(TRY_DAYS).toBeLessThan(OWNER_DAYS); });
  it("a proof that names someone is seen", () => {
    for (const s of ["mail to jan@firm.example", "account NL91ABNA0417164300", "called +31 6 1234 5678"]) expect(namesSomeone(s), s).toBe(true);
    // As people type them: small letters, dots, (at), a number without its country.
    for (const s of ["account nl91 abna 0417 1643 00", "NL91.ABNA.0417.1643.00", "mail to jan (at) firm.example", "called 06-12345678", "called 020 123 4567"]) expect(namesSomeone(s), s).toBe(true);
    for (const s of ["Ticket 48213 of 12 December 2026", "Their answer of 2026-12-12, in the folder requests/2026-07", "Their mail of 09-12-2026 14:30", "Case 00482136 closed 04 12 2026 1430"]) expect(namesSomeone(s), s).toBe(false);
  });
});

describe("Purser in Teams and Microsoft 365", () => {
  const event = (t: TestTenant, kind: string, person: string) => c.env.sql.run("INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, ?, '2026-11-08T12:00:00Z', ?, 'x', ?)", [t.id, `se_${kind}_${person}`, kind, JSON.stringify({ person })]);
  const asked = async (t: TestTenant, about: "company" | { person: string }) => (await copyList(c.env.sql, t.id, about, c.clock.now)).stmts.map((x) => x.params?.[2]).includes("microsoft");
  it("what Purser wrote there is on the list of an erasure, of the person who tied an account and of the company, also when it was ended since; and on nobody else's", async () => {
    const T = await c.tenant("copies-ms"), other = await c.tenant("copies-none"), ben = await addPerson(c, "copies-ms", T.session, "cfo", "Ben Proef"), eve = await addPerson(c, "copies-ms", T.session, "viewer", "Eve Proef");
    expect([await asked(T, "company"), await asked(T, { person: ben.id })]).toEqual([false, false]);
    await event(T, "teams.tied", ben.id);
    expect([await asked(T, "company"), await asked(T, { person: ben.id }), await asked(T, { person: eve.id }), await asked(other, "company")]).toEqual([true, true, false, false]);
    const U = await c.tenant("copies-365");
    await event(U, "m365.connected", U.owner);
    expect([await asked(U, "company"), await asked(U, { person: U.owner })]).toEqual([true, true]);
    for (const l of ["en", "nl"] as const) for (const x of [ASKS.microsoft!.person, ASKS.microsoft!.company]) expect(x.ask[l]).toMatch(/Teams/);
    expect(ASKS.microsoft!.company.ask.en).toMatch(/files/);
  });
});

describe("a person is erased", () => {
  let T: TestTenant, person: { id: string; session: string };
  beforeAll(async () => {
    T = await c.tenant("copies-person");
    person = await addPerson(c, "copies-person", T.session, "viewer", "Petra Proef");
    await c.env.sql.run("UPDATE users SET email = 'petra@proef.example' WHERE id = ?", [person.id]);
    await sent(T, 1, "email");
    await c.env.sql.run("INSERT INTO headless_push_subs (tenant_id, id, user_id, endpoint, p256dh, auth, created_at) VALUES (?, 'ps_c', ?, 'web.push.apple.com', 's', 's', '2026-11-08T12:00:00Z')", [T.id, person.id]);
  }, 60_000);

  it("refused erasure: no list is made", async () => {
    await expect(eraseUser(c.env.sql, T.id, T.owner, T.owner, c.clock.now)).rejects.toThrow(/last owner/);
    expect(await copiesOf(c.env.sql, T.id, { person: T.owner })).toBeNull();
  });

  it("the answer names each place, who asks, and by when; it is in the person's file and at an address of its own", async () => {
    const r = await c.req("POST", `/v1/users/${person.id}/erase`, { key: T.session, headers: await stepUpHeaders(c, T.session, T.ownerPasskey) });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const a = r.json.copies_elsewhere as unknown as CopyAnswer, l = lines(a);
    expect(a).toMatchObject({ about: "person", asked_on: dayOf(0) });
    expect(l.Cloudflare).toMatchObject({ way: "itself", by: dayOf(ITSELF_DAYS), done_on: null });
    expect(l.Resend).toMatchObject({ way: "itself", by: dayOf(ITSELF_DAYS) });
    expect(l[place.off]).toMatchObject({ way: "owner", by: dayOf(OWNER_DAYS) });
    expect(l["Anthropic (Claude API)"]).toMatchObject({ way: "owner", by: dayOf(OWNER_DAYS) });
    expect(l["Apple (Sign in with Apple)"]).toMatchObject({ way: "theirs", by: null });
    expect(l[place.wit]).toMatchObject({ way: "nothing" });
    // A push or sign-in service this person did not use is not in their answer.
    expect(Object.keys(l).some((k) => /Mozilla|Google/.test(k))).toBe(false);
    const file = await c.req("GET", `/v1/users/${person.id}/data?lang=nl`, { key: T.session, headers: await stepUpHeaders(c, T.session, T.ownerPasskey) });
    expect(lines(file.json.copies_elsewhere as unknown as CopyAnswer).Cloudflare!.what).toMatch(/Cloudflare kan de database terugzetten/);
    const open = await c.req("GET", `/v1/copies-elsewhere/${a.receipt}`);
    expect(open.json.items).toEqual(a.items);
    const page = await c.fetch(`https://cloud.test/v1/copies-elsewhere/${a.receipt}?lang=nl`, { headers: { accept: "text/html,application/xhtml+xml" } }), html = await page.text();
    expect(html).toContain("Je account bij Purser is gewist");
    // Without a language in the address: the browser's.
    for (const [lang, says] of [["nl-NL,nl;q=0.9", "Je account bij Purser is gewist"], ["en-GB", "Your account at Purser was erased"]] as const) expect(await (await c.fetch(`https://cloud.test/v1/copies-elsewhere/${a.receipt}`, { headers: { accept: "text/html", "accept-language": lang } })).text()).toContain(says);
    expect(page.headers.get("content-security-policy")).toMatch(/default-src 'none'/);
    for (const whole of [JSON.stringify(open.json), html]) for (const who of ["Petra", "petra@", person.id, T.id, "copies-person"]) expect(whole).not.toContain(who);
    expect((await c.req("GET", "/v1/copies-elsewhere/c000000000000000000000000")).status).toBe(404);
  });

  it("no row holds a name or an address", async () => {
    expect(JSON.stringify(await c.env.sql.all("SELECT * FROM copies_elsewhere"))).not.toMatch(/petra|proef\.example/i);
  });

  it("the owner's task: only a person of the platform closes it, with a proof that names nobody; then the answer shows it", async () => {
    for (const r of ["GET /v1/admin/copies-elsewhere", "POST /v1/admin/copies-elsewhere/{id}"]) expect(ADMIN_STEP_UP_ALWAYS.has(r)).toBe(true);
    expect((await c.req("GET", "/v1/admin/copies-elsewhere", { key: T.session })).status).toBe(401);
    const list = async () => (await c.req("GET", "/v1/admin/copies-elsewhere", { key: admin.session, headers: { [ADMIN_STEP_UP_HEADER]: admin.up } })).json.items as { id: string; place: string; company: string; person: string | null; due_on: string }[];
    const mine = (await list()).filter((x) => x.company === "copies-person"), off = mine.find((x) => x.place === place.off)!;
    expect(mine.map((x) => x.place).sort()).toEqual(["Anthropic (Claude API)", place.off]);
    expect(off).toMatchObject({ person: person.id, due_on: dayOf(OWNER_DAYS) });
    const path = `/v1/admin/copies-elsewhere/${off.id}`, ok = { outcome: "erased", proof: "Copies of before 10 November deleted, log line 4", confirmed: true };
    expect((await doneBy(path, ok, "key")).status).toBe(403);
    expect((await doneBy(path, { ...ok, proof: "asked petra@proef.example" })).json.code).toBe("proof_names_someone");
    expect((await doneBy(path, { ...ok, proof: "" })).status).toBe(400);
    expect((await doneBy(path, { ...ok, confirmed: false })).status).toBe(400);
    expect((await doneBy(path, { ...ok, outcome: "period_ended" })).status).toBe(400);
    expect((await doneBy(path, ok)).json).toMatchObject({ item: { done_on: dayOf(0), came_of_it: "Erased", proof: ok.proof } });
    // Closed once: what was recorded is not written over.
    expect((await doneBy(path, { ...ok, proof: "another story" })).status).toBe(404);
    expect(lines(await copiesOf(c.env.sql, T.id, { person: person.id }))[place.off]).toMatchObject({ came_of_it: "Erased", proof: ok.proof });
    expect((await list()).some((x) => x.id === off.id)).toBe(false);
  });

  it("the job closes on its day what went by itself, not a day sooner, and reminds the owner before a day passes", async () => {
    const pings: string[] = [], env = { sql: c.env.sql, outbound: async (_u: string, i: RequestInit) => { pings.push(String(i.body)); return new Response("", { status: 200 }); }, operatorNtfy: { url: "https://ntfy.sh/a-test-topic" } };
    const of = async () => lines(await copiesOf(c.env.sql, T.id, { person: person.id }));
    expect((await runCopiesElsewhere(env, at(1))).due).toBe(0);
    expect((await runCopiesElsewhere(env, at(OWNER_DAYS - 2))).due).toBe(1);
    expect((await runCopiesElsewhere(env, at(OWNER_DAYS - 1))).due).toBe(0);
    expect((await runCopiesElsewhere(env, at(OWNER_DAYS + 2))).due).toBe(1);
    expect(pings).toHaveLength(2);
    expect(pings.join(" ")).not.toMatch(/copies-person|u_|petra/i);
    await runCopiesElsewhere(env, at(ITSELF_DAYS));
    expect((await of()).Cloudflare!.done_on).toBeNull();
    await runCopiesElsewhere(env, at(ITSELF_DAYS + 1));
    expect((await of()).Cloudflare).toMatchObject({ done_on: dayOf(ITSELF_DAYS + 1), came_of_it: "Its period is over" });
    expect((await copiesToAsk(c.env.sql, at(OWNER_DAYS + 1))).find((x) => x.company === "copies-person")).toMatchObject({ late: true });
  });

  it("the list goes a year after its last line is done, never while one is open", async () => {
    await runCopiesElsewhere({ sql: c.env.sql }, at(800));
    expect(await copiesOf(c.env.sql, T.id, { person: person.id })).not.toBeNull();
    for (const x of (await copiesToAsk(c.env.sql, at(800))).filter((y) => y.company === "copies-person")) await c.env.sql.run("UPDATE copies_elsewhere SET done_at = ?, outcome = 'none_found', proof = 'test' WHERE id = ?", [at(800).toISOString(), x.id]);
    await runCopiesElsewhere({ sql: c.env.sql }, at(800 + KEEP_DAYS - 1));
    expect(await copiesOf(c.env.sql, T.id, { person: person.id })).not.toBeNull();
    await runCopiesElsewhere({ sql: c.env.sql }, at(800 + KEEP_DAYS + 1));
    expect(await copiesOf(c.env.sql, T.id, { person: person.id })).toBeNull();
  });
});

describe("a company leaves", () => {
  const answers = (status: number, log: string[] = []) => async (u: string, i: RequestInit) => { log.push(`${i.method} ${u}`); return new Response(null, { status }); };
  async function leaving(slug: string, messages: number): Promise<TestTenant> {
    const T = await c.tenant(slug);
    for (let i = 1; i <= messages; i++) await sent(T, i);
    const x = await c.req("POST", "/v1/export/staged", { key: T.key });
    await c.env.sql.run("UPDATE exports SET downloaded_at = ? WHERE id = ?", [c.clock.now.toISOString(), x.json.id as string]);
    const out = await offboardTenant(c.env.sql, { tenantId: T.id, by: T.owner, confirm: slug, exportId: x.json.id as string, now: at(0), deployment: { mail: true } });
    expect(out.copies_elsewhere).toMatchObject({ about: "company" });
    return T;
  }

  it("a refused offboarding makes no list", async () => {
    const T = await c.tenant("copies-refused");
    await expect(offboardTenant(c.env.sql, { tenantId: T.id, by: T.owner, confirm: "copies-refused", exportId: "none", now: at(0) })).rejects.toThrow(/export first/);
    expect(await copiesOf(c.env.sql, T.id, "company")).toBeNull();
  });

  it("Twilio: every message deleted by its own number, in parts; a refusal keeps the rest for the next run", async () => {
    const T = await leaving("copies-twilio", 130), log: string[] = [], env = (status: number) => ({ sql: c.env.sql, alerts: { twilio }, outbound: answers(status, log) });
    expect(lines(await copiesOf(c.env.sql, T.id, "company")).Twilio).toMatchObject({ way: "purser", by: dayOf(TRY_DAYS), done_on: null });
    expect(await deleteAtServices(env(500), at(0))).toMatchObject({ deleted: 0, done: 0 });
    log.length = 0;
    expect(await deleteAtServices(env(204), at(0))).toMatchObject({ deleted: 100, done: 0 });
    expect(lines(await copiesOf(c.env.sql, T.id, "company")).Twilio!.done_on).toBeNull();
    expect(await deleteAtServices(env(404), at(1))).toMatchObject({ deleted: 30, done: 1 });
    expect(new Set(log).size).toBe(130);
    expect(log[0]).toBe(`DELETE https://api.twilio.com/2010-04-01/Accounts/ACtest/Messages/${sid(1)}.json`);
    expect(lines(await copiesOf(c.env.sql, T.id, "company")).Twilio).toMatchObject({ came_of_it: "Erased", proof: expect.stringMatching(/^130 messages: Twilio deleted 100 and no longer had 30/) });
    expect((await c.env.sql.first<{ refs: string }>("SELECT refs FROM copies_elsewhere WHERE tenant_id = ? AND service = 'twilio'", [T.id]))!.refs).not.toMatch(/SM[0-9a-f]/);
  });

  it("one message Twilio will not delete does not keep the others there; when the days are over the owner reads how many and which", async () => {
    const T = await leaving("copies-one-stuck", 4), tried: string[] = [];
    const outbound = async (u: string) => { tried.push(u); return new Response(null, { status: u.includes(sid(1)) ? 409 : 204 }); };
    expect(await deleteAtServices({ sql: c.env.sql, alerts: { twilio }, outbound }, at(0))).toMatchObject({ deleted: 3, done: 0 });
    expect(tried).toHaveLength(4);
    expect(await deleteAtServices({ sql: c.env.sql, alerts: { twilio }, outbound }, at(TRY_DAYS + 1))).toMatchObject({ deleted: 0, to_owner: 1 });
    const task = (await copiesToAsk(c.env.sql, at(TRY_DAYS + 1), true)).find((x) => x.company === "copies-one-stuck" && x.place === "Twilio")!;
    expect(task.what).toMatch(/1 van de WhatsApp-berichten/);
    expect(task.what).toContain(sid(1));
    // What anyone with the address reads has no message's number.
    const seen = lines(await copiesOf(c.env.sql, T.id, "company")).Twilio!;
    expect(seen.what).toMatch(/Twilio did not delete 1 of the WhatsApp messages/);
    expect(seen.what).not.toContain(sid(1));
    expect((await doneBy(`/v1/admin/copies-elsewhere/${task.id}`, { outcome: "erased", proof: "Deleted by hand in their log, 19 November", confirmed: true })).status).toBe(200);
    expect(JSON.stringify(await c.env.sql.all("SELECT refs FROM copies_elsewhere WHERE tenant_id = ?", [T.id]))).not.toContain(sid(1));
  });

  it("Twilio has none of them, as when Purser has another account there now: said as not found, never as erased", async () => {
    const T = await leaving("copies-other-account", 2);
    expect(await deleteAtServices({ sql: c.env.sql, alerts: { twilio }, outbound: answers(404) }, at(0))).toMatchObject({ done: 1 });
    expect(lines(await copiesOf(c.env.sql, T.id, "company")).Twilio).toMatchObject({ came_of_it: "Nothing found there", proof: expect.stringMatching(/^2 messages: Twilio deleted 0 and no longer had 2/) });
    expect(lines(await copiesOf(c.env.sql, T.id, "company", true)).Twilio).toMatchObject({ came_of_it: "Daar niets gevonden", proof: expect.stringMatching(/^2 berichten: Twilio verwijderde er 0 en had er 2 niet meer/) });
  });

  it("two runs at once: what one wrote is not written back by the other", async () => {
    const T = await leaving("copies-at-once", 3);
    let inner = false;
    const outbound = async () => { if (!inner) { inner = true; await deleteAtServices({ sql: c.env.sql, alerts: { twilio }, outbound: answers(204) }, at(0)); } return new Response(null, { status: 503 }); };
    await deleteAtServices({ sql: c.env.sql, alerts: { twilio }, outbound }, at(TRY_DAYS + 2));
    expect(lines(await copiesOf(c.env.sql, T.id, "company")).Twilio).toMatchObject({ way: "purser", came_of_it: "Erased" });
  });

  it("a WhatsApp message sent after the company closed is deleted too: the purge looks once more before the numbers go", async () => {
    const T = await c.tenant("copies-late"), U = await c.tenant("copies-late-first");
    await sent(T, 1);
    for (const x of [T, U]) await closeTenant(c.env.sql, x.id, at(0));
    const first = (await copiesOf(c.env.sql, T.id, "company"))!, places = async (x: TestTenant) => (await copiesOf(c.env.sql, x.id, "company"))!.items.map((i) => i.place).sort(), before = await places(U);
    await deleteAtServices({ sql: c.env.sql, alerts: { twilio }, outbound: answers(204) }, at(0));
    expect(lines(await copiesOf(c.env.sql, T.id, "company")).Twilio!.came_of_it).toBe("Erased");
    // A payment that was under way ends after the closing, and its confirmation goes out.
    for (const x of [T, U]) await keepNumber(c.env.sql, x.id, "whatsapp", "+31600000000", { ok: true, status: 201, retryable: false, providerRef: sid(x === T ? 8 : 9) }, at(2));
    const gone = await purgeExpired(c.env.sql, c.env.blobs, at(40), c.env.engine);
    expect(gone).toEqual(expect.arrayContaining([T.id, U.id]));
    expect(lines(await copiesOf(c.env.sql, T.id, "company")).Twilio).toMatchObject({ way: "purser", done_on: null, by: dayOf(40 + TRY_DAYS) });
    const log: string[] = [];
    await deleteAtServices({ sql: c.env.sql, alerts: { twilio }, outbound: answers(204, log) }, at(40));
    expect(log.map((u) => /Messages\/(\w+)/.exec(u)![1]).sort()).toEqual([sid(8), sid(9)]);
    // The same address still has the whole answer, and no other place came with it.
    const last = (await copiesOf(c.env.sql, T.id, "company"))!;
    expect(last.receipt).toBe(first.receipt);
    expect(lines(last).Twilio).toMatchObject({ came_of_it: "Erased", proof: expect.stringMatching(/^2 messages/) });
    expect(await places(U)).toEqual([...before, "Twilio"].sort());
    expect(new Set((await c.env.sql.all<{ r: string }>("SELECT DISTINCT receipt AS r FROM copies_elsewhere WHERE tenant_id = ?", [U.id])).map((x) => x.r)).size).toBe(1);
  });

  it("what Purser wrote as proof is in the reader's language", async () => {
    const T = await leaving("copies-words", 0);
    await runCopiesElsewhere({ sql: c.env.sql }, at(ITSELF_DAYS + 1));
    const l = lines(await copiesOf(c.env.sql, T.id, "company", true));
    expect(l.Resend).toMatchObject({ came_of_it: "De termijn is voorbij", proof: `De termijn eindigde op ${dayOf(ITSELF_DAYS)}` });
  });

  it("Twilio does not answer for a week, or there is no key for it: the owner is asked, with a day; never called done", async () => {
    const T = await leaving("copies-stuck", 3);
    await deleteAtServices({ sql: c.env.sql }, at(TRY_DAYS));
    expect(lines(await copiesOf(c.env.sql, T.id, "company")).Twilio).toMatchObject({ way: "purser", done_on: null });
    expect(await deleteAtServices({ sql: c.env.sql, alerts: { twilio }, outbound: answers(401) }, at(TRY_DAYS + 1))).toMatchObject({ to_owner: 1, done: 0 });
    expect((await copiesToAsk(c.env.sql, at(TRY_DAYS + 1))).find((x) => x.company === "copies-stuck" && x.place === "Twilio")).toMatchObject({ due_on: dayOf(1 + OWNER_DAYS) });
  });

  it("a legal hold set after the company left stops it: nothing is deleted or asked elsewhere until the hold is released", async () => {
    const T = await leaving("copies-held", 2), log: string[] = [], env = { sql: c.env.sql, alerts: { twilio }, outbound: answers(204, log) };
    await c.env.sql.run("INSERT INTO legal_holds (tenant_id, set_at, set_by, reason) VALUES (?, 'x', 'x', 'a test hold')", [T.id]);
    const asked = async () => (await copiesToAsk(c.env.sql, at(TRY_DAYS + 9))).some((x) => x.company === "copies-held");
    await deleteAtServices(env, at(TRY_DAYS + 9));
    expect(log).toEqual([]);
    expect(await asked()).toBe(false);
    expect(lines(await copiesOf(c.env.sql, T.id, "company")).Twilio).toMatchObject({ way: "purser", done_on: null });
    await c.env.sql.run("DELETE FROM legal_holds WHERE tenant_id = ?", [T.id]);
    expect(await deleteAtServices(env, at(TRY_DAYS + 9))).toMatchObject({ deleted: 2, done: 1 });
    expect(await asked()).toBe(true);
  });

  it("a plain notice by WhatsApp keeps its number too, so it is among the ones deleted; another channel's or a failed one's does not", async () => {
    const T = await c.tenant("copies-notice"), ok = { ok: true, status: 201, retryable: false, providerRef: sid(7) };
    await keepNumber(c.env.sql, T.id, "email", "a@b.example", ok, at(0));
    await keepNumber(c.env.sql, T.id, "whatsapp", "+31600000000", { ...ok, ok: false }, at(0));
    expect(await c.env.sql.all("SELECT id FROM alert_deliveries WHERE tenant_id = ?", [T.id])).toEqual([]);
    await keepNumber(c.env.sql, T.id, "whatsapp", "+31600000000", ok, at(0));
    expect(await c.env.sql.all("SELECT provider_ref, status FROM alert_deliveries WHERE tenant_id = ?", [T.id])).toEqual([{ provider_ref: sid(7), status: "sent" }]);
    expect(JSON.stringify(await c.env.sql.all("SELECT * FROM alert_deliveries WHERE tenant_id = ?", [T.id]))).not.toContain("600000000");
  });

  it("the bank and the sealed copy are asked only once the data is deleted here, from that day; the list outlives the company", async () => {
    const T = await leaving("copies-purged", 0), of = async () => lines(await copiesOf(c.env.sql, T.id, "company"));
    expect((await of()).Airwallex).toMatchObject({ way: "owner", by: "Starts after the deletion at Purser" });
    expect((await copiesToAsk(c.env.sql, at(5))).filter((x) => x.company === "copies-purged").map((x) => x.place)).toEqual(["Anthropic (Claude API)"]);
    // Closing one that has not started is refused.
    const bank = (await c.env.sql.first<{ id: string }>("SELECT id FROM copies_elsewhere WHERE tenant_id = ? AND service = 'airwallex'", [T.id]))!.id;
    expect((await doneBy(`/v1/admin/copies-elsewhere/${bank}`, { outcome: "erased", proof: "their answer of today", confirmed: true })).status).toBe(404);
    expect(await purgeExpired(c.env.sql, c.env.blobs, at(20), c.env.engine)).not.toContain(T.id);
    expect((await of()).Airwallex!.by).toBe("Starts after the deletion at Purser");
    expect(await purgeExpired(c.env.sql, c.env.blobs, at(40), c.env.engine)).toContain(T.id);
    const l = await of();
    expect(l.Airwallex).toMatchObject({ by: dayOf(40 + OWNER_DAYS) });
    expect(l[place.off]).toMatchObject({ by: dayOf(40 + OWNER_DAYS) });
    expect(l.Cloudflare).toMatchObject({ by: dayOf(40 + ITSELF_DAYS) });
  });

  it("closed with a key, or closed before this list was made: it has one all the same, at the latest with the purge", async () => {
    const A = await c.tenant("copies-closed"), B = await c.tenant("copies-older");
    await closeTenant(c.env.sql, A.id, at(0));
    expect(lines(await copiesOf(c.env.sql, A.id, "company")).Airwallex).toBeDefined();
    await closeTenant(c.env.sql, B.id, at(0));
    await c.env.sql.run("DELETE FROM copies_elsewhere WHERE tenant_id = ?", [B.id]);
    await purgeExpired(c.env.sql, c.env.blobs, at(40), c.env.engine);
    expect(lines(await copiesOf(c.env.sql, B.id, "company"))[place.off]).toMatchObject({ way: "owner", by: dayOf(40 + OWNER_DAYS) });
  });
});

it("the page on people's requests and the inventory say it", () => {
  expect(readFileSync("docs/privacy/data-subject-requests.md", "utf8").includes("## Copies at other services")).toBe(true);
  for (const f of ["docs/privacy/data-inventory.md", "docs/security/data-classification.md"]) expect(readFileSync(f, "utf8").includes("`copies_elsewhere`"), f).toBe(true);
});

describe("the page for who left", () => {
  const pageOf = async (T: TestTenant, lang: "en" | "nl") => (await c.fetch(`https://cloud.test/v1/copies-elsewhere/${(await copiesOf(c.env.sql, T.id, "company"))!.receipt}?lang=${lang}`, { headers: { accept: "text/html" } })).text();

  it("says what Purser does, gives no order that is the owner's, and never says that all is done while a line is the reader's own", async () => {
    const T = await c.tenant("copies-reader");
    await sent(T, 1, "slack");
    await closeTenant(c.env.sql, T.id, at(0));
    const en = await pageOf(T, "en"), nl = await pageOf(T, "nl");
    for (const html of [en, nl]) expect(html).not.toMatch(/npm run|copy:forget|<p>(Ask|Destroy|Delete|Vraag|Vernietig|Verwijder) /);
    // Purser's own copy: nobody is asked for it. A line that waits is a sentence.
    expect(en).toMatch(/Purser&#39;s sealed copy, kept elsewhere<\/h2><p>Purser destroys [^<]*<\/p><p><b>Purser does this<\/b>\. Starts after the deletion at Purser<\/p>/);
    expect(nl).toMatch(/Pursers verzegelde kopie, elders bewaard<\/h2><p>Purser vernietigt [^<]*<\/p><p><b>Purser doet dit<\/b>\. Begint na de verwijdering bij Purser<\/p>/);
    expect(en).toMatch(/Purser&#39;s part is not finished: \d/);
    // The owner's own list still has the order and the command.
    await purgeExpired(c.env.sql, c.env.blobs, at(40), c.env.engine);
    expect((await copiesToAsk(c.env.sql, at(41))).find((x) => x.company === "copies-reader" && x.place === place.off)!.what).toMatch(/^Destroy .*npm run copy:forget/);
    await c.env.sql.run("UPDATE copies_elsewhere SET done_at = ?, outcome = 'erased', proof = 'test' WHERE tenant_id = ? AND way IN ('purser', 'itself', 'owner')", [at(41).toISOString(), T.id]);
    const own = (await copiesOf(c.env.sql, T.id, "company"))!.items.filter((i) => i.way === "theirs").length;
    expect(own).toBeGreaterThan(0);
    const done = await pageOf(T, "en"), klaar = await pageOf(T, "nl");
    expect(done).toContain("Purser&#39;s part is done");
    expect(done).toContain(`Purser cannot do ${own} of these. Each says what to do.`);
    expect(klaar).toContain("Pursers deel is klaar");
    expect(klaar).toContain(`Bij ${own} kan Purser het niet doen. Daar staat wat er nodig is.`);
    for (const html of [done, klaar]) expect(html).not.toMatch(/Everything is done|Alles is klaar/);
  });
});

describe("the owner's list on the Companies page", () => {
  const page = (send: (p: string, b?: unknown) => Promise<unknown>, nl: boolean) => {
    const doc = new FakeDocument();
    const el = (t: string, cls: string, kids?: unknown) => { const e = doc.createElement(t); if (cls) e.className = cls; for (const k of Array.isArray(kids) ? kids : kids === undefined ? [] : [kids]) e.append(k as FakeElement); return e; };
    const btn = (label: string, cls?: string) => el("button", `btn ${cls ?? ""}`, label), note = (t: string, k: string) => el("div", `note ${k}`, t);
    return new Function("NL", "el", "btn", "note", `${AGREEMENT_JS}\nreturn copiesBox;`)(nl, el, btn, note)(send) as FakeElement;
  };
  const item = { id: "ce_1", company: "noord", person: null, place: "Airwallex", what: "Vraag om te wissen.", due_on: "2026-12-31", late: false, since: "2026-12-10" };
  const press = async (b: FakeElement) => { await (b as unknown as { onclick: () => Promise<void> }).onclick(); };

  it("asks nothing until pressed; shows place, company and day; a refusal is said and the line stays; an answer closes it", async () => {
    const calls: [string, unknown][] = []; let items = [item], refuse = true;
    const send = async (p: string, b?: unknown) => { calls.push([p, b]); if (b && refuse) throw new Error("say where the answer is"); if (b) items = []; return b ? {} : { items }; };
    const box = page(send, true);
    expect(calls).toEqual([]);
    await press(box.querySelector("button")!);
    expect(textOf(box)).toMatch(/Airwallex \(noord, uiterlijk 2026-12-31\): Vraag om te wissen\./);
    const input = box.querySelector("input")! as unknown as { value: string };
    input.value = "Hun antwoord van 12 december";
    const [, erased] = box.querySelectorAll("button");
    expect(textOf(erased)).toBe("Gewist");
    await press(erased!);
    expect(textOf(box)).toContain("say where the answer is");
    refuse = false;
    await press(erased!);
    expect(calls.at(-2)).toEqual(["/v1/admin/copies-elsewhere/ce_1", { outcome: "erased", proof: "Hun antwoord van 12 december", confirmed: true }]);
    expect(textOf(box)).toContain("Nu niets te vragen.");
  });
});
