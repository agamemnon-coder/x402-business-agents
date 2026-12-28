// The platform's owner answers a pilot's note (28 Dec 2026, cloud/src/noteAnswers.ts). Refusals first: no key of a company, no
// code by e-mail, no admin without the right, no note of another company, no empty or too long answer, no fourth, not the same
// twice, no company that is closed, no choice that is not a note, no person who was erased. Then what stands: the company reads
// the answer under its own note and nobody else does; one mail to whoever sent the note, without a word of it; and the answer
// goes with the person, with the company, and with the company's own copy.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ADMIN_ROUTE_SCOPES, newAdminKey } from "../cloud/src/adminKeys.js";
import { MAIL_ROUTES } from "../cloud/src/adminMail.js";
import { COMPANY_JS } from "../cloud/src/consoleCompany.js";
import { PILOT_KEYS_JS } from "../cloud/src/consolePilotKeys.js";
import { MAILS_OF_ONE_KIND, withLimits } from "../cloud/src/mailOut.js";
import { ANSWER_MAX, answerMail, ANSWERS_PER_NOTE, NoteAnswer } from "../cloud/src/noteAnswers.js";
import { PLATFORM_WRITES } from "../cloud/src/platformActs.js";
import { eraseUser, exportTenant, OFFBOARD_GRACE_DAYS, offboardEndedPilot, purgeExpired } from "../cloud/src/privacy.js";
import { pilotEnds } from "../cloud/src/pilotNext.js";
import { pilotWindow } from "../cloud/src/pilotWindow.js";
import { addPerson, ADMIN_TOKEN, ORIGIN, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import "./support/fieldSealKey.js";

const DAY = 86_400_000, ROUTE = "POST /v1/admin/tenants/{id}/feedback/{note}/answer", ASKED = "Where is last month? IBAN words", SAID = "Open Books, and choose October.\nIt stands on top.";
type Note = { id: string; text: string; at: string; answers: { text: string; at: string }[] };
type OwnerNote = { tenant_id: string; id: string; open: boolean; answers: { n: number; text: string; by: string; at: string; mail: string | null }[] };
let c: TestCloud, p: TestTenant, q: TestTenant, mails: { to: string; subject: string; text: string; tenant: string; about?: string }[], took: boolean;
const send = async (key: string, text = ASKED, kind: string | undefined = "question") => (await c.req("POST", "/v1/feedback", { key, body: { text, ...(kind ? { kind } : {}) } })).json.id as string;
const answer = (note: string, text: unknown = SAID, o: { id?: string; key?: string | null; more?: object } = {}) => c.req("POST", `/v1/admin/tenants/${o.id ?? p.id}/feedback/${note}/answer`, { key: o.key === undefined ? ADMIN_TOKEN : o.key, body: { text, ...o.more } });
const read = async (key: string) => (await c.req("GET", "/v1/feedback", { key })).json as unknown as { items: Note[]; answered_at: string | null };
const owner = async () => ((await c.req("GET", "/v1/admin/feedback", { key: ADMIN_TOKEN })).json as unknown as { items: OwnerNote[] }).items;
const rows = (id = p.id) => c.env.sql.all<{ note_id: string; n: number; text: string; mail: string | null }>("SELECT * FROM note_answers WHERE tenant_id = ? ORDER BY note_id, n", [id]);
const mailbox = (id: string, email: string | null, user?: string) => c.env.sql.run("UPDATE users SET email = ? WHERE tenant_id = ? AND id = ?", [email, id, user ?? (id === p.id ? p.owner : q.owner)]);

beforeEach(async () => {
  c = testCloud(); mails = []; took = true;
  c.env.alerts = { email: { name: "fake", send: async (m) => { if (m.about === "note.answered") mails.push(m as (typeof mails)[number]); return { ok: took, status: took ? 200 : 503, retryable: false }; } } };
  p = await c.tenant("firm-one", { pilot: true }); q = await c.tenant("firm-two", { pilot: true });
  await c.env.sql.run("UPDATE tenants SET language = 'en'", []);
  await mailbox(p.id, "sam@firm.example"); await mailbox(q.id, "ann@other.example");
});
afterEach(() => c.close());

describe("who may answer", () => {
  it("nobody of a company, no key, and nobody at all without one", async () => {
    const note = await send(p.session);
    expect((await answer(note, SAID, { key: null })).status).toBe(401);
    for (const key of [p.key, p.session, q.session]) expect([401, 403]).toContain((await answer(note, SAID, { key })).status);
    expect(await rows()).toEqual([]); expect(mails).toEqual([]);
  });
  it("an admin with the right to change companies, with a passkey: a key that only reads is refused, and a code by e-mail never answers", async () => {
    expect(ADMIN_ROUTE_SCOPES[ROUTE]).toBe("tenants"); expect(MAIL_ROUTES.has(ROUTE)).toBe(false); expect(PLATFORM_WRITES[ROUTE]).toBeDefined();
    const note = await send(p.session), key = async (id: string, scopes: ("read" | "tenants")[]) => { const k = await newAdminKey({ id, scopes, days: 30, now: c.clock.now }); c.env.adminKeys = [c.env.adminKeys, k.entry].filter(Boolean).join(","); return k.key; };
    expect((await answer(note, SAID, { key: await key("reader-2026q4", ["read"]) })).status).toBe(403);
    c.env.adminPasskeys = "required"; const max = await key("max-2026q4", ["read", "tenants"]);
    expect((await answer(note, SAID, { key: max })).json.code).toBe("admin_passkey_required");
    c.env.adminPasskeys = "registered"; expect((await answer(note, SAID, { key: max })).json).toMatchObject({ n: 1, by: "max", mail: "sent" });
  });
});

describe("what is refused", () => {
  it("a note of another company, one that does not exist, and one whose sender was erased: nothing is kept, nothing is mailed", async () => {
    const theirs = await send(q.session), kim = await addPerson(c, "firm-one", p.session, "accountant", "Kim"), hers = await send(kim.session);
    expect((await answer(theirs)).status).toBe(404); expect((await answer("fb_nothing")).status).toBe(404);
    await eraseUser(c.env.sql, p.id, kim.id, p.owner, c.clock.now);
    expect((await answer(hers)).status).toBe(404);
    expect([...(await rows()), ...(await rows(q.id))]).toEqual([]); expect(mails).toEqual([]);
  });
  it("an empty one, one that is too long, one with something else in it", async () => {
    const note = await send(p.session);
    for (const bad of ["", "  \n ", "\u202e\u0000", "x".repeat(ANSWER_MAX + 1), 7, null]) expect((await answer(note, bad)).status, JSON.stringify(bad)?.slice(0, 20)).toBe(400);
    expect((await answer(note, SAID, { more: { html: "<b>x</b>" } })).status).toBe(400);
    expect(await rows()).toEqual([]);
    expect((await answer(note, "x".repeat(ANSWER_MAX))).status).toBe(201);
    expect(NoteAnswer.parse({ text: " one\r\n\u202etwo\u0007 " })).toEqual({ text: "one\ntwo" });
  });
  it("the same twice, and a fourth, also when they come at the same moment", async () => {
    const note = await send(p.session);
    expect((await answer(note)).status).toBe(201);
    expect(await answer(note)).toMatchObject({ status: 409, json: { code: "same_answer" } });
    const all = await Promise.all(["b", "c", "d", "e", "f"].map((t) => answer(note, t)));
    expect(all.filter((r) => r.status === 201)).toHaveLength(ANSWERS_PER_NOTE - 1);
    expect(all.filter((r) => r.status !== 201).every((r) => r.json.code === "answers_full")).toBe(true);
    expect((await rows()).map((r) => r.n)).toEqual([1, 2, 3]);
    expect(mails).toHaveLength(ANSWERS_PER_NOTE);
  });
  it("a yes, a maybe or a choice about being counted, which is no note; a company that is closed; the demo company", async () => {
    const yes = await send(p.session, "yes", "answer"), off = await send(p.session, "off", "count"), real = await send(p.session, "[answers] are what I miss", undefined);
    for (const id of [yes, off]) expect(await answer(id)).toMatchObject({ status: 409, json: { code: "not_a_note" } });
    expect((await answer(real)).status).toBe(201);
    const theirs = await send(q.session); await c.env.sql.run("UPDATE tenants SET closed_at = ? WHERE id = ?", [c.clock.now.toISOString(), q.id]);
    expect(await answer(theirs, SAID, { id: q.id })).toMatchObject({ status: 409, json: { code: "company_closed" } });
    expect((await owner()).find((x) => x.id === theirs)).toMatchObject({ open: false, answers: [] });
    expect(await answer("fb_1", SAID, { id: "t_demo_company" })).toMatchObject({ status: 409, json: { code: "demo_company" } });
  });
});

describe("the answer", () => {
  it("stands under the company's own note, word for word, and with the owner: by whom, when and what became of the mail; no other company reads it", async () => {
    const note = await send(p.session), other = await send(q.session, "Nice", "idea"), said = '<img src=x onerror=alert(1)> & "so"';
    expect((await answer(note, said)).json).toMatchObject({ n: 1, text: said, mail: "sent" });
    const mine = await read(p.session);
    expect(mine.items.find((x) => x.id === note)!.answers).toEqual([{ text: said, at: c.clock.now.toISOString() }]);
    expect(JSON.stringify(mine)).not.toContain("legacy");
    expect(await read(q.session)).toEqual({ items: [expect.objectContaining({ id: other, answers: [] })], answered_at: null });
    expect((await owner()).find((x) => x.id === note)).toMatchObject({ open: true, answers: [{ n: 1, text: said, by: "legacy", mail: "sent" }] });
    expect((await owner()).find((x) => x.id === other)!.answers).toEqual([]);
  });
  it("is marked for whoever sent the note, not for a colleague and not for a key", async () => {
    const kim = await addPerson(c, "firm-one", p.session, "accountant", "Kim"), at = async (key: string) => (await c.req("GET", "/v1/home", { key })).json.answered_at;
    const hers = await send(kim.session);
    expect(await at(kim.session)).toBeNull();
    await answer(hers); const when = c.clock.now.toISOString();
    expect([await at(kim.session), await at(p.session), await at(p.key), await at(q.session)]).toEqual([when, null, null, null]);
    expect([(await read(kim.session)).answered_at, (await read(p.session)).answered_at]).toEqual([when, null]);
  });
  it("stays in the list, however many notes came after it", async () => {
    const note = await send(p.session); await answer(note);
    for (let i = 0; i < 60; i++) await c.env.sql.run("INSERT INTO pilot_feedback (tenant_id, id, by_actor, text, at) VALUES (?, ?, ?, 'later', ?)", [p.id, `fb_later${i}`, p.owner, new Date(c.clock.now.getTime() + (i + 1) * 1000).toISOString()]);
    const items = (await read(p.session)).items;
    expect(items).toHaveLength(51); expect(items.at(-1)).toMatchObject({ id: note, answers: [{ text: SAID }] });
  });
  it("takes the note off the list of what waits for an answer, that company's only", async () => {
    await pilotWindow(c.env.sql, p.id, c.clock.now); await pilotWindow(c.env.sql, q.id, c.clock.now);
    const note = await send(p.session), theirs = await send(q.session), open = async () => (await pilotEnds(c.env.sql, c.clock.now)).flatMap((x) => x.requests).filter((r) => !r.handled_at).map((r) => r.id).sort();
    expect(await open()).toEqual([note, theirs].sort());
    await answer(note, "", {}); expect(await open()).toHaveLength(2);
    await answer(note); expect(await open()).toEqual([theirs]);
  });
});

describe("the mail", () => {
  it("goes to whoever sent the note: that there is an answer and one link, never a word of either; in their own language", async () => {
    await answer(await send(p.session));
    expect(mails).toEqual([expect.objectContaining({ to: "sam@firm.example", tenant: p.id, ...answerMail(false, `${ORIGIN}/#/pilot`) })]);
    for (const w of ["last month", "IBAN", "Books", "October", "firm-one"]) expect(JSON.stringify(mails)).not.toContain(w);
    expect(mails[0]!.text.match(/https?:/g)).toHaveLength(1);
    await c.env.sql.run("UPDATE users SET language = 'nl' WHERE tenant_id = ?", [p.id]); await answer(await send(p.session, "Nog iets"), "Goed idee");
    expect(mails[1]).toMatchObject(answerMail(true, `${ORIGIN}/#/pilot`));
    // A note sent with a key its maker owns is that person's; a company that is no test company has no page Your pilot.
    await answer(await send(p.key, "By key", undefined), "Read"); expect(mails[2]!.to).toBe("sam@firm.example");
    const real = await c.tenant("firm-real"); await mailbox(real.id, "real@firm.example", real.owner); await answer(await send(real.session), SAID, { id: real.id });
    expect(mails[3]).toMatchObject({ to: "real@firm.example" }); expect(mails[3]!.text).toContain("/#/overview");
  });
  it("without an address none goes, nor to somebody who was switched off or to a key that is nobody's; the owner reads which, and the answer stands all the same", async () => {
    const say = async (note: string) => (await answer(note)).json.mail, kim = await addPerson(c, "firm-one", p.session, "accountant", "Kim"), hers = await send(kim.session), mine = await send(p.session);
    await mailbox(p.id, null); expect(await say(mine)).toBe("no_address");
    await mailbox(p.id, "kim@firm.example", kim.id); await c.env.sql.run("INSERT INTO people_access (tenant_id, user_id, deactivated_at, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (tenant_id, user_id) DO UPDATE SET deactivated_at = excluded.deactivated_at", [p.id, kim.id, c.clock.now.toISOString(), c.clock.now.toISOString()]);
    expect(await say(hers)).toBe("no_access");
    await c.env.sql.run("INSERT INTO pilot_feedback (tenant_id, id, by_actor, text, at) VALUES (?, 'fb_key', 'k_nobody', 'x', '2026-11-08')", [p.id]); expect(await say("fb_key")).toBe("no_address");
    expect(mails).toEqual([]);
    await mailbox(p.id, "sam@firm.example"); took = false; expect(await say(await send(p.session, "two"))).toBe("not_sent");
    delete c.env.alerts; expect(await say(await send(p.session, "three"))).toBe("no_provider");
    expect((await owner()).map((x) => x.answers[0]!.mail).sort()).toEqual(["no_access", "no_address", "no_address", "no_provider", "not_sent"]);
    expect((await read(p.session)).items.every((x) => x.answers.length === 1)).toBe(true);
  });
  it("keeps to the day's limit of one kind to one address: past it the answer stands and the owner reads that no mail went", async () => {
    c.env.alerts = { email: withLimits({ name: "fake", send: async (m) => { mails.push(m as (typeof mails)[number]); return { ok: true, status: 200, retryable: false }; } }, c.env.sql, { marks: true, clock: () => c.clock.now, pauseMs: 0 }) };
    let last = "";
    for (let i = 0; i <= MAILS_OF_ONE_KIND; i++) last = (await answer(await send(p.session, `note ${i}`))).json.mail as string;
    expect(mails).toHaveLength(MAILS_OF_ONE_KIND); expect(last).toBe("not_sent"); expect(await rows()).toHaveLength(MAILS_OF_ONE_KIND + 1);
  });
});

describe("whose it is", () => {
  it("is in the company's own copy and in the person's, and goes with the person, the colleague's stays", async () => {
    const kim = await addPerson(c, "firm-one", p.session, "accountant", "Kim"), hers = await send(kim.session, "Kim asks"), mine = await send(p.session);
    await answer(hers, "To Kim"); await answer(mine);
    expect((await exportTenant(c.env.sql, p.id)).note_answers).toEqual(expect.arrayContaining([expect.objectContaining({ text: "To Kim" }), expect.objectContaining({ text: SAID })]));
    expect((await exportTenant(c.env.sql, q.id)).note_answers).toEqual([]);
    const file = (await c.req("GET", "/v1/me/data", { key: kim.session })).json;
    expect(JSON.stringify(file)).toContain("To Kim"); expect(JSON.stringify(file)).not.toContain("October");
    await eraseUser(c.env.sql, p.id, kim.id, p.owner, c.clock.now);
    expect((await rows()).map((r) => r.note_id)).toEqual([mine]);
  });
  it("is deleted with the company, another company's is not", async () => {
    await pilotWindow(c.env.sql, p.id, c.clock.now); await answer(await send(p.session)); await answer(await send(q.session), SAID, { id: q.id });
    c.clock.now = new Date(c.clock.now.getTime() + 45 * DAY);
    expect(await offboardEndedPilot(c.env.sql, { tenantId: p.id, endedBefore: c.clock.now.toISOString(), now: c.clock.now })).not.toBeNull();
    await purgeExpired(c.env.sql, c.env.blobs, new Date(c.clock.now.getTime() + (OFFBOARD_GRACE_DAYS + 1) * DAY));
    expect([(await rows()).length, (await rows(q.id)).length]).toEqual([0, 1]);
  });
});

describe("the pages", () => {
  it("set every word as text, and keep what was opened in the person's own browser", () => {
    expect(COMPANY_JS).toContain("el('p','pffb-t',a.text)"); expect(PILOT_KEYS_JS).toContain("el('p','',a.text)");
    const fn = COMPANY_JS.slice(COMPANY_JS.indexOf("const NA={}"), COMPANY_JS.indexOf("function fbMine"));
    const kept = new Map<string, string>(), store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } }, who = { user: { id: "u_one" } };
    const page = (ME: object, localStorage: object) => new Function("ME", "localStorage", "document", `${fn}; return { naNew, naOpened };`)(ME, localStorage, { querySelectorAll: () => [] }) as { naNew(at: string | null): boolean; naOpened(at: string | null): void };
    const a = page(who, store); expect([a.naNew(null), a.naNew("2026-12-28T10:00:00Z")]).toEqual([false, true]);
    a.naOpened("2026-12-28T10:00:00Z"); expect(a.naNew("2026-12-28T10:00:00Z")).toBe(false); expect(a.naNew("2026-12-28T11:00:00Z")).toBe(true);
    expect(page(who, store).naNew("2026-12-28T10:00:00Z"), "the next visit").toBe(false); expect(page({ user: { id: "u_two" } }, store).naNew("2026-12-28T10:00:00Z"), "another person here").toBe(true);
    const deaf = page(who, { getItem: () => { throw new Error("no"); }, setItem: () => { throw new Error("no"); } }); deaf.naOpened("2026-12-28T10:00:00Z"); expect(deaf.naNew("2026-12-28T10:00:00Z"), "a browser that keeps nothing").toBe(false);
  });
});
