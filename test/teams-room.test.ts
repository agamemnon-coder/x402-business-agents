// Payment day in a chat of several in Teams (cloud/node-host/azure/teamsRoom.ts): first who can put it there and what is refused, and that the
// card tells nobody more than counts and totals; then the one card that changes along until all is paid. The chat itself comes from Teams' own
// event. Microsoft is a stand-in and so is the engine: nothing of this ran in a real Teams. Made-up invoices, no network.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { OFFER_MS, roomMessage } from "../cloud/node-host/azure/teamsRoom.js";
import type { PaydayEngine } from "../cloud/src/payday.js";
import { addPerson, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { ANNA, audit, BORIS, FakeTeams, invoice, ROOM, tie, withTeams, wordsOf } from "./support/fakeTeams.js";

// A Friday, one minute past nine in Amsterdam.
const FRIDAY = new Date("2026-11-13T08:01:00Z"), OTHER = "19:made-up-other@thread.v2";
let c: TestCloud, ms: FakeTeams, t: Awaited<ReturnType<typeof withTeams>>, A: TestTenant, B: TestTenant, down = false;
/** The engine's list, from the same rows the cloud's copy has. */
const engine = (id: string): PaydayEngine => ({ sync: async () => { if (down) throw new Error("away"); return {}; }, invoices: async () => (await c.env.sql.all<{ id: string; status: string; vendor: string; invoice_no: string; currency: string; total: string; due_date: string; body_json: string }>("SELECT * FROM invoices WHERE tenant_id = ?", [id])).map((r) => ({ ...r, findings: [], ...(JSON.parse(r.body_json) as object), status: r.status })) }) as unknown as PaydayEngine;
beforeEach(async () => {
  down = false; c = testCloud(); c.clock.now = FRIDAY; ms = await new FakeTeams().init(); ms.rooms.set(ROOM, new Set([ANNA, BORIS])); ms.rooms.set(OTHER, new Set([ANNA]));
  t = await withTeams(c, ms, { engine }); A = await c.tenant("company-a"); B = await c.tenant("company-b");
  await c.env.sql.run("UPDATE tenants SET language = 'en'", []); await c.env.sql.run("UPDATE users SET language = 'en'", []); await tie(c, ms, A);
  await c.env.sql.run("INSERT INTO payday_settings (tenant_id, weekday, hour, brief, set_by, set_at) VALUES (?, 5, 9, 0, 'x', '2026-11-01T09:00:00Z')", [A.id]);
}, 60_000);
afterEach(() => { t.off(); c.close(); });

const later = (ms_: number) => { c.clock.now = new Date(c.clock.now.getTime() + ms_); };
const event = async (action: string, a: Record<string, unknown> = {}, who = ANNA) => { const r = await c.req("POST", "/v1/teams/bot", { headers: { authorization: `Bearer ${await ms.botToken()}` }, body: ms.activity("", { type: "installationUpdate", action, ...ms.inRoom(), ...a }, who) }); expect(r.status).toBe(200); };
type Chat = { offer: { id: string } | null; room: { id: string; by: string; day: string | null; trouble: string | null } | null };
const view = async (x: Pick<TestTenant, "session"> = A) => (await c.req("GET", "/v1/teams", { key: x.session })).json.chat as Chat;
const yes = async (id: string, x: Pick<TestTenant, "session" | "ownerPasskey"> = A, fresh = true) => c.req("POST", "/v1/teams/room", { key: x.session, headers: fresh ? await stepUpHeaders(c, x.session, x.ownerPasskey) : {}, body: { id } });
const on = async () => { await event("add"); expect((await yes((await view()).offer!.id)).status).toBe(201); };
const shown = (room = ROOM) => ms.messages.filter((m) => m.room === room && m.person === "all" && !m.gone);
const words = () => wordsOf(shown()[0]!).replaceAll("\u00a0", " ");

describe("who puts it there", () => {
  it("Purser put in a chat shows nothing there: only the owner who did it gets a message, and only they can say yes", async () => {
    await invoice(c, A.id, "AP-1", { status: "ready" }); await event("add"); await t.round();
    expect(shown()).toEqual([]); expect(ms.there().map((m) => [m.person, m.room, wordsOf(m).split("\n")[0]])).toEqual([[ANNA, ROOM, "This chat can show your payment day."]]);
    expect((await view(B)).offer).toBeNull();
  });
  it("not without a fresh passkey, not by another owner, a CFO, a key or another company, not with a name that is made up, and not after a day", async () => {
    await event("add"); const { id } = (await view()).offer!;
    expect((await yes(id, A, false)).status).toBe(403);
    const cfo = await addPerson(c, "company-a", A.session, "cfo", "A cfo"), two = await addPerson(c, "company-a", A.session, "owner", "Another owner");
    expect((await yes(id, { session: cfo.session, ownerPasskey: cfo.passkey })).status).toBe(403); await tie(c, ms, { ...A, session: two.session, ownerPasskey: two.passkey } as TestTenant, BORIS);
    expect((await yes(id, { session: two.session, ownerPasskey: two.passkey })).status).toBe(404); expect((await view({ session: two.session })).offer).toBeNull();
    expect((await yes(id, B)).status).toBe(409); expect((await yes("made-up-id-1")).status).toBe(404); expect((await c.req("POST", "/v1/teams/room", { key: A.key, body: { id } })).status).toBe(403);
    later(OFFER_MS + 1); await t.round(); expect(await c.env.sql.all("SELECT 1 FROM teams_rooms")).toEqual([]);
    await t.round(); expect(shown()).toEqual([]);
  });
  it("somebody Purser does not know, or the CFO, who puts it in a chat: nothing is kept, and what they read is theirs alone", async () => {
    await event("add", {}, BORIS); expect(ms.messages.map((m) => [m.person, m.room])).toEqual([[BORIS, ROOM]]); expect(wordsOf(ms.messages[0]!)).toContain("I do not know you yet");
    const cfo = await addPerson(c, "company-a", A.session, "cfo", "A cfo"); await tie(c, ms, { ...A, session: cfo.session, ownerPasskey: cfo.passkey } as TestTenant, BORIS); later(61_000); await event("add", {}, BORIS);
    expect(wordsOf(ms.messages.at(-1)!)).toContain("Ask me one of these"); expect(await c.env.sql.all("SELECT 1 FROM teams_rooms")).toEqual([]);
  });
  it("not in the chat between the bot and one person, nor in a team's channel; and the event is Teams' own or nothing", async () => {
    for (const a of [{ conversation: { conversationType: "personal", id: `a:${ANNA}`, tenantId: "22222222-2222-4333-8444-555555555555" } }, { conversation: { conversationType: "channel", id: "19:x@thread.tacv2", tenantId: "22222222-2222-4333-8444-555555555555" } }]) await event("add", a);
    expect((await c.req("POST", "/v1/teams/bot", { headers: { authorization: `Bearer ${await ms.tabToken()}` }, body: ms.activity("", { type: "installationUpdate", action: "add", ...ms.inRoom() }) })).status).toBe(401);
    expect(await c.env.sql.all("SELECT 1 FROM teams_rooms")).toEqual([]);
  });
  it("one chat for a company, and a chat that shows one company's day is not taken over by another owner who adds Purser anew", async () => {
    await on(); await event("add", { ...ms.inRoom(OTHER) }); expect((await view()).offer).toBeNull(); const row = (await c.env.sql.first<{ id: string }>("SELECT id FROM teams_rooms WHERE chat = ?", [OTHER]))!; expect((await yes(row.id)).status).toBe(409);
    await tie(c, ms, B, BORIS); later(61_000); await event("add", {}, BORIS); expect((await view(B)).offer).toBeNull(); expect((await c.env.sql.first<{ tenant_id: string }>("SELECT tenant_id FROM teams_rooms WHERE chat = ?", [ROOM]))!.tenant_id).toBe(A.id);
  });
});

describe("what it tells", () => {
  it("counts and totals: no supplier, no number, no account, one link and no other button", async () => {
    await invoice(c, A.id, "AP-1", { status: "ready", vendor: "Bergtex Textil GmbH" }); await invoice(c, A.id, "AP-2", { status: "blocked", vendor: "Noordzee Kabels", findings: [{ code: "duplicate" }] }); await invoice(c, B.id, "AP-9", { status: "ready", total: "77777.00" });
    await on(); await t.round(); const all = JSON.stringify(shown()); expect(shown()).toHaveLength(1);
    expect(all).not.toMatch(/Bergtex|Noordzee|BTX-21|AP-\d|4321|NL91|77,777|Action\.(?:Submit|Execute|ShowCard|Http)|Input\./); expect(all.match(/Action\.OpenUrl/g)).toHaveLength(1);
    expect(words()).toBe("Payment day, 13 November\nEUR 1,309.00\nOne is ready.\n1 To sign | 0 On its way | 0 Paid\nStays behind: 1 stopped.\nTest money. Changed at 09:01. Signing is possible in Purser only, with your passkey.");
  });
  it("nothing before the hour, on another day, without a payment day, or when there is nothing to say", async () => {
    await on(); await t.round(); expect(shown()).toEqual([]);
    later(7 * 86_400_000 - 60 * 60_000); await invoice(c, A.id, "AP-1", { status: "ready", due: "2026-11-20" }); await t.round(); expect(shown()).toEqual([]);
    await c.env.sql.run("UPDATE payday_settings SET weekday = 3"); later(3 * 3_600_000); await t.round(); expect(shown()).toEqual([]);
    await c.env.sql.run("UPDATE payday_settings SET weekday = NULL"); await t.round(); expect(shown()).toEqual([]);
  });
});

describe("one card that changes along", () => {
  const paid = async (id: string) => { await invoice(c, A.id, id, { status: "paid", paid: "PAID", proposal: `P-${id}` }); };
  it("ready, waits for a passkey, signed, paid: the same card each time, and left alone when nothing changed", async () => {
    for (const id of ["AP-1", "AP-2"]) await invoice(c, A.id, id, { status: "ready" });
    await on(); await t.round(); const { id } = shown()[0]!; expect(words()).toContain("2 are ready."); await t.round(); expect(shown()[0]!.changed).toBe(0);
    for (const x of ["AP-1", "AP-2"]) { await invoice(c, A.id, x); await audit(c, A.id, "proposal.created", `P-${x}`); } later(60_000); await t.round(); expect(words()).toMatch(/2 wait for a passkey\.\n2 To sign \| 0 On its way \| 0 Paid/);
    for (const x of ["AP-1", "AP-2"]) await audit(c, A.id, "proposal.approved", `P-${x}`); later(60_000); await t.round(); expect(words()).toMatch(/Signed, 0 of 2 paid\.\n0 To sign \| 2 On its way \| 0 Paid/); expect(words()).not.toContain("passkey");
    await paid("AP-1"); later(60_000); await t.round(); expect(words()).toContain("Signed, 1 of 2 paid."); await paid("AP-2"); later(60_000); await t.round(); expect(words()).toContain("2 of 2 paid.");
    expect(shown().map((m) => [m.id, m.changed])).toEqual([[id, 4]]); await t.round(); expect(shown()[0]!.changed).toBe(4);
  });
  it("one that is stopped after all is never counted as paid", async () => { for (const id of ["AP-1", "AP-2"]) await invoice(c, A.id, id, { status: "ready" }); await on(); await t.round(); await paid("AP-1"); await invoice(c, A.id, "AP-2", { status: "blocked", findings: [{ code: "duplicate" }] }); await t.round(); expect(words()).toContain("1 of 2 paid."); expect(words()).toContain("Stays behind: 1 stopped."); });
  it("an invoice that comes in after the card is for the next one; the next payment day has its own card", async () => {
    await invoice(c, A.id, "AP-1", { status: "ready" }); await on(); await t.round(); await invoice(c, A.id, "AP-2", { status: "ready", due: "2026-11-20" }); await t.round(); expect(words()).toContain("One is ready.");
    later(7 * 86_400_000); await t.round(); expect(shown()).toHaveLength(2); expect(wordsOf(shown()[1]!)).toContain("Payment day, 20 November");
  });
  it("never the same card twice: not where nobody knows whether Teams took it. Where it surely did not, again later", async () => {
    await invoice(c, A.id, "AP-1", { status: "ready" }); await on(); ms.wrong = (m, u) => (m === "POST" && u.endsWith("/activities") ? "lost" : null); await t.round(); ms.wrong = null; later(3 * 60_000); await t.round(); expect(shown()).toHaveLength(1);
    later(7 * 86_400_000); ms.wrong = (m, u) => (m === "POST" && u.endsWith("/activities") ? new Response("", { status: 429 }) : null); await t.round(); expect(shown()).toHaveLength(1); ms.wrong = null; later(3 * 60_000); await t.round(); expect(shown()).toHaveLength(2);
  });
  it("an error of Purser's own after the card was posted: the day stays taken and no second card comes, and the one that nobody could note goes", async () => {
    await invoice(c, A.id, "AP-1", { status: "ready" }); await on(); const run = c.env.sql.run.bind(c.env.sql); let broke = 0;
    c.env.sql.run = async (q, p) => { if (/SET activity = \?/.test(q) && p?.[0] && !broke++) throw new Error("the disk is full"); return run(q, p); };
    try { await t.round(); } finally { c.env.sql.run = run; }
    expect(broke).toBe(1); expect(ms.messages.filter((m) => m.person === "all")).toHaveLength(1); expect(shown()).toEqual([]); later(3 * 60_000); await t.round(); await t.round(); expect(ms.messages.filter((m) => m.person === "all")).toHaveLength(1);
  });
  it("stopped by an owner at the very moment the card goes out: the card that came after goes as well", async () => {
    await invoice(c, A.id, "AP-1", { status: "ready" }); await on(); const { id } = (await view()).room!; let did = 0;
    const real = ms.fetch; ms.fetch = async (u, i) => { const r = await real(u, i); if (i.method === "POST" && u.endsWith("/activities") && !did++) expect((await c.req("DELETE", `/v1/teams/room/${id}`, { key: A.session })).status).toBe(200); return r; };
    t.off(); t = await withTeams(c, ms, { engine }); try { await t.round(); } finally { ms.fetch = real; }
    expect(did).toBe(1); expect(ms.messages.filter((m) => m.person === "all")).toHaveLength(1); expect(shown()).toEqual([]); expect(await c.env.sql.all("SELECT 1 FROM teams_rooms")).toEqual([]);
  });
  it("more that is stopped than can be counted: it says so, and no count", () => {
    const say = JSON.stringify(roomMessage({ bills: [], stopped: 2_000, unsure: 0, cut: true }, { day: "2026-11-13", now: FRIDAY, origin: "https://purser.example", lang: "en" }).activity); expect(say).toContain("There are too many to count here"); expect(say).not.toContain("2000");
  });
  it("an engine that does not answer: no card with a wrong count, and one as soon as it does", async () => { await invoice(c, A.id, "AP-1", { status: "ready" }); await on(); down = true; await t.round(); expect(shown()).toEqual([]); down = false; later(3 * 60_000); await t.round(); expect(shown()).toHaveLength(1); });
  it("a card that somebody took away is not put back that day", async () => { await invoice(c, A.id, "AP-1", { status: "ready" }); await on(); await t.round(); shown()[0]!.gone = true; await invoice(c, A.id, "AP-1"); await t.round(); await t.round(); expect(shown()).toEqual([]); });
});

describe("how it ends", () => {
  it("an owner or the CFO with one press, without a passkey: the card goes too, and nothing more is sent; another company's owner cannot", async () => {
    await invoice(c, A.id, "AP-1", { status: "ready" }); await on(); await t.round(); const { id } = (await view()).room!;
    expect((await c.req("DELETE", `/v1/teams/room/${id}`, { key: B.session })).status).toBe(404); expect(shown()).toHaveLength(1);
    const cfo = await addPerson(c, "company-a", A.session, "cfo", "A cfo"); expect((await c.req("DELETE", `/v1/teams/room/${id}`, { key: cfo.session })).status).toBe(200); expect(shown()).toEqual([]); later(60_000); await t.round(); expect(shown()).toEqual([]);
  });
  it("Purser taken out of the chat, the tie of that owner ended, or an owner no more: silence", async () => {
    await on(); await event("remove"); expect(await view()).toEqual({ offer: null, room: null });
    later(61_000); await on(); await c.req("DELETE", `/v1/teams/tie/${(await c.env.sql.first<{ user_id: string }>("SELECT user_id FROM teams_ties"))!.user_id}`, { key: A.session }); expect(await c.env.sql.all("SELECT 1 FROM teams_rooms")).toEqual([]);
    later(61_000); await tie(c, ms, A); await on(); await invoice(c, A.id, "AP-1", { status: "ready" }); await t.round(); expect(shown()).toHaveLength(1); await c.env.sql.run("UPDATE users SET role = 'cfo' WHERE tenant_id = ?", [A.id]); await t.round(); expect(shown()).toEqual([]); expect(await c.env.sql.all("SELECT 1 FROM teams_rooms")).toEqual([]);
  });
  it("the last card goes with the tie: untied, tied to another account, or its ninety days over; the same account again keeps it", async () => {
    await invoice(c, A.id, "AP-1", { status: "ready" }); await on(); await t.round(); expect(shown()).toHaveLength(1); later(61_000);
    await tie(c, ms, A); expect(shown()).toHaveLength(1); await tie(c, ms, A, BORIS); expect(shown()).toEqual([]); expect(await c.env.sql.all("SELECT 1 FROM teams_rooms")).toEqual([]);
    for (const end of [async () => { await c.req("DELETE", `/v1/teams/tie/${(await c.env.sql.first<{ user_id: string }>("SELECT user_id FROM teams_ties"))!.user_id}`, { key: A.session }); }, async () => { await c.env.sql.run("UPDATE teams_ties SET until = 1"); await t.round(); }]) { later(61_000); await tie(c, ms, A); await on(); await t.round(); expect(shown()).toHaveLength(1); await end(); expect(shown()).toEqual([]); }
  });
  it("the page in Purser says which chat, where Teams names it; its name is words", async () => {
    await event("add", { conversation: { ...(ms.inRoom().conversation as object), name: "Betalingen <b>juni</b>" } }); expect((await view()).offer).toMatchObject({ name: expect.stringMatching(/^Betalingen [^<>]*$/) as string }); later(61_000); await event("add"); expect((await view()).offer).toMatchObject({ name: "" });
  });
  it("where Teams does not let Purser write there any more, the page in Purser says so", async () => { await invoice(c, A.id, "AP-1", { status: "ready" }); await on(); ms.rooms.delete(ROOM); await t.round(); expect((await view()).room!.trouble).toBe("not_there"); });
});

it("in Dutch for a Dutch company, and no day without a bill says that one is paid", () => {
  const o = { day: "2026-11-13", now: FRIDAY, origin: "https://purser.example" }, none = roomMessage({ bills: [], stopped: 2, unsure: 1 }, { ...o, lang: "nl" });
  expect(JSON.stringify(none.activity)).toMatch(/Betaaldag, 13 november.*Er staat niets klaar\..*Blijft liggen: 2 tegengehouden, 1 die al betaald kan zijn\./); expect(JSON.stringify(none.activity)).not.toContain("betaald.\"");
});
