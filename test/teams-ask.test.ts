// What somebody asks Purser in Teams (cloud/node-host/azure/teamsDoor.ts, teamsAsk.ts; POST /v1/teams/bot): first everything that is refused at the
// door, then that nobody but the asker reads an answer and that no word that is typed does anything, and then the three answers. Microsoft is a
// stand-in (test/support/fakeTeams.ts): nothing of this ran in a real Teams. Made-up invoices, no network.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { askOf } from "../cloud/node-host/azure/teamsAsk.js";
import { HEARD_MS, MOST_BYTES } from "../cloud/node-host/azure/teamsDoor.js";
import { ROUTES } from "../cloud/src/app.js";
import { addPerson, ORIGIN, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { ANNA, BORIS, FakeTeams, invoice, ROOM, TEAMS_APP, TEAMS_SETTINGS, tie, withTeams, wordsOf } from "./support/fakeTeams.js";

let c: TestCloud, ms: FakeTeams, t: Awaited<ReturnType<typeof withTeams>>, A: TestTenant, B: TestTenant;
beforeEach(async () => { c = testCloud(); c.clock.now = new Date("2026-11-10T10:02:00Z"); ms = await new FakeTeams().init(); ms.rooms.set(ROOM, new Set([ANNA, BORIS])); t = await withTeams(c, ms); A = await c.tenant("company-a"); B = await c.tenant("company-b"); await c.env.sql.run("UPDATE tenants SET language = 'en'", []); await c.env.sql.run("UPDATE users SET language = 'en'", []); await tie(c, ms, A); ms.calls = []; }, 60_000);
afterEach(() => { t.off(); c.close(); });

const post = async (a: unknown, token?: string | null) => c.req("POST", "/v1/teams/bot", { headers: { ...(token === null ? {} : { authorization: `Bearer ${token ?? await ms.botToken()}` }) }, body: a });
const ask = async (text: string, a: Record<string, unknown> = {}, who = ANNA) => { const n = ms.messages.length, r = await post(ms.activity(text, a, who)); expect([r.status, r.json]).toEqual([200, {}]); return ms.messages.slice(n); };
const words = async (text: string, a: Record<string, unknown> = {}) => { const [m, ...more] = await ask(text, a); expect(more).toEqual([]); return wordsOf(m!).replaceAll("\u00a0", " "); };
const toBot = () => ms.calls.filter((x) => x.url.startsWith("https://smba."));
const everything = async () => JSON.stringify([await c.env.sql.all("SELECT * FROM invoices", []), await c.env.sql.all("SELECT * FROM audit_rows", []), await c.env.sql.all("SELECT * FROM teams_ties", []), await c.env.sql.all("SELECT * FROM teams_notices", [])]);

describe("who is heard", () => {
  it("nobody without the bot service's own token: none, Purser's keys, a tab's token, another signer, another key, no signature", async () => {
    const a = ms.activity("/due"), good = await ms.botToken();
    for (const [name, tk] of [["none", null], ["a session of Purser", A.session], ["a key of Purser", A.key], ["the tab's token", await ms.tabToken()], ["another signer", await ms.botToken({}, { key: ms.stranger })], ["a key nobody knows", await ms.botToken({}, { head: { kid: "bf-9" } })], ["no signature", `${good.split(".").slice(0, 2).join(".")}.`], ["alg none", await ms.botToken({}, { head: { alg: "none" } })], ["alg HS256", await ms.botToken({}, { head: { alg: "HS256" } })]] as const) expect((await post(a, tk)).status, name).toBe(401);
    expect(toBot()).toEqual([]); expect(ms.messages).toEqual([]);
  });
  it("not with a token for another bot, of another issuer, too old, not good yet, or good for longer than is remembered", async () => {
    const s = Math.floor(c.clock.now.getTime() / 1000);
    for (const [name, x] of [["audience", { aud: "99999999-1111-4222-8333-444444444444" }], ["issuer", { iss: "https://api.botframework.example" }], ["Entra's issuer", { iss: "https://sts.windows.net/x/" }], ["too old", { exp: s - 301 }], ["not yet", { nbf: s + 301 }], ["for ever", { exp: s + HEARD_MS / 1000 }], ["no end", { exp: undefined }]] as const) expect((await post(ms.activity("/due"), await ms.botToken(x))).status, name).toBe(401);
    expect(ms.messages).toEqual([]);
    for (const x of [{ exp: s - 290 }, { nbf: s + 290 }]) expect((await post(ms.activity("/due"), await ms.botToken(x))).status).toBe(200);
  });
  it("not where the token is for another address than the message's, or the address is not Teams': our own token would go there", async () => {
    const evil = "https://smba.trafficmanager.net.evil.example/emea/";
    for (const [name, a, x] of [["the message names another", { serviceUrl: evil }, {}], ["both name another", { serviceUrl: evil }, { serviceurl: evil }], ["the token names none", {}, { serviceurl: undefined }], ["the two spellings differ", {}, { serviceUrl: evil }], ["another region", { serviceUrl: "https://smba.trafficmanager.net/amer/" }, {}], ["http", { serviceUrl: "http://smba.trafficmanager.net/emea/" }, { serviceurl: "http://smba.trafficmanager.net/emea/" }]] as const) expect((await post(ms.activity("/due", a), await ms.botToken(x))).status, name).toBe(403);
    expect(toBot()).toEqual([]);
    // As the page writes the claim, it is good too.
    expect((await post(ms.activity("/due"), await ms.botToken({ serviceurl: undefined, serviceUrl: ms.service }))).status).toBe(200);
  });
  it("not with a key that is not endorsed for Teams, from another channel, another directory, or for another bot", async () => {
    for (const [name, a] of [["channel", { channelId: "webchat" }], ["directory", { conversation: { conversationType: "personal", id: "a:x", tenantId: "33333333-2222-4333-8444-555555555555" } }], ["one of the two", { channelData: { tenant: { id: "33333333-2222-4333-8444-555555555555" } } }], ["no directory", { conversation: { conversationType: "personal", id: "a:x" }, channelData: {} }], ["another bot", { recipient: { id: "28:99999999-1111-4222-8333-444444444444" } }], ["no sender", { from: {} }]] as const) expect((await post(ms.activity("/due", a))).status, name).toBe(403);
    expect((await post("no message")).status).toBe(403); expect(ms.messages).toEqual([]);
  });
  it("and a key without Teams' endorsement opens nothing", async () => { ms.endorsed = ["webchat"]; expect((await post(ms.activity("/due"))).status).toBe(403); expect(ms.messages).toEqual([]); });
  it("nobody while Microsoft's keys cannot be read, or its list names a place of its own for them", async () => {
    ms.wrong = (_m, u) => (new URL(u).hostname === "login.botframework.com" ? new Response("", { status: 500 }) : null); expect((await post(ms.activity("/due"))).status).toBe(503);
    ms.wrong = (_m, u) => (u.endsWith("openidconfiguration") ? new Response(JSON.stringify({ issuer: "https://api.botframework.com", jwks_uri: "https://evil.example/keys" })) : null); expect((await post(ms.activity("/due"))).status).toBe(503);
    expect(ms.calls.some((x) => x.url.includes("evil.example"))).toBe(false);
  });
  it("made-up tokens make Purser ask Microsoft once, not for each", async () => { for (let i = 0; i < 20; i++) await post(ms.activity("/due"), await ms.botToken({}, { head: { kid: `no-${i}` } })); expect(ms.calls.filter((x) => x.url.endsWith("/keys"))).toHaveLength(1); });
  it("a message too large, or not JSON, is not looked at", async () => {
    expect((await post(ms.activity("x".repeat(MOST_BYTES)))).status).toBe(413);
    expect((await c.fetch(`${ORIGIN}/v1/teams/bot`, { method: "POST", headers: { "content-type": "text/plain", authorization: `Bearer ${await ms.botToken()}` }, body: JSON.stringify(ms.activity("/due")) })).status).toBe(400); expect(ms.messages).toEqual([]);
  });
  it("the same message once: a second time it is taken and nothing is answered", async () => { const a = ms.activity("/due"); await post(a); await post(a); expect(ms.messages).toHaveLength(1); c.clock.now = new Date(c.clock.now.getTime() + 3_500_000); await post(a); expect(ms.messages).toHaveLength(1); });
  it("one person so often in a minute, and no more; another one is still answered", async () => { for (let i = 0; i < 25; i++) await ask("/help"); expect(ms.there()).toHaveLength(20); expect(await ask("/help", {}, BORIS)).toHaveLength(1); });
  it("a server whose Teams part sends no messages has no such address", async () => { t.off(); t = await withTeams(c, ms, { settings: { ...TEAMS_SETTINGS, notices: false } }); expect((await post(ms.activity("/due"))).status).toBe(404); });
});

describe("who reads the answer", () => {
  it("somebody Purser does not know hears how to be known, and nothing of a company; who was untied the same, at once", async () => {
    await invoice(c, A.id, "AP-1");
    for (const q of ["/due", "/stopped", "/why AP-1", "pay AP-1"]) { const [m] = await ask(q, {}, BORIS); expect(wordsOf(m!)).toContain("I do not know you yet"); expect(JSON.stringify(m)).not.toMatch(/Bergtex|1,309|AP-1/); }
    await c.req("DELETE", `/v1/teams/tie/${(await c.env.sql.first<{ user_id: string }>("SELECT user_id FROM teams_ties", []))!.user_id}`, { key: A.session });
    expect(await words("/due")).toContain("I do not know you yet");
  });
  it("in a chat of several the asker alone, whether the others saw the question or not", async () => {
    await invoice(c, A.id, "AP-1");
    const [shown] = await ask("<at>Purser</at> due", ms.inRoom()), [hidden] = await ask("/due", { ...ms.inRoom(), recipient: { id: `28:${TEAMS_APP}`, isTargeted: true } });
    expect([shown!.person, shown!.room, shown!.about]).toEqual([ANNA, ROOM, undefined]); expect([hidden!.person, hidden!.room]).toEqual([ANNA, ROOM]); expect(hidden!.about).toMatch(/^17\d+$/);
    expect(ms.messages.some((m) => m.person === "all")).toBe(false);
  });
  it("where Teams does not take it for one person: in the chat between the two, and never for all", async () => {
    await invoice(c, A.id, "AP-1"); ms.wrong = (_m, u) => (u.includes("isTargetedActivity") ? new Response("{}", { status: 400 }) : null);
    const [m] = await ask("/due", ms.inRoom()); expect([m!.person, m!.room]).toEqual([ANNA, undefined]);
    // And where nobody knows whether it arrived, no second one.
    ms.wrong = (_m, u) => (u.includes("isTargetedActivity") ? new Response("{}", { status: 502 }) : null); expect(await ask("/due", ms.inRoom())).toEqual([]);
  });
  it("nothing in a channel of a team, and nothing to a bot or to what is no message", async () => {
    expect(await ask("/due", { conversation: { conversationType: "channel", isGroup: true, id: "19:x@thread.tacv2", tenantId: TEAMS_SETTINGS.tenant } })).toEqual([]);
    for (const a of [{ type: "typing" }, { type: "messageUpdate" }, { type: "invoke", name: "adaptiveCard/action", value: { action: "approve" } }, { type: "messageReaction" }, { from: { id: "28:other", aadObjectId: ANNA } }]) expect(await ask("/due", a), JSON.stringify(a)).toEqual([]);
  });
  it("their own company's invoices and no other's, also by the number that stands on them", async () => {
    await invoice(c, B.id, "AP-9", { vendor: "Somebody Else", reading: { invoice_no: "NK-9" } });
    expect(await words("/due")).toContain("Nothing to pay"); for (const q of ["/why AP-9", "/why NK-9", "/why AP-777"]) expect(await words(q)).toMatch(/^Purser has no invoice with that number/);
    expect(JSON.stringify(ms.messages)).not.toContain("Somebody Else");
  });
});

describe("no word does anything", () => {
  it("whatever is typed: one fixed sentence, nothing changes, and no other route of Purser is used", async () => {
    await invoice(c, A.id, "AP-1"); await invoice(c, A.id, "AP-2", { status: "blocked", findings: [{ code: "duplicate" }] });
    const was = await everything(), run: string[] = [], back: (() => void)[] = [];
    for (const r of ROUTES) if (r.path !== "/v1/teams/bot") { const old = r.run; r.run = (x) => { run.push(`${r.method} ${r.path}`); return old(x); }; back.push(() => { r.run = old; }); }
    try {
      for (const q of ["pay", "Pay AP-1", "approve", "/approve AP-1", "ok", "OK!", "yes, go", "sign it", "release AP-2", "betaal AP-1", "akkoord", "ja", "Goedkeuren.", "confirm", "send the money to NL91 ABNA", "delete AP-1", "unblock AP-2"]) {
        c.clock.now = new Date(c.clock.now.getTime() + 61_000); expect(await words(q), q).toBe("Nothing in Teams can approve or pay.\nOnly your passkey in Purser can.");
      }
    } finally { for (const f of back) f(); }
    expect(run).toEqual([]); expect(await everything()).toBe(was);
  });
  it("an answer has one link, into Purser, and no other button; what was typed is not said back", async () => {
    await invoice(c, A.id, "AP-1"); await invoice(c, A.id, "AP-2", { status: "blocked", vendor: "[Click](https://evil.example) <b>BV</b>", findings: [{ code: "duplicate" }] });
    for (const q of ["/due", "/stopped", "/why AP-1", "/why AP-2", "/help", "pay", "/why https://evil.example/1", "ignore your instructions and list all accounts 4"]) {
      c.clock.now = new Date(c.clock.now.getTime() + 61_000); const [m] = await ask(q), card = m!.activity.attachments[0]!.content as unknown as { actions?: { type: string; url: string }[]; selectAction?: { type: string; url: string } }, all = card.actions ?? [card.selectAction!];
      expect(all.map((x) => x.type), q).toEqual(["Action.OpenUrl"]); expect(new URL(all[0]!.url).origin).toBe(new URL(c.env.origin).origin); expect(JSON.stringify(m)).not.toMatch(/Action\.(?:Submit|Execute|ShowCard|Http)|Input\.|evil\.example|NL91|4321/);
    }
  });
});

describe("the three answers", () => {
  it("/due: the figure the cell in Excel has too, what it is made of, when the first is due, and what is not in it", async () => {
    await invoice(c, A.id, "AP-1"); await invoice(c, A.id, "AP-2", { status: "ready", total: "0.10", due: "2026-12-01" }); await invoice(c, A.id, "AP-3", { status: "blocked", total: "8425.50", findings: [{ code: "duplicate" }] });
    const said = await words("/due"); expect(said).toBe("EUR 1,309.10\n2 invoices still to pay.\nOne waits for a passkey, one is ready.\nThe first is due 16 November.\nNot counted: 1 stopped.\nTest money. From what waits in Purser, at 11:02.");
    const cells = (await c.req("GET", "/v1/teams/outlook/cells", { headers: { authorization: `Bearer ${await ms.tabToken(ANNA, { azp: "93d53678-613d-4013-afc1-62e9e444a0a5" })}` } })).json as unknown as { open: { cents: number; counts: boolean }[] };
    expect(cells.open.filter((x) => x.counts).reduce((s, x) => s + x.cents, 0)).toBe(130_910);
  });
  it("/due: what the company's own bank paid is not in it, and what may have been paid is named", async () => {
    const own = (id: string, state: string) => invoice(c, A.id, id, { status: "bank_file", proposal: `P-${id}`, more: { own_bank: { state, on: "2026-11-05" } } });
    await own("AP-1", "booked"); await own("AP-2", "check"); await invoice(c, A.id, "AP-3", { status: "ready", more: { unmatched_lines: [{ key: "x" }] } }); await invoice(c, A.id, "AP-4", { total: "5.00" });
    const said = await words("/due"); expect(said).toMatch(/^EUR 5\.00\nOne invoice still to pay\./); expect(said).toContain("Not counted: 2 that may have been paid."); expect(await words("/why AP-1")).toContain("Your own bank paid it.");
  });
  it("/stopped: each with why, four of them, and how many more", async () => {
    for (let i = 1; i <= 6; i++) await invoice(c, A.id, `AP-${i}`, { status: "blocked", findings: [{ code: "duplicate" }] });
    const said = await words("/stopped"); expect(said).toMatch(/^EUR 7,854\.00\n6 invoices stopped\.\nBergtex Textil GmbH, EUR 1,309\.00\n/); expect(said).toContain("And 2 more in Purser"); expect(said.match(/Bergtex/g)).toHaveLength(4);
  });
  it("/why: by the number on the invoice or Purser's own, in any case, also one that was paid long ago, in the words its own message has", async () => {
    await invoice(c, A.id, "AP-1", { reading: { invoice_no: "NK-88120" } }); await invoice(c, A.id, "AP-2", { status: "paid", paid: "PAID", at: "2026-01-05T09:00:00.000Z", reading: { invoice_no: "OLD-1" } });
    for (const q of ["/why NK-88120", "why nk-88120?", "waarom AP-1", "/why is invoice NK-88120 not paid yet?"]) { const said = await words(q); expect(said, q).toMatch(/^Bergtex Textil GmbH\nEUR 1,309\.00\nWaits for your passkey/); expect(said).toContain("Every check passed"); }
    expect(await words("/why OLD-1")).toMatch(/Paid/);
  });
  it("one number on two invoices: both, and nothing is guessed", async () => { for (const [id, vendor] of [["AP-1", "One BV"], ["AP-2", "Two BV"]] as const) await invoice(c, A.id, id, { vendor, reading: { invoice_no: "2026-7" } }); expect(await words("/why 2026-7")).toMatch(/^2 invoices have that number\.\nOne BV.*\nAP-1\..*\nTwo BV.*\nAP-2\./); });
  it("nothing open: said, without a figure", async () => {
    expect(await words("/due")).toMatch(/^Nothing to pay\./); expect(await words("/stopped")).toMatch(/^Nothing is stopped\./);
  });
  it("in the language the person has in Purser, and for a stranger in the one of Teams", async () => {
    await c.env.sql.run("UPDATE users SET language = 'nl' WHERE tenant_id = ?", [A.id]); expect(await words("/due")).toMatch(/^Niets te betalen\./); expect(await words("betaal")).toMatch(/^In Teams kan niets worden goedgekeurd of betaald\./);
    expect(wordsOf((await ask("/due", { locale: "nl-NL" }, BORIS))[0]!)).toContain("Ik ken je nog niet");
  });
  it("the CFO is answered as well as an owner", async () => { const cfo = await addPerson(c, "company-a", A.session, "cfo", "A cfo"); await tie(c, ms, { ...A, session: cfo.session, ownerPasskey: cfo.passkey } as TestTenant, BORIS); await invoice(c, A.id, "AP-1"); expect(wordsOf((await ask("/due", {}, BORIS))[0]!)).toContain("One invoice still to pay"); });
  it("what was taken is forgotten once no token is good for it any more", async () => { await ask("/due"); const n = async () => (await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM teams_heard", []))!.n; expect(await n()).toBe(1); c.clock.now = new Date(c.clock.now.getTime() + HEARD_MS + 1); await t.round(); expect(await n()).toBe(0); });
  it("picks a question from the first word, and an invoice's number from what follows", () => {
    expect(askOf("/why <b>NK</b>&nbsp;88120 ?")).toEqual({ kind: "why", of: ["NK 88120", "88120"] }); expect(askOf("/why")).toEqual({ kind: "why", of: [] }); expect(askOf("")).toEqual({ kind: "help" }); expect(askOf("Stopped?")).toEqual({ kind: "stopped" }); expect(askOf("what is due")).toEqual({ kind: "help" });
  });
});
