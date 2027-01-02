// "Ask for the key" (cloud/src/askKey.ts, docs/ask-for-the-key.md): first everything that is refused. That a key says "I am here" and is never an
// approval, a sign-in or the CFO's no, nor any of those this; that no file that decides a payment knows of it; that nobody else can answer, and
// nobody is worn down by questions. Then the three ends. Made-up people, no network.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ASKS_BY_ONE, ASKS_IN_ALL, ASKS_OF_ONE, KEY_CHANNELS, KEY_CHECK_MS, keyCheckClock, keyStatement, KEY_TRIES, recordsOf, twoDigits } from "../cloud/src/askKey.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { accessReviewChallengeOf, approvalChallengeOf, cfoStopChallengeOf, itsMeChallengeOf, ITS_ME_TAG, secondPersonChallengeOf, signInChallengeOf } from "../src/lib/challengeDomain.js";
import { addPasskey, addPerson, cloudAssertion, signIn, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";
import { audit, invoice } from "./support/fakeTeams.js";

interface Mail { to: string; subject: string; text: string }
interface Check { id: string; state: string; person: string; role: string; same: boolean; new_key: boolean; code: string | null; left_ms: number; why: string | null; told: string[]; stage: string; not_me: string | null; warned: { owners: string; asker: boolean } | null; money: { says: string; n: number } | null }
interface Sign { company: string; check: string; asked_by: string; asked_of: string; asked_at: string; ends_at: string }
let c: TestCloud, A: TestTenant, B: TestTenant, tom: TestPerson, anna: TestPerson, mails: Mail[];
beforeEach(async () => {
  c = testCloud(); c.clock.now = new Date("2026-11-10T13:59:00Z"); mails = [];
  c.env.alerts = { email: { name: "fake", send: async (m: Mail) => { mails.push(m); return { ok: true }; } } } as never;
  A = await c.tenant("company-a"); B = await c.tenant("company-b"); tom = await addPerson(c, "company-a", A.session, "clerk", "Tom de Wit"); anna = await addPerson(c, "company-a", A.session, "cfo", "Anna Visser");
  await c.env.sql.run("UPDATE users SET email = id || '@made-up.example', language = 'en'", []); mails = []; later(60_000);
}, 60_000);
afterEach(() => { for (const k of Object.keys(KEY_CHANNELS)) delete KEY_CHANNELS[k]; c.close(); });

const later = (ms: number) => { c.clock.now = new Date(c.clock.now.getTime() + ms); };
/** A moment later than the one before, so that row() finds the last one. */
const ask = async (b: object = {}, key = tom.session) => { later(1); const r = await c.req("POST", "/v1/its-me", { key, body: { person: anna.id, ...b } }); return { status: r.status, json: r.json as unknown as Check & { code?: string; error?: string } }; };
const own = async (id: string, key = tom.session) => { const r = await c.req("GET", `/v1/its-me/${id}`, { key }); return { status: r.status, json: r.json as unknown as Check }; };
const row = async () => (await c.env.sql.first<{ id: string; answer_id: string; stage_id: string; code: string; state: string; tries: number; statement: string | null; signature: string | null }>("SELECT * FROM key_checks ORDER BY asked_at DESC LIMIT 1"))!;
const facts = async (answerId: string) => (await c.req("GET", `/v1/its-me/answer/${answerId}`)).json as unknown as { sign: Sign; state: string; by: string; not_me: boolean; why: string | null };
const press = (id: string, what: "seen" | "back", key = tom.session) => c.req("POST", `/v1/its-me/${id}`, { key, body: { do: what } });
const mine = async (key = tom.session) => (await c.req("GET", "/v1/its-me", { key })).json as unknown as { asks: Check | null; people: { id: string; name: string; role: string; same?: boolean; since?: string }[] };
const DAY = 86_400_000;
const sent = (answerId: string, body: object) => c.req("POST", `/v1/its-me/answer/${answerId}`, { body });
/** What the page does: the statement made from the facts, signed with this person's passkey. `as`: another thing signed instead. */
async function answer(answerId: string, a: { answer?: "here" | "not_me"; code?: string; who?: Pick<TestPerson, "passkey">; as?: (statement: string) => Promise<string>; says?: object } = {}) {
  const { sign } = await facts(answerId), said = { answer: a.answer ?? "here", code: a.answer === "not_me" ? "" : a.code ?? (await row()).code }, p = (a.who ?? anna).passkey;
  const challenge = await (a.as ?? itsMeChallengeOf)(keyStatement({ ...sign, ...said, ...a.says }));
  return sent(answerId, { ...said, credential_id: p.credential_id, assertion: cloudAssertion(p, challenge) });
}
const events = async (kind = "key_check.%") => (await c.env.sql.all<{ kind: string; actor: string; detail_json: string }>("SELECT kind, actor, detail_json FROM security_events WHERE tenant_id = ? AND kind LIKE ? ORDER BY at, kind", [A.id, kind])).map((e) => ({ ...e, detail: JSON.parse(e.detail_json) as Record<string, string> }));
const other = (code: string) => (code === "55" ? "56" : "55");

describe("a key that says \"I am here\", and nothing else", () => {
  it("its two digits are 10 to 99, each from as many bytes as the other; a byte above the ninetieth is drawn again", () => {
    const of = new Map<string, number>(); let again = 0;
    for (let b = 0; b < 256; b++) { const draws = [b, 0]; let n = 0; const d = twoDigits(() => draws[n++]!); if (n === 2) again++; else of.set(d, (of.get(d) ?? 0) + 1); }
    expect([of.size, [...of.keys()].sort().at(0), [...of.keys()].sort().at(-1), [...new Set(of.values())], again]).toEqual([90, "10", "99", [2], 76]);
    expect(twoDigits()).toMatch(/^[1-9]\d$/);
  });
  it("its tag is its own: what it signs is no approval, sign-in, second person, access review or CFO's no", async () => {
    const t = "a".repeat(64), all = await Promise.all([itsMeChallengeOf(t), approvalChallengeOf(t), signInChallengeOf(t), secondPersonChallengeOf(t), accessReviewChallengeOf(t), cfoStopChallengeOf(t)]);
    expect(new Set(all).size).toBe(all.length); expect(ITS_ME_TAG).toBe("purser/its-me/v1");
  });
  it("no other ceremony's signature answers it", async () => {
    await ask(); const { answer_id } = await row(), hash = async (s: string) => Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
    for (const [name, as] of [["an approval of its very hash", async (s: string) => approvalChallengeOf((await hash(s)).toString("hex"))], ["a sign-in over its very hash", async (s: string) => signInChallengeOf((await hash(s)).toString("base64url"))], ["the CFO's no", async (s: string) => cfoStopChallengeOf((await hash(s)).toString("base64url"))], ["a second person's yes", secondPersonChallengeOf], ["the bare hash", async (s: string) => (await hash(s)).toString("base64url")]] as const) expect((await answer(answer_id, { as })).status, name).toBe(401);
    expect((await row()).state).toBe("open");
  });
  it("and its signature opens nothing: no sign-in, no step-up, no CFO's no", async () => {
    await ask(); const { answer_id } = await row(), { sign } = await facts(answer_id), p = anna.passkey, a = cloudAssertion(p, await itsMeChallengeOf(keyStatement({ ...sign, answer: "here", code: "42" })));
    const ch = (await c.req("POST", "/v1/auth/challenge", { body: { tenant: "company-a" } })).json; expect((await c.req("POST", "/v1/auth/login", { body: { tenant: "company-a", challenge_id: ch.challenge_id, credential_id: p.credential_id, assertion: a } })).status).toBe(401);
    const stop = (await c.req("POST", "/v1/auth/cfo-stop/challenge", { body: {} })).json; expect((await c.req("POST", "/v1/auth/cfo-stop", { body: { challenge_id: stop.challenge_id, credential_id: p.credential_id, assertion: a } })).status).toBe(401);
  });
  it("answering it gives no session, and what it says stands in what was signed", async () => {
    await ask(); const { answer_id } = await row(), r = await answer(answer_id); expect([r.status, r.json]).toEqual([200, { state: "here" }]);
    expect(JSON.parse((await row()).statement!)).toMatchObject({ purpose: "purser/its-me", says: "I am here. This approves and pays nothing.", asked_of: anna.id, answer: "here" });
  });
});

describe("no file that decides a payment knows of it", () => {
  const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : p.endsWith(".ts") ? [p] : []; });
  const loads = (f: string): string[] => [...readFileSync(f, "utf8").matchAll(/(?:from|import\()\s*"(\.[^"]+)\.js"/g)].map((m) => resolve(dirname(f), `${m[1]}.ts`));
  it("only the router, the clock and its own page load it; nothing under the engine, the policy or the payouts, by any way round", () => {
    const all = [...files("src"), ...files("cloud/src")].map((f) => resolve(f)), it_ = resolve("cloud/src/askKey.ts");
    expect(all.filter((f) => loads(f).includes(it_)).map((f) => f.slice(resolve(".").length + 1)).sort()).toEqual(["cloud/src/app.ts", "cloud/src/worker.ts"]);
    const money = all.filter((f) => /\/(?:src\/(?:policy|payouts|airwallex|metal|ledger|ap|engine)|cloud\/src\/engine)\//.test(f)); expect(money.length).toBeGreaterThan(100);
    for (const f of money) expect(readFileSync(f, "utf8"), f).not.toMatch(/askKey|key_checks|its-me|ITS_ME|itsMeChallengeOf/);
  });
  it("and it changes nothing of a payment: the bill waits for the same signature, whatever the answer", async () => {
    await invoice(c, A.id, "AP-1", { total: "48000.00" }); const was = async () => JSON.stringify([await c.env.sql.all("SELECT * FROM invoices"), await c.env.sql.all("SELECT * FROM audit_rows"), await c.env.sql.all("SELECT * FROM payments")]), before = await was();
    await ask({ amount: "48000" }); await answer((await row()).answer_id); later(3_600_000); await ask({ amount: "48000" }); await answer((await row()).answer_id, { answer: "not_me" }); expect(await was()).toBe(before);
  });
});

describe("who may ask", () => {
  it("a person who signed in: a key, another company and a made-up name get the same \"not there\"", async () => {
    expect((await ask({}, A.key)).status).toBe(403); // A key is refused before the question is looked at (cloud/src/stepUp.ts).
    for (const [name, r] of [["another company", await ask({}, B.session)], ["a made-up person", await ask({ person: "u_nobody" })]] as const) expect([name, r.status, r.json.error]).toEqual([name, 404, "there is no such question"]);
    expect((await ask({}, "")).status).toBe(401); expect((await c.req("GET", "/v1/its-me", { key: A.key })).status).toBe(403); expect(await c.env.sql.all("SELECT 1 FROM key_checks")).toEqual([]); expect(mails).toEqual([]);
  });
  it("not oneself, not somebody without access or without a passkey, and not with fields that do not fit", async () => {
    expect((await ask({ person: tom.id })).status).toBe(400); await c.req("POST", `/v1/users/${anna.id}/deactivate`, { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: {} });
    await c.env.sql.run("INSERT OR REPLACE INTO people_access (tenant_id, user_id, deactivated_at, updated_at) VALUES (?, ?, ?, ?)", [A.id, anna.id, c.clock.now.toISOString(), c.clock.now.toISOString()]); expect((await ask()).status).toBe(404); await c.env.sql.run("DELETE FROM people_access");
    for (const b of [{ amount: "-5" }, { amount: "1e9" }, { currency: "euro" }, { say: "hello" }, { person: "<b>" }]) expect((await ask(b)).status, JSON.stringify(b)).toBe(400);
    await c.env.sql.run("DELETE FROM credentials WHERE user_id = ?", [anna.id]); expect((await ask()).status).toBe(404);
  });
  it("nobody is worn down: one question at a time, three an hour from one asker, six from everybody", async () => {
    const three = await addPerson(c, "company-a", A.session, "viewer", "Vic");
    expect((await ask()).status).toBe(201); expect([(await ask()).status, (await ask({}, A.session)).status]).toEqual([409, 409]);
    const from = c.clock.now.getTime(); expect(from % 3_600_000).toBeLessThan(1_800_000); for (let i = 1; i < ASKS_BY_ONE; i++) { later(KEY_CHECK_MS + 1); expect((await ask()).status).toBe(201); } later(KEY_CHECK_MS + 1); const no = await ask(); expect([no.status, no.json.code]).toEqual([429, "often"]);
    for (let i = ASKS_BY_ONE; i < ASKS_OF_ONE; i++) { expect((await ask({}, A.session)).status).toBe(201); later(KEY_CHECK_MS + 1); } expect((await ask({}, three.session)).status).toBe(429);
    expect(mails.filter((m) => m.subject.includes("is this you"))).toHaveLength(ASKS_OF_ONE); later(3_600_000); expect((await ask({}, await signIn(c, "company-a", tom.passkey))).status).toBe(201);
  });
  it("and nobody asks everybody: a total for one asker over all colleagues, counted before anybody else's", async () => {
    const who = [anna]; for (let i = 0; i < 3; i++) who.push(await addPerson(c, "company-a", A.session, "viewer", `Vic ${i}`)); let n = 0;
    for (let i = 0; i < ASKS_IN_ALL; i++) { expect((await ask({ person: who[i % who.length]!.id })).status).toBe(201); n++; later(60_000); await press((await row()).id, "back"); } const no = await ask({ person: who[3]!.id }); expect([n, no.status, no.json.code]).toEqual([ASKS_IN_ALL, 429, "often_you"]); expect((await ask({ person: who[3]!.id }, A.session)).status).toBe(201);
  });
  it("two who ask at the same moment: one question", async () => { const r = await Promise.all([ask(), ask({}, A.session)]); expect(r.map((x) => x.status).sort()).toEqual([201, 409]); expect(mails).toHaveLength(1); });
});

describe("who may answer", () => {
  it("only the person who is asked, with their own passkey: the asker, an owner, another company and a made-up key do not", async () => {
    await ask(); const { answer_id } = await row(), owner = { passkey: A.ownerPasskey as TestPerson["passkey"] };
    for (const [name, who] of [["the asker", tom], ["an owner", owner], ["another company's owner", { passkey: B.ownerPasskey as TestPerson["passkey"] }], ["a made-up key", { passkey: { ...anna.passkey, credential_id: "bWFkZS11cA" } }], ["her key's name with another key", { passkey: { pk: tom.passkey.pk, credential_id: anna.passkey.credential_id } }]] as const) for (const a of ["here", "not_me"] as const) expect((await answer(answer_id, { who, answer: a })).status, `${name} ${a}`).toBe(401);
    expect([(await row()).state, (await row()).tries]).toEqual(["open", 0]); expect(await events("key_check.not_me")).toEqual([]);
  });
  it("not with a passkey that was added after the question, nor one that was taken away", async () => {
    const fresh = await addPasskey(c, "company-a", A.session, anna.id); await ask(); const at = (ms: number) => c.env.sql.run("UPDATE credentials SET created_at = ? WHERE credential_id = ?", [new Date(c.clock.now.getTime() + ms).toISOString(), fresh.credential_id]);
    for (const ms of [1_000, 0]) { await at(ms); for (const a of ["here", "not_me"] as const) expect((await answer((await row()).answer_id, { who: { passkey: fresh }, answer: a })).status, `${a} ${ms}`).toBe(401); }
    await c.env.sql.run("DELETE FROM credentials WHERE credential_id = ?", [anna.passkey.credential_id]); expect((await answer((await row()).answer_id)).status).toBe(401);
  });
  it("not for somebody who lost their access since", async () => { await ask(); await c.env.sql.run("INSERT OR REPLACE INTO people_access (tenant_id, user_id, deactivated_at, updated_at) VALUES (?, ?, 'x', 'x')", [A.id, anna.id]); expect((await answer((await row()).answer_id)).status).toBe(401); });
  it("not what was signed for another question, another answer or other digits", async () => {
    await ask(); const r = await row();
    for (const says of [{ check: "another-one-entirely" }, { company: B.id }, { asked_by: "u_x" }, { ends_at: "2099-01-01T00:00:00.000Z" }, { answer: "not_me" }, { code: other(r.code) }]) expect((await answer(r.answer_id, { says })).status, JSON.stringify(says)).toBe(401);
  });
  it("not late, not twice, and not at an address that is none", async () => {
    await ask(); let r = await row(); later(KEY_CHECK_MS); const late = await answer(r.answer_id); expect([late.status, late.json.code]).toEqual([410, "late"]);
    await ask(); r = await row(); expect((await answer(r.answer_id)).status).toBe(200); for (const wait of [0, KEY_CHECK_MS, DAY / 2]) { later(wait); for (const a of ["here", "not_me"] as const) expect((await answer(r.answer_id, { answer: a })).status).toBe(409); } expect((await row()).state).toBe("here"); expect(await events("key_check.not_me")).toEqual([]);
    for (const id of [r.id, r.stage_id, "x", "A".repeat(32)]) expect((await sent(id, { answer: "here", code: "42", credential_id: "x", assertion: { authenticatorData: "", clientDataJSON: "", signature: "" } })).status).toBe(404);
  });
  it("two answers at the same moment: one counts", async () => { await ask(); const { answer_id } = await row(); const r = await Promise.all([answer(answer_id), answer(answer_id, { answer: "not_me" })]); expect(r.filter((x) => x.status === 200)).toHaveLength(1); expect(await events("key_check.%")).toHaveLength(2); });
  it("other digits than those of the call: counted, and after three no key came, which is not called a fake", async () => {
    const { json } = await ask(), { answer_id, code } = await row();
    for (let i = 1; i <= KEY_TRIES; i++) { const no = await answer(answer_id, { code: other(code) }); expect([no.status, no.json.code, no.json.left]).toEqual([422, "digits", KEY_TRIES - i]); }
    expect((await answer(answer_id)).status).toBe(410); expect((await own(json.id)).json).toMatchObject({ state: "none", why: "digits" }); expect((await events("key_check.none")).map((e) => e.detail.why)).toEqual(["digits"]); expect(await events("key_check.not_me")).toEqual([]);
  });
});

describe("who sees what", () => {
  it("the digits are in no message and not on the page of who is asked; the asker never gets that page's address", async () => {
    const pushed: string[] = []; KEY_CHANNELS.teams = async (a) => { pushed.push(JSON.stringify(a)); return true; };
    const r = await ask({ amount: "48000" }), { code, answer_id } = await row(), f = await facts(answer_id);
    expect(mails).toHaveLength(1); expect(mails[0]!.to).toBe(`${anna.id}@made-up.example`); const url = `${c.env.origin}/key/a/${answer_id}`; expect(mails[0]!.text).toContain(url); expect(pushed[0]).toContain(url);
    for (const t of [mails[0]!.text.replace(url, "").replace(/\d\d:\d\d/g, ""), mails[0]!.subject, JSON.stringify({ ...f, sign: { ...f.sign, company: "", check: "", asked_by: "", asked_of: "", asked_at: "", ends_at: "" }, left_ms: 0 })]) { expect(t).not.toContain(code); expect(t).not.toMatch(/48/); }
    expect(JSON.stringify(r.json)).not.toContain(answer_id); expect(r.json.told.sort()).toEqual(["email", "teams"]);
  });
  it("the page for the meeting: a first name, the digits while it is open, and how it ended; no company, no amount, no other name", async () => {
    const r = await ask({ amount: "48000" }), stage = async () => (await c.req("GET", `/v1/its-me/stage/${r.json.stage.split("/").at(-1)!}`)).json as unknown as Record<string, unknown>;
    expect(await stage()).toEqual({ state: "open", name: "Anna", code: r.json.code, left_ms: KEY_CHECK_MS, ended_at: null }); await answer((await row()).answer_id); expect(await stage()).toMatchObject({ state: "here", name: "Anna", code: null });
  });
  it("an address is of one question alone: another company's, one that was changed, and the two swapped open nothing", async () => {
    const other = await addPerson(c, "company-b", B.session, "cfo", "Bea Boer"); await ask(); const a = await row(); later(1); await ask({ person: other.id }, B.session); const b = await row(), look = async (k: "answer" | "stage", id: string) => (await c.req("GET", `/v1/its-me/${k}/${id}`)).status;
    expect([await look("answer", a.answer_id), await look("stage", b.stage_id)]).toEqual([200, 200]);
    for (const [k, id] of [["answer", a.stage_id], ["stage", a.answer_id], ["answer", b.answer_id.slice(0, -24) + a.answer_id.slice(-24)], ["answer", `${a.answer_id.slice(0, -1)}${a.answer_id.endsWith("A") ? "B" : "A"}`], ["stage", `${a.stage_id.startsWith("A") ? "B" : "A"}${a.stage_id.slice(1)}`]] as const) expect(await look(k, id), `${k} ${id}`).toBe(404);
    for (const id of [a.answer_id, a.stage_id]) expect(Buffer.from(id, "base64url").toString("latin1")).not.toContain(A.id);
  });
  it("somebody else's question is not there, for a colleague and another company alike", async () => { const { id } = (await ask()).json; for (const k of [A.session, anna.session, B.session, A.key]) expect((await own(id, k)).status).toBe(k === A.key ? 403 : 404); });
  it("whoever is asked finds it in Purser too, and nobody else does", async () => {
    await ask(); const list = async (key: string) => (await c.req("GET", "/v1/its-me", { key })).json as unknown as { people: { id: string }[]; asks: Check | null; asked: { by: string; page: string } | null };
    expect((await list(anna.session)).asked).toMatchObject({ by: "Tom de Wit", page: `/key/a/${(await row()).answer_id}` }); const t = await list(tom.session); expect([t.asked, t.asks!.person]).toEqual([null, "Anna Visser"]); expect(t.people.map((p) => p.id)).not.toContain(tom.id); expect((await list(A.session)).asked).toBeNull();
  });
  it("where nothing can be sent it says so, and a channel that fails or hangs holds up nobody", async () => { c.env.alerts = {} as never; KEY_CHANNELS.teams = async () => { throw new Error("away"); }; expect((await ask()).json.told).toEqual([]); });
});

describe("the three ends", () => {
  it("here: the asker sees it, and the log has who and when", async () => {
    const { id } = (await ask()).json; expect((await answer((await row()).answer_id)).status).toBe(200); expect((await own(id)).json).toMatchObject({ state: "here", person: "Anna Visser", code: null, ended_at: c.clock.now.toISOString() });
    expect((await events()).map((e) => [e.kind, e.actor])).toEqual([["key_check.asked", tom.id], ["key_check.here", anna.id]]); expect(mails).toHaveLength(1);
  });
  it("not me: without the digits, and every owner and the CFO are told what to do now", async () => {
    const two = await addPerson(c, "company-a", A.session, "owner", "Otto Owner"); await c.env.sql.run("UPDATE users SET email = id || '@made-up.example' WHERE id = ?", [two.id]); mails = [];
    const { id } = (await ask()).json; const r = await answer((await row()).answer_id, { answer: "not_me" }); expect([r.status, r.json]).toEqual([200, { state: "not_me", why: null, warned: { owners: "all", asker: true } }]); expect((await own(id)).json).toMatchObject({ state: "not_me", warned: { owners: "all", asker: true } });
    const told = mails.slice(1).filter((m) => m.to !== `${tom.id}@made-up.example`); expect(told.map((m) => m.to).sort()).toEqual([...(await c.env.sql.all<{ id: string }>("SELECT id FROM users WHERE tenant_id = ? AND role IN ('owner', 'cfo')", [A.id])).map((u) => `${u.id}@made-up.example`)].sort());
    expect(told[0]!.text).toMatch(/Anna Visser says: that is not me\. Tom de Wit was in a call.*\n\nWhat to do now: call Tom de Wit on a number you already had\. Pay nothing/); expect(told[0]!.text).toContain("This question paid nothing."); expect(told[0]!.text).not.toMatch(/http|because of that call/); expect((await events("key_check.not_me"))).toHaveLength(1);
  });
  it("none: after three minutes, for whoever looks first and for the clock, once in the log, and never called a fake", async () => {
    const { id } = (await ask()).json; later(KEY_CHECK_MS - 1); expect((await own(id)).json).toMatchObject({ state: "open", left_ms: 1 }); later(1); await Promise.all([own(id), own(id), keyCheckClock(c.env.sql, c.clock.now)]); expect((await own(id)).json).toMatchObject({ state: "none", why: "time" });
    const none = await events("key_check.none"); expect(none.map((e) => e.detail.why)).toEqual(["time"]); expect(JSON.stringify(none)).not.toMatch(/fake|fraud/i); expect(mails).toHaveLength(1);
  });
  it("not me after the three minutes: still heard for a day, by everybody, and it changes the end; never that late is a key", async () => {
    const { id, stage } = (await ask()).json, { answer_id } = await row(), look = async () => (await c.req("GET", `/v1/its-me/stage/${stage.split("/").at(-1)!}`)).json as unknown as { state: string }; later(4 * 60_000); expect((await own(id)).json.state).toBe("none"); expect(await facts(answer_id)).toMatchObject({ state: "none", not_me: true }); mails = [];
    expect((await answer(answer_id)).status).toBe(410); const r = await answer(answer_id, { answer: "not_me" }); expect([r.status, r.json]).toEqual([200, { state: "not_me", why: "time", warned: { owners: "all", asker: true } }]); expect((await own(id)).json.state).toBe("not_me"); expect((await look()).state).toBe("not_me");
    expect(mails.map((m) => m.to).sort()).toEqual([A.owner, anna.id, tom.id].map((x) => `${x}@made-up.example`).sort()); expect(await events("key_check.not_me")).toHaveLength(1); for (const a of ["here", "not_me"] as const) expect((await answer(answer_id, { answer: a })).status).toBe(409); expect(mails).toHaveLength(3);
  });
  it("the same after wrong digits and after the asker took it back; not with somebody else's passkey, and not a day later", async () => {
    await ask(); let r = await row(); for (let i = 0; i < KEY_TRIES; i++) await answer(r.answer_id, { code: other(r.code) }); expect((await answer(r.answer_id, { answer: "not_me", who: tom })).status).toBe(401); expect((await answer(r.answer_id, { answer: "not_me" })).status).toBe(200);
    const two = (await ask()).json; r = await row(); expect((await press(two.id, "back")).status).toBe(200); expect((await answer(r.answer_id)).status).toBe(410); expect((await answer(r.answer_id, { answer: "not_me" })).status).toBe(200);
    await ask(); r = await row(); later(KEY_CHECK_MS + DAY - 1); expect((await facts(r.answer_id)).not_me).toBe(true); later(1); expect((await facts(r.answer_id)).not_me).toBe(false); const no = await answer(r.answer_id, { answer: "not_me" }); expect([no.status, no.json.code]).toEqual([410, "late"]); expect(await events("key_check.not_me")).toHaveLength(2);
  });
  it("a question that was taken back may have been asked of the wrong person: the owners' mail and that person's page say so, and only then", async () => {
    const taken = "Tom de Wit took the question back before this answer: perhaps the wrong person was asked."; await ask(); await answer((await row()).answer_id, { answer: "not_me" }); expect(mails.some((m) => m.text.includes("took the question back"))).toBe(false);
    for (const back of [true, false]) { mails = []; const { id } = (await ask()).json, { answer_id } = await row(); if (back) await press(id, "back"); else later(KEY_CHECK_MS); const r = await answer(answer_id, { answer: "not_me" }); expect(r.json.why).toBe(back ? "back" : "time"); expect((await facts(answer_id)).why).toBe(back ? "back" : "time"); expect(mails.find((m) => m.to.startsWith(A.owner))!.text.includes(taken)).toBe(back); }
  });
  it("the asker reads \"hang up\" in time and not hours later; and one who has no access any more gets no mail", async () => {
    const mail = () => mails.find((m) => m.to.startsWith(tom.id)); await ask(); mails = []; await answer((await row()).answer_id, { answer: "not_me" }); expect(mail()!.text).toMatch(/Hang up/);
    await ask(); const late = (await row()).answer_id; later(KEY_CHECK_MS + 3_600_000); mails = []; await answer(late, { answer: "not_me" }); expect(mail()!.text).toMatch(/That was not your colleague\. Pay nothing/); expect(mail()!.text).not.toMatch(/Hang up/);
    later(3_600_000); const key = await signIn(c, "company-a", tom.passkey); await ask({}, key); await c.env.sql.run("INSERT OR REPLACE INTO people_access (tenant_id, user_id, deactivated_at, updated_at) VALUES (?, ?, 'x', 'x')", [A.id, tom.id]); mails = []; expect((await answer((await row()).answer_id, { answer: "not_me" })).json.warned).toEqual({ owners: "all", asker: false }); expect(mail()).toBeUndefined(); expect(mails.length).toBeGreaterThan(0);
  });
  it("two late answers at the same moment: one warning", async () => { await ask(); const { answer_id } = await row(); later(KEY_CHECK_MS); mails = []; const r = await Promise.all([answer(answer_id, { answer: "not_me" }), answer(answer_id, { answer: "not_me" })]); expect(r.filter((x) => x.status === 200)).toHaveLength(1); expect(mails).toHaveLength(3); });
  it("the asker finds \"not me\" again after a reload, before any other question, until they say they saw it; nobody else can say so", async () => {
    const one = (await ask()).json, { answer_id } = await row(); later(KEY_CHECK_MS); const two = (await ask()).json; expect(two.not_me).toBeNull(); await answer(answer_id, { answer: "not_me" });
    expect((await mine()).asks).toMatchObject({ id: one.id, state: "not_me" }); expect((await own(two.id)).json.not_me).toBe(one.id); for (const k of [A.session, anna.session, B.session, A.key]) expect((await press(one.id, "seen", k)).status).toBe(k === A.key ? 403 : 404); expect((await mine()).asks!.id).toBe(one.id);
    expect((await press(one.id, "seen")).status).toBe(200); expect((await mine()).asks!.id).toBe(two.id); expect((await own(two.id)).json.not_me).toBeNull(); expect((await own(one.id)).json.state).toBe("not_me");
  });
  it("the asker can take a question back, and nobody else; the same person can be asked again at once, and it does not give a turn back", async () => {
    const { id } = (await ask()).json; for (const k of [A.session, anna.session, B.session, A.key]) expect((await press(id, "back", k)).status).toBe(k === A.key ? 403 : 404); expect((await press(id, "seen")).status).toBe(409); expect((await press(id, "back")).status).toBe(200); expect((await own(id)).json).toMatchObject({ state: "none", why: "back" }); expect((await press(id, "back")).status).toBe(409);
    expect((await events("key_check.none")).map((e) => [e.actor, e.detail.why])).toEqual([[tom.id, "back"]]); for (let i = 1; i < ASKS_BY_ONE; i++) expect((await press((await ask()).json.id, "back")).status).toBe(200); expect((await ask()).status).toBe(429);
  });
  it("says who was told only as far as it went: not \"every owner\" where no mail can go, or where one of them has no address", async () => {
    const two = await addPerson(c, "company-a", A.session, "owner", "Otto Owner"); await c.env.sql.run("UPDATE users SET email = NULL WHERE id = ?", [two.id]); const end = async () => { const { id } = (await ask()).json; await answer((await row()).answer_id, { answer: "not_me" }); const w = (await own(id)).json.warned; await press(id, "seen"); return w; };
    expect(await end()).toEqual({ owners: "some", asker: true }); await c.env.sql.run("UPDATE users SET email = NULL WHERE id = ?", [tom.id]); c.env.alerts = {} as never; expect(await end()).toEqual({ owners: "none", asker: false });
  });
  it("where nobody but the two of them decides, it speaks of no owner", async () => { await ask({}, A.session); await answer((await row()).answer_id, { answer: "not_me" }); expect((await mine(A.session)).asks!.warned).toEqual({ owners: "nobody", asker: true }); });
  it("with the key come the full name and role, whether another colleague has that name, and that the key is not a day old", async () => {
    const { id } = (await ask()).json; await answer((await row()).answer_id); expect((await own(id)).json).toMatchObject({ person: "Anna Visser", role: "cfo", same: false, new_key: true }); await addPerson(c, "company-a", A.session, "viewer", "ANNA  Vísser");
    const l = (await mine()).people.filter((x) => /visser|v\u00edsser/i.test(x.name)); expect(l.map((x) => [x.role, x.same, typeof x.since])).toEqual([["cfo", true, "string"], ["viewer", true, "string"]]); expect((await mine()).people.find((x) => x.id === A.owner)).not.toHaveProperty("since");
    later(2 * DAY); const again = (await ask({}, await signIn(c, "company-a", tom.passkey))).json; await answer((await row()).answer_id); expect((await c.req("GET", `/v1/its-me/${again.id}`, { key: await signIn(c, "company-a", tom.passkey) })).json).toMatchObject({ same: true, new_key: false });
  });
  it("equal to the eye is equal: letters of another alphabet and a digit for a letter are marked too, and a different name is not", async () => {
    for (const [name, same] of [["\u0410nn\u0430 Visser", true], ["Anna Vi\u0455ser", true], ["Anna Vosser", false]] as const) { const x = await addPerson(c, "company-a", A.session, "viewer", name); expect((await mine()).people.find((p) => p.id === anna.id)!.same ?? false, name).toBe(same); await c.env.sql.run("DELETE FROM credentials WHERE user_id = ?", [x.id]); }
  });
  it("the page for the meeting says nothing of how it ended after ten minutes: it is no proof in another call", async () => {
    const r = await ask(), at = `/v1/its-me/stage/${r.json.stage.split("/").at(-1)!}`, ended = c.clock.now.toISOString(); await answer((await row()).answer_id); later(600_000 - 1); expect((await c.req("GET", at)).json).toMatchObject({ state: "here", ended_at: ended }); later(1); expect((await c.req("GET", at)).json).toEqual({ state: "over", name: null, code: null, left_ms: 0, ended_at: ended }); expect((await own(r.json.id)).json.state).toBe("here");
  });
  it("looks from one address do not take the answer's place: an office that looks a lot can still say \"not me\"", async () => {
    const r = await ask(), { answer_id } = await row(), { sign } = await facts(answer_id), said = { answer: "not_me", code: "" }, p = anna.passkey, body = { ...said, credential_id: p.credential_id, assertion: cloudAssertion(p, await itsMeChallengeOf(keyStatement({ ...sign, ...said }))) };
    let last = 0; for (const at of [`/v1/its-me/stage/${r.json.stage.split("/").at(-1)!}`, `/v1/its-me/answer/${answer_id}`]) { for (let i = 0; i < 245; i++) last = (await c.req("GET", at)).status; expect(last).toBe(429); } expect((await sent(answer_id, body)).status).toBe(200);
  });
  it("goes after thirty days; the log keeps it", async () => { await ask(); await answer((await row()).answer_id); later(31 * 86_400_000); await keyCheckClock(c.env.sql, c.clock.now); expect(await c.env.sql.all("SELECT 1 FROM key_checks")).toEqual([]); expect(await events("key_check.here")).toHaveLength(1); });
});

describe("what the records say of an amount", () => {
  const says = (amount: string, currency = "EUR") => recordsOf(new TenantDb(c.env.sql, A.id), amount, currency);
  it("nothing of it; or that one waits, was signed, is paid or stopped: this company's alone", async () => {
    await invoice(c, B.id, "AP-9", { total: "48000.00" }); expect(await says("48000")).toMatchObject({ says: "nothing", n: 0 });
    await invoice(c, A.id, "AP-1", { total: "48000.00" }); expect(await says("48000.00")).toMatchObject({ says: "waits", n: 1 }); expect(await says("48000", "USD")).toMatchObject({ says: "nothing" });
    await audit(c, A.id, "proposal.created", "P-AP-1"); await audit(c, A.id, "proposal.approved", "P-AP-1"); expect(await says("48000")).toMatchObject({ says: "on_its_way" });
    await invoice(c, A.id, "AP-2", { total: "12.50", status: "blocked" }); expect(await says("12.5")).toMatchObject({ says: "stopped" }); for (const status of ["needs_review", "needs_vendor"]) { await invoice(c, A.id, `AP-${status}`, { total: "13.00", status }); expect(await says("13"), status).toMatchObject({ says: "look" }); } await invoice(c, A.id, "AP-3", { total: "7.00", status: "paid", paid: "PAID" }); expect(await says("7")).toMatchObject({ says: "paid" });
    await invoice(c, A.id, "AP-4", { total: "9.00", status: "bank_file", more: { own_bank: { state: "check" } } }); expect(await says("9")).toMatchObject({ says: "unsure" }); await invoice(c, A.id, "AP-5", { total: "11.00", status: "bank_file", more: { own_bank: { state: "booked" } } }); expect(await says("11")).toMatchObject({ says: "paid" });
    await invoice(c, A.id, "AP-R", { total: "31.00", status: "rejected" }); expect(await says("31")).toEqual({ says: "rejected", n: 1, rejected: true }); await invoice(c, A.id, "AP-P", { total: "31.00", status: "paid" }); expect(await says("31")).toMatchObject({ says: "rejected" });
    await invoice(c, A.id, "AP-W", { total: "31.00" }); expect(await says("31")).toEqual({ says: "waits", n: 1, rejected: true }); await invoice(c, B.id, "AP-R", { total: "32.00", status: "rejected" }); expect(await says("32")).toMatchObject({ says: "nothing", rejected: false });
    for (let i = 0; i < 60; i++) await invoice(c, A.id, `AP-0${String(i).padStart(3, "0")}`, { total: "21.00", status: "paid" }); await invoice(c, A.id, "AP-9", { total: "21.00" }); expect(await says("21")).toMatchObject({ says: "waits", n: 1 });
    expect((await ask({ amount: "48000" })).json.money).toEqual({ amount: "48000", currency: "EUR", says: "on_its_way", n: 1, rejected: false });
  });
});
