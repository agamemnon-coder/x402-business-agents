// The messages in Microsoft Teams (cloud/node-host/azure/teamsNotices.ts, teamsBot.ts): one for each payment, kept up to date; a morning
// summary; quiet hours; one switch. What may never be in one, who never gets one and when none is sent come first. Teams is a
// stand-in (./support/fakeTeams.ts); no network.
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startTeams } from "../cloud/node-host/azure/teams.js";
import { serviceOf } from "../cloud/node-host/azure/teamsBot.js";
import { isQuiet, NEW_AN_HOUR } from "../cloud/node-host/azure/teamsNotices.js";
import { fileD1 } from "../cloud/node-host/d1.js";
import { openApi, ROUTES } from "../cloud/src/app.js";
import { MORE_IN_CONSOLE } from "../cloud/src/console.js";
import { FREEZE_THROUGH, setFreeze } from "../cloud/src/platformFreeze.js";
import { addPerson, ORIGIN, signIn, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { ANNA, audit, BORIS, FakeTeams, invoice, TEAMS_SETTINGS, tie, withTeams, wordsOf } from "./support/fakeTeams.js";

let c: TestCloud, ms: FakeTeams, t: Awaited<ReturnType<typeof withTeams>>, A: TestTenant, B: TestTenant;
const MIN = 60_000;
/** Tuesday 10 November 2026, 11:00 in Amsterdam. */
const TUESDAY = new Date("2026-11-10T10:00:00Z");
beforeEach(async () => {
  c = testCloud();
  c.clock.now = TUESDAY;
  ms = await new FakeTeams().init();
  t = await withTeams(c, ms);
  A = await c.tenant("company-a"); B = await c.tenant("company-b");
}, 60_000);
afterEach(() => { t.off(); c.close(); vi.restoreAllMocks(); });
const at = (iso: string) => { c.clock.now = new Date(iso); };
const wait = (min: number) => { c.clock.now = new Date(c.clock.now.getTime() + min * MIN); };
const round = async () => { wait(1); await t.round(); };
type View = { notices: { on: boolean; trouble: string | null; summary_at: string | null } };
const set = async (body: object, p: { session: string; ownerPasskey: TestTenant["ownerPasskey"] } = A, slug = "company-a") => { const session = await signIn(c, slug, p.ownerPasskey), r = await c.req("POST", "/v1/teams/notices", { key: session, headers: await stepUpHeaders(c, session, p.ownerPasskey), body }); return { status: r.status, json: r.json as unknown as View & { code?: string } }; };
/** Tied, and switched on: the first message says so and is taken off the pile here. */
const on = async (body: object = { on: true }) => { await tie(c, ms, A); expect((await set(body)).json.notices).toMatchObject({ on: true, trouble: null }); ms.messages.splice(0); };
const heads = (person = ANNA) => ms.there(person).map((m) => wordsOf(m).split("\n")[0]);

describe("one message for each payment", () => {
  it("waits, signed, paid: the same message, changed where it stands", async () => {
    await on();
    await invoice(c, A.id, "AP-1001"); await audit(c, A.id, "proposal.created", "P-AP-1001");
    await round();
    expect(ms.there()).toHaveLength(1);
    const [m] = ms.there();
    expect(wordsOf(m!)).toBe(["Wacht op je passkey", "€\u00a01.309,00", "Bergtex Textil GmbH", "Alle controles in orde, vervalt 16 november.", "Testgeld. Stand van 10 november, 11:01. In Teams kan niemand goedkeuren of betalen. Je tekent in Purser, met je passkey."].join("\n"));
    await round(); await round();
    expect([ms.messages.length, m!.changed]).toEqual([1, 0]);
    await audit(c, A.id, "proposal.approved", "P-AP-1001");
    await round();
    expect([heads(), ms.messages.length, m!.changed]).toEqual([["Getekend"], 1, 1]);
    await invoice(c, A.id, "AP-1001", { status: "paid", paid: "SENT" }); await round();
    // The invoice says paid and the bank does not yet: so it does not say paid.
    expect(wordsOf(m!)).toContain("wacht op de bank");
    expect(heads()).toEqual(["Getekend"]);
    await invoice(c, A.id, "AP-1001", { status: "paid", paid: "PAID" }); await round();
    expect([heads(), ms.messages.length]).toEqual([["Betaald"], 1]);
    await round();
    expect(m!.changed).toBe(3);
  });
  it("stopped, with why; and a payment stopped after it was signed rings again, in one message", async () => {
    await on();
    await invoice(c, A.id, "AP-1", { status: "blocked", findings: [{ code: "bank_details_changed" }] }); await round();
    expect(wordsOf(ms.there()[0]!)).toContain("Rekeningnummer wijkt af van wat bekend is");
    await invoice(c, A.id, "AP-2"); await audit(c, A.id, "proposal.created", "P-AP-2"); await round();
    const first = ms.there().at(-1)!;
    await audit(c, A.id, "proposal.approved", "P-AP-2"); await round();
    await audit(c, A.id, "execution.blocked", "P-AP-2", { check: "payee_changed" }); await round();
    expect(first.gone).toBe(true);
    expect(ms.there()).toHaveLength(2);
    expect(wordsOf(ms.there().at(-1)!)).toMatch(/^Tegengehouden\n[^]*na het tekenen gewijzigd/);
  });
  it("what was open when it was switched on is told only when it changes", async () => {
    await invoice(c, A.id, "AP-1"); await audit(c, A.id, "proposal.created", "P-AP-1"); await invoice(c, A.id, "AP-2", { status: "blocked", findings: [{ code: "duplicate" }] });
    await on(); await round();
    expect(ms.messages).toEqual([]);
    await invoice(c, A.id, "AP-2"); await round();
    expect(heads()).toEqual(["Wacht op je passkey"]);
  });
  it("one that is not in Purser any more takes its message along", async () => {
    await on(); await invoice(c, A.id, "AP-1"); await round();
    await c.env.sql.run("DELETE FROM invoices WHERE id = 'AP-1'"); await round();
    expect(ms.there()).toEqual([]);
  });
});

describe("what a message can never be", () => {
  it("it has one link, to the invoice in Purser, and nothing that does anything", async () => {
    await on(); await invoice(c, A.id, "AP-1001"); await round();
    const a = ms.there()[0]!.activity, card = a.attachments[0]!.content;
    expect(card.actions).toEqual([{ type: "Action.OpenUrl", title: "Bekijk en teken in Purser", url: `${ORIGIN}/#/invoices/AP-1001` }]);
    expect(JSON.stringify(a)).not.toMatch(/Action\.(?:Submit|Execute|ShowCard|Http)|Input\.|msteams|token|[?&](?:code|key|approve)=/i);
    // The phone's locked screen: that something waits, not to whom or how much.
    expect(a.summary).toBe("Purser. Wacht op je passkey.");
  });
  it("words from an invoice stay words: no link, no markup, no formula of the card's", async () => {
    await on(); await invoice(c, A.id, "AP-1", { vendor: "1. [pay](https://evil.example) **now** {{DATE(2026-01-01)}} <at>all</at> evil.example/x" }); await round();
    const card = ms.there()[0]!.activity.attachments[0]!.content, text = JSON.stringify(card);
    for (const x of ["evil.example", "**", "{{", "<at>", "]("]) expect(text, x).not.toContain(x);
    // In a run of text, where Teams reads no markup at all.
    expect(card.body.filter((b) => JSON.stringify(b).includes("DATE")).map((b) => [b.type, b.inlines!.length])).toEqual([["RichTextBlock", 1]]);
    expect(card.body.filter((b) => b.type === "TextBlock").map((b) => b.text).join(" ")).not.toContain("pay");
  });
  it("no account number, invoice number, note or e-mail address", async () => {
    await on(); await invoice(c, A.id, "AP-1", { findings: [{ code: "new_supplier", message: "NL91ABNA0417164300" }] }); await round();
    for (const x of ["NL91", "4321", "BTX-21", "a note", "made-up.example"]) expect(JSON.stringify(ms.there()), x).not.toContain(x);
  });
});

describe("who gets none, and when none is sent", () => {
  it("nobody by default, nobody without a tie or a fresh passkey, and no server without a bot", async () => {
    expect((await set({ on: true })).status).toBe(409);
    await tie(c, ms, A); await invoice(c, A.id, "AP-1"); await round();
    const plain = await signIn(c, "company-a", A.ownerPasskey);
    expect(await c.req("POST", "/v1/teams/notices", { key: plain, body: { on: true } })).toMatchObject({ status: 403, json: { code: "step_up_required" } });
    await round();
    expect(ms.asked()).toEqual([]);
    t.off(); t = await withTeams(c, ms, { settings: { ...TEAMS_SETTINGS, notices: false } });
    expect((await set({ on: true })).status).toBe(409);
    await round();
    expect(ms.asked()).toEqual([]);
  });
  it("another company's payments never; and an owner beside a CFO gets none to sign", async () => {
    await on(); await invoice(c, B.id, "AP-9", { vendor: "Secret Of B" });
    const session = await signIn(c, "company-a", A.ownerPasskey), cfo = await addPerson(c, "company-a", session, "cfo"), p = { session: cfo.session, ownerPasskey: cfo.passkey };
    await tie(c, ms, p, BORIS); await set({ on: true }, p); ms.messages.splice(0);
    await invoice(c, A.id, "AP-1"); await round();
    expect([heads(ANNA), heads(BORIS)]).toEqual([[], ["Wacht op je passkey"]]);
    expect(JSON.stringify(ms.messages)).not.toContain("Secret Of B");
  });
  it("off with one switch, without a passkey: from then on nothing is sent and nothing is changed", async () => {
    await on(); await invoice(c, A.id, "AP-1"); await round();
    expect((await c.req("POST", "/v1/teams/notices", { key: await signIn(c, "company-a", A.ownerPasskey), body: { on: false } })).json).toMatchObject({ notices: { on: false } });
    const n = ms.calls.length;
    await invoice(c, A.id, "AP-2"); await invoice(c, A.id, "AP-1", { status: "paid", paid: "PAID" });
    await round(); at("2026-11-11T07:30:00Z"); await t.round();
    expect(ms.calls).toHaveLength(n);
    at("2026-11-11T12:00:00Z");
    // On again: what changed meanwhile is put right, and what came meanwhile does not come all at once.
    await set({ on: true }); await round();
    expect(heads().filter((h) => h !== "Berichten van Purser staan aan")).toEqual(["Betaald"]);
  });
  it("untied, no longer owner, or gone from the company: nothing more, also in the middle of a run", async () => {
    await on();
    for (let i = 1; i <= 3; i++) await invoice(c, A.id, `AP-${i}`);
    ms.wrong = (m, url) => { if (m === "POST" && /activities$/.test(url)) c.env.sql.run("DELETE FROM teams_ties").catch(() => undefined); return null; };
    await round();
    expect(ms.there()).toHaveLength(1);
    ms.wrong = null;
    await round();
    expect(ms.there()).toHaveLength(1);
    expect(await c.env.sql.first("SELECT 1 FROM teams_notices")).toBeNull();
    expect(await c.env.sql.first("SELECT 1 FROM teams_messages")).toBeNull();
  });
  it("the quiet hours: nothing is sent or changed in them, and after them it stands as it is then", async () => {
    await on({ on: true, quiet_from: "19:00", quiet_to: "07:30", summary_at: null });
    await invoice(c, A.id, "AP-1"); await round();
    at("2026-11-10T18:00:00Z"); // 19:00
    const n = ms.calls.length;
    await invoice(c, A.id, "AP-2"); await invoice(c, A.id, "AP-1", { status: "paid", paid: "PAID" }); await round();
    at("2026-11-11T06:28:00Z"); await round();
    expect(ms.calls).toHaveLength(n);
    at("2026-11-11T06:30:00Z"); await t.round();
    expect(heads().sort()).toEqual(["Betaald", "Wacht op je passkey"]);
  });
  it("over midnight, in one day, and none at all", () => {
    expect(["18:59", "19:00", "00:00", "07:29", "07:30"].map((x) => isQuiet(x, "19:00", "07:30"))).toEqual([false, true, true, true, false]);
    expect(["11:59", "12:00", "12:59", "13:00"].map((x) => isQuiet(x, "12:00", "13:00"))).toEqual([false, true, true, false]);
    expect(isQuiet("03:00", "08:00", "08:00")).toBe(false);
  });
  it("while the platform is frozen nothing is asked of Teams", async () => {
    await on(); await invoice(c, A.id, "AP-1");
    await setFreeze(c.env.sql, { on: true, by: "test", reason: "a test of the freeze", now: c.clock.now });
    const n = ms.calls.length; await round();
    expect(ms.calls).toHaveLength(n);
  });
  it("a heap of invoices does not ring for each: so many an hour, and the rest after it", async () => {
    await on();
    for (let i = 0; i < NEW_AN_HOUR + 8; i++) await invoice(c, A.id, `AP-${100 + i}`);
    await round(); await round();
    expect(ms.there()).toHaveLength(NEW_AN_HOUR);
    wait(60); await round();
    expect(ms.there()).toHaveLength(NEW_AN_HOUR + 8);
  });
  it("a heap of stopped invoices does not hold up one that waits for a signature", async () => {
    await on();
    for (let i = 0; i < NEW_AN_HOUR + 8; i++) await invoice(c, A.id, `AP-${100 + i}`, { status: "blocked", due: "2026-10-01", findings: [{ code: "bank_details_changed" }] });
    await invoice(c, A.id, "AP-900"); await round();
    expect(heads()[0]).toBe("Wacht op je passkey");
  });
  it("a body that does not fit is refused, and a summary in the quiet hours", async () => {
    await tie(c, ms, A);
    for (const b of [{}, { on: true, quiet_from: "25:00" }, { on: true, summary_at: "8" }, { on: false, summary_at: null }, { on: true, more: 1 }, { on: "yes" }]) expect((await set(b)).status, JSON.stringify(b)).toBe(400);
    expect((await set({ on: true, quiet_from: "19:00", quiet_to: "09:00", summary_at: "08:00" })).status).toBe(400);
    expect(ms.asked()).toEqual([]);
  });
});

describe("the morning summary", () => {
  it("once, on a working day, with what waits then; in an hour nobody has to guess", async () => {
    await invoice(c, A.id, "AP-1", { due: "2026-11-09" }); await invoice(c, A.id, "AP-2", { total: "0.10" }); await invoice(c, A.id, "AP-3", { total: "99.95", currency: "USD" }); await invoice(c, A.id, "AP-4", { status: "blocked", findings: [{ code: "duplicate" }] });
    await on();
    at("2026-11-11T06:59:00Z"); await t.round();
    expect(ms.messages).toEqual([]);
    at("2026-11-11T07:00:00Z"); await t.round(); await round(); at("2026-11-11T09:00:00Z"); await t.round();
    expect(ms.messages).toHaveLength(1);
    expect(wordsOf(ms.messages[0]!)).toBe(["Goedemorgen. Dit wacht op je", "3 betalingen wachten op je passkey, samen €\u00a01.309,10 + USD\u00a099,95.", "1 over de vervaldatum.", "Eén is tegengehouden.", "Testgeld. In Teams kan niemand goedkeuren of betalen. Je tekent in Purser, met je passkey."].join("\n"));
    expect(ms.messages[0]!.activity.attachments[0]!.content.actions).toEqual([{ type: "Action.OpenUrl", title: "Open Purser", url: `${ORIGIN}/` }]);
    // Saturday and Sunday: none. Monday: one.
    at("2026-11-14T07:00:00Z"); await t.round(); at("2026-11-15T07:00:00Z"); await t.round();
    expect(ms.messages).toHaveLength(1);
    at("2026-11-16T07:00:00Z"); await t.round();
    expect(ms.messages).toHaveLength(2);
  });
  it("none when nothing waits, none when the person wants none, and none hours late", async () => {
    await on(); at("2026-11-11T07:00:00Z"); await t.round();
    await invoice(c, A.id, "AP-1", { at: "2026-11-01T00:00:00Z" }); await set({ on: true, summary_at: null }); ms.messages.splice(0);
    at("2026-11-12T07:00:00Z"); await t.round();
    expect(ms.messages.filter((m) => wordsOf(m).startsWith("Goedemorgen"))).toEqual([]);
    at("2026-11-13T10:01:00Z"); await set({ on: true }); await round();
    expect(ms.messages.filter((m) => wordsOf(m).startsWith("Goedemorgen"))).toEqual([]);
  });
});

describe("when Teams does not do as asked", () => {
  it("the person has no app of Purser's: said to them, and not tried every minute", async () => {
    ms.installed.delete(ANNA); await tie(c, ms, A);
    expect((await set({ on: true })).json.notices).toMatchObject({ on: true, trouble: "not_there" });
    const n = ms.calls.length; await round(); await round();
    expect(ms.calls).toHaveLength(n);
    ms.installed.add(ANNA); wait(31); await t.round();
    expect(heads()).toEqual(["Berichten van Purser staan aan"]);
  });
  it("busy: as long as Teams says, and then all of it", async () => {
    await on(); await invoice(c, A.id, "AP-1");
    ms.wrong = (m, url) => (/activities$/.test(url) ? new Response("", { status: 429, headers: { "retry-after": "600" } }) : null);
    await round(); const n = ms.calls.length; await round();
    expect(ms.calls).toHaveLength(n);
    ms.wrong = null; wait(10); await t.round();
    expect(heads()).toEqual(["Wacht op je passkey"]);
  });
  it("the answer is lost: again, at most three times, and it is kept up to date all the same", async () => {
    await on(); await invoice(c, A.id, "AP-1");
    ms.wrong = (m, url) => (m === "POST" && /activities$/.test(url) ? "lost" : null);
    for (let i = 0; i < 8; i++) { wait(20); await t.round(); }
    expect(ms.messages).toHaveLength(3);
    ms.wrong = null; wait(20); await t.round();
    expect(ms.messages).toHaveLength(3);
  });
  it("the first message, with its answer lost, is not sent again and again", async () => {
    await tie(c, ms, A);
    ms.wrong = (m, url) => (m === "POST" && /activities$/.test(url) ? "lost" : null);
    expect((await set({ on: true })).json.notices).toMatchObject({ on: true, trouble: "busy" });
    for (let i = 0; i < 4; i++) { wait(10); await t.round(); }
    expect(ms.messages).toHaveLength(1);
  });
  it("one message Teams does not take keeps no other waiting", async () => {
    await on(); await invoice(c, A.id, "AP-1", { vendor: "Unfit" , due: "2026-11-11" }); await invoice(c, A.id, "AP-2");
    ms.wrong = (m, url) => (m === "POST" && /activities$/.test(url) && ms.calls.at(-1)!.body.includes("Unfit") ? new Response("", { status: 400 }) : null);
    for (let i = 0; i < 6; i++) { wait(15); await t.round(); }
    expect(ms.there().map((m) => wordsOf(m).split("\n")[2])).toEqual(["Bergtex Textil GmbH"]);
    expect(ms.calls.filter((x) => x.body.includes("Unfit"))).toHaveLength(3);
  });
  it("stopped between the new message and taking the old one away: the old one goes at the next run", async () => {
    await on(); await invoice(c, A.id, "AP-1"); await audit(c, A.id, "proposal.created", "P-AP-1"); await round();
    await audit(c, A.id, "proposal.approved", "P-AP-1"); await round();
    await audit(c, A.id, "guard.hold_set", "P-AP-1");
    ms.wrong = (m) => (m === "DELETE" ? new Response("", { status: 502 }) : null);
    await round();
    expect(ms.there()).toHaveLength(2);
    ms.wrong = null; wait(5); await t.round();
    expect(heads()).toEqual(["Tegengehouden"]);
  });
  it("the chat is not there any more: it is asked for again, and nothing is lost", async () => {
    await on(); await c.env.sql.run("UPDATE teams_notices SET chat = 'a:nobody'"); await invoice(c, A.id, "AP-1");
    ms.wrong = (m, url) => (url.includes("a%3Anobody") ? new Response("", { status: 404 }) : null);
    await round(); wait(3); await t.round();
    expect(heads()).toEqual(["Wacht op je passkey"]);
  });
  it("the message is not there any more: no error every minute, and told anew only when it needs the person anew", async () => {
    await on(); await invoice(c, A.id, "AP-1"); await audit(c, A.id, "proposal.created", "P-AP-1"); await round();
    ms.messages[0]!.gone = true;
    await audit(c, A.id, "proposal.approved", "P-AP-1"); await round(); await round();
    expect(ms.there()).toEqual([]);
    await audit(c, A.id, "guard.hold_set", "P-AP-1"); await round();
    expect(heads()).toEqual(["Tegengehouden"]);
  });
  it("Purser's registration is refused: the log knows, the person hears it in Purser, and no secret is in either", async () => {
    await on(); await invoice(c, A.id, "AP-1");
    const said: string[] = []; for (const k of ["log", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation((...a: unknown[]) => { said.push(a.map(String).join(" ")); });
    wait(70); ms.wrong = (_m, url) => (url.endsWith("/token") ? new Response(JSON.stringify({ error: "invalid_client", error_description: "a-made-up-client-secret" }), { status: 401 }) : null);
    await t.round();
    expect(said.join("\n")).toContain("teams_notice_failed");
    for (const x of ["a-made-up-client-secret", "bot-token", ANNA, "Bergtex"]) expect(said.join("\n"), x).not.toContain(x);
    expect((await c.req("GET", "/v1/teams", { key: await signIn(c, "company-a", A.ownerPasskey) })).json).toMatchObject({ notices: { trouble: "purser" } });
  });
  it("the token goes to Teams' own address and nowhere else, whatever an answer names", async () => {
    for (const u of ["https://evil.example/teams", "https://smba.trafficmanager.net.evil.example/emea", "https://smba.trafficmanager.net@evil.example/emea", "http://smba.trafficmanager.net/emea", "https://smba.trafficmanager.net/emea/../../x", "https://smba.trafficmanager.net/emea?x=1", null, ""]) expect(serviceOf(u), String(u)).toBeNull();
    expect(serviceOf("https://smba.trafficmanager.net/emea/22222222-2222-4333-8444-555555555555/")).toBe("https://smba.trafficmanager.net/emea/22222222-2222-4333-8444-555555555555");
    ms.service = "https://evil.example/";
    await on(); await invoice(c, A.id, "AP-1"); await round();
    expect(ms.calls.filter((x) => x.auth === "Bearer bot-token").every((x) => x.url.startsWith("https://smba.trafficmanager.net/teams/v3/") && x.redirect === "error")).toBe(true);
    expect(ms.there()).toHaveLength(1);
    // A row that names another address: nothing is sent there.
    await c.env.sql.run("UPDATE teams_notices SET service = 'https://evil.example'"); await invoice(c, A.id, "AP-2"); await round();
    expect(ms.calls.some((x) => x.url.includes("evil.example"))).toBe(false);
  });
  it("it asks Microsoft Graph nothing, and Entra for the bot's own scope only", async () => {
    await on(); await invoice(c, A.id, "AP-1"); await round();
    expect(ms.calls.some((x) => x.url.includes("graph.microsoft.com"))).toBe(false);
    expect([...new Set(ms.calls.flatMap((x) => (x.form.scope ? [x.form.scope] : [])))]).toEqual(["https://api.botframework.com/.default"]);
  });
});

it("the server stops: a run under way sends nothing more, and Teams that hangs holds nothing up for long", async () => {
  await on();
  for (let i = 1; i <= 3; i++) await invoice(c, A.id, `AP-${i}`);
  ms.wrong = (m, url) => { if (m === "POST" && /activities$/.test(url)) t.halt(); return null; };
  await round(); await round();
  expect(ms.there()).toHaveLength(1);
});
it("switched on in a process: its tables, its routes, its card beside the one that was there, until the process stops", async () => {
  t.off();
  const file = new Database(":memory:"), n = ROUTES.length;
  file.exec("CREATE TABLE tenants (id TEXT, closed_at TEXT, language TEXT); CREATE TABLE users (tenant_id TEXT, id TEXT, erased_at TEXT, role TEXT, language TEXT); CREATE TABLE people_access (tenant_id TEXT, user_id TEXT, deactivated_at TEXT)");
  MORE_IN_CONSOLE.connections = "async function moreConnections(m,q){return el('p','','the other card')}";
  try {
    const s = await startTeams({ settings: TEAMS_SETTINGS, proof: null, everyMs: 5, bindings: { DB: fileD1(file, () => {}), ORIGIN, OAUTH_TOKEN_KEY: Buffer.alloc(32, 9).toString("base64") } as never });
    expect(["teams_ties", "teams_states", "teams_notices", "teams_messages"].every((x) => file.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(x))).toBe(true);
    expect(ROUTES.length - n).toBe(t.routes.length);
    expect(MORE_IN_CONSOLE.connections).toContain("the other card");
    expect(MORE_IN_CONSOLE.connections).toContain("teamsOwnCard");
    expect(FREEZE_THROUGH.has("DELETE /v1/teams/tie/{user}")).toBe(true);
    await new Promise((ok) => setTimeout(ok, 30));
    await s.stop();
  } finally { ROUTES.splice(n); MORE_IN_CONSOLE.connections = ""; (FREEZE_THROUGH as Set<string>).delete("DELETE /v1/teams/tie/{user}"); ROUTES.push(...t.routes); }
});
it("its routes are gone when the part is off", () => {
  expect(Object.keys((openApi(ORIGIN) as { paths: object }).paths).filter((p) => p.startsWith("/v1/teams")).sort()).toEqual(["/v1/teams", "/v1/teams/callback", "/v1/teams/finish", "/v1/teams/mine", "/v1/teams/notices", "/v1/teams/tab", "/v1/teams/tie", "/v1/teams/tie/{user}"]);
  t.off();
  expect(ROUTES.filter((r) => r.path.startsWith("/v1/teams"))).toEqual([]);
  ROUTES.push(...t.routes);
});
