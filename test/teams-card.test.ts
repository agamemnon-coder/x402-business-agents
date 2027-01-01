// The Teams card on the console's Connections page (cloud/node-host/azure/teamsCard.ts): alone, and beside Microsoft 365's. Without a host
// that switches it on the page has nothing of it (cloud/src/console.ts MORE_IN_CONSOLE), so the live product is as it was.
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { M365_CARD_JS } from "../cloud/node-host/azure/m365Card.js";
import { teamsCard } from "../cloud/node-host/azure/teamsCard.js";
import { SAYS } from "../cloud/node-host/azure/teamsWords.js";
import { consolePage, MORE_IN_CONSOLE } from "../cloud/src/console.js";
import { PORTAL_BUDGET } from "../cloud/src/parts/budget.js";
import { cutPage } from "../cloud/src/parts/page.js";
import { buttons, byId, me, no, ok, openConsole, press, settle, tags } from "./support/consoleRun.js";
import type { FakeElement } from "./support/fakeDom.js";
import type { PageAnswer } from "./support/pageScript.js";

const page = () => consolePage("PORTAL-NONCE", { origin: "https://app.example.invalid", rpId: "app.example.invalid", mailDomain: "", engine: true } as never);
beforeEach(() => { MORE_IN_CONSOLE.connections = teamsCard(""); });
afterEach(() => { MORE_IN_CONSOLE.connections = ""; });

const NOTICES = { on: false, quiet_from: "19:00", quiet_to: "07:30", summary_at: "08:00", trouble: null, sent_at: null };
const OFF = { me: null, others: [], notices: NOTICES }, ME = { user: "u_anna", name: "Anna", account: "anna@made-up.example", tied_at: "2026-11-08T12:00:00Z", until: "2027-02-06T12:00:00Z" };
const ON = { me: ME, others: [{ ...ME, user: "u_carla", name: "Carla <img>", account: null }], notices: { ...NOTICES, on: true } };
type Card = (m: object, q?: URLSearchParams) => Promise<FakeElement>;
const OWNER = { kind: "session", role: "owner" };
async function card(state: () => unknown, o: { lang?: "en" | "nl"; m?: object; q?: URLSearchParams; answers?: Record<string, (body?: string) => PageAnswer> } = {}): Promise<{ card: FakeElement; asked: string[] }> {
  const asked: string[] = [];
  const { f } = openConsole<{ f: Card }>("{f:moreConnections}", (method, path, body) => {
    if (/teams|m365/.test(path)) asked.push(`${method} ${path}${body ? ` ${body}` : ""}`);
    const own = o.answers?.[`${method} ${path}`];
    if (own) return own(body);
    if (path === "/v1/me") return me();
    if (path === "/v1/teams") return ok(state());
    return undefined;
  }, { lang: o.lang ?? "en" });
  const el = await f(o.m ?? OWNER, o.q);
  await settle();
  return { card: el, asked };
}

it("no host switches it on: not one letter of it on the page; with it, it loads with the Connections page only", async () => {
  MORE_IN_CONSOLE.connections = "";
  for (const word of ["teamsOwnCard", "TEAMS_W", "Purser in Teams"]) expect(page(), word).not.toContain(word);
  MORE_IN_CONSOLE.connections = teamsCard("");
  const p = await cutPage(page());
  expect(String(p.shell.nl.body)).not.toContain("teamsOwnCard");
  expect([...p.late].filter(([, f]) => String(f.nl.body).includes("function teamsOwnCard"))).toHaveLength(1);
  expect(gzipSync(teamsCard(""), { level: 9 }).length).toBeLessThan(PORTAL_BUDGET.screen);
}, 60_000);
it("beside Microsoft 365's card: both are there, each with its own answers, and putting it there twice adds nothing", async () => {
  MORE_IN_CONSOLE.connections = teamsCard(M365_CARD_JS);
  expect(teamsCard(MORE_IN_CONSOLE.connections)).toBe(MORE_IN_CONSOLE.connections);
  const { card: el } = await card(() => OFF, { answers: { "GET /v1/m365": () => no(502, "Microsoft did not answer as expected; try again in a few minutes"), "GET /v1/alerts": () => ok({ targets: [] }) } });
  expect(byId(el, "m365")).toBeTruthy(); expect(byId(el, "teams")).toBeTruthy();
  const p = await cutPage(page());
  expect([...p.late].filter(([, f]) => String(f.nl.body).includes("function teamsOwnCard"))).toHaveLength(1);
}, 60_000);

describe("the card", () => {
  it("nobody but a signed-in owner or CFO sees it", async () => {
    for (const m of [{ kind: "key", role: "owner" }, { ...OWNER, demo: true }]) expect((await card(() => OFF, { m })).asked, JSON.stringify(m)).toEqual([]);
    expect((await card(() => OFF, { m: { kind: "session", role: "cfo" } })).asked).toEqual(["GET /v1/teams"]);
  });
  it("not tied: says what Teams will show and that nothing there approves; no message can be switched on yet", async () => {
    const { card: el } = await card(() => OFF);
    expect(buttons(el)).toEqual(["Tie my Teams account"]);
    expect(el.textContent).toContain("Tie your Teams account.");
    expect(el.textContent).toContain("Of an account number only the last four");
  });
  it("tied: until when, one switch for the messages, and an owner can end somebody else's", async () => {
    let state: object = ON;
    const { card: el, asked } = await card(() => state, { answers: { "POST /v1/teams/notices": () => { state = { ...ON, notices: NOTICES }; return ok(state); }, "DELETE /v1/teams/tie/u_carla": () => { state = { ...ON, others: [] }; return ok(state); } } });
    // Two things in one glance, and what is set of each behind it, shut until it is pressed.
    expect(buttons(el).map((b) => b.replace(/\u00a0/g, " "))).toEqual([expect.stringMatching(/^MessagesNothing sent yet.*On$/), expect.stringMatching(/^The tab.*Until .*On$/), "Save", "Switch messages off", "Tie again", "Untie", "Also tied in this company (1)", "Untie"]);
    const [msg] = tags(el, "button"), panel = byId(el, "teams-msg") as unknown as { hidden: boolean };
    expect(panel.hidden).toBe(true); await press(msg); expect(panel.hidden).toBe(false);
    expect(el.textContent).toContain("Carla <img>");
    await press(tags(el, "button").find((b) => b.textContent === "Switch messages off"));
    expect(asked.at(-1)).toBe('POST /v1/teams/notices {"on":false}');
    expect(buttons(el)).toContain("Switch messages on");
  });
  it("what Teams could not do is said, in the reader's own language", async () => {
    const { card: el } = await card(() => ({ ...ON, notices: { ...NOTICES, on: true, trouble: "not_there" } }), { lang: "nl" });
    expect(el.textContent).toContain("Teams kan je niet bereiken.Zet de app van Purser in Teams");
  });
  it("where Teams cannot reach the person there is one large button, and it tries again with the hours as they are", async () => {
    let state: object = { ...ON, notices: { ...NOTICES, on: true, trouble: "not_there" } };
    const { card: el, asked } = await card(() => state, { answers: { "POST /v1/teams/notices": () => { state = { ...ON, notices: { ...NOTICES, on: true } }; return ok(state); } } });
    await press(tags(el, "button").find((b) => b.className.includes("oc-go")));
    expect(asked.at(-1)).toBe(`POST /v1/teams/notices ${JSON.stringify({ on: true, quiet_from: NOTICES.quiet_from, quiet_to: NOTICES.quiet_to, summary_at: NOTICES.summary_at })}`);
    expect(el.textContent).toContain("Teams is tied."); expect(tags(el, "button").some((b) => b.className.includes("oc-go"))).toBe(false);
  });
  it("a server without a bot shows no messages at all", async () => {
    expect((await card(() => ({ ...ON, notices: null }))).card.textContent).not.toContain("Messages");
  });
  it("back from Microsoft it finishes once; refused there, nothing is asked", async () => {
    const answers = { "POST /v1/teams/finish": () => no(409, SAYS.tied_elsewhere[0]) }, q = new URLSearchParams({ teams: "back", code: "0.AX", state: "0123456789abcdefghij" });
    const a = await card(() => OFF, { q, answers, lang: "nl" });
    expect(a.asked).toEqual(['POST /v1/teams/finish {"code":"0.AX","state":"0123456789abcdefghij"}', "GET /v1/teams"]);
    expect(a.card.textContent).toContain(SAYS.tied_elsewhere[1]);
    const b = await card(() => OFF, { q: new URLSearchParams({ teams: "refused" }) });
    expect(b.asked).toEqual(["GET /v1/teams"]);
    expect(b.card.textContent).toContain("nothing changed");
  });
  it("somebody who is no owner and no CFO: one thing, tying their account to ask for a key, and nothing of messages, a tab or anybody else", async () => {
    let me: object | null = null; const answers = { "POST /v1/teams/tie": () => no(409, "Tie your Teams account first") };
    for (const role of ["clerk", "accountant", "viewer"]) { const { card: el, asked } = await card(() => ({ asks_only: true, me }), { m: { kind: "session", role }, answers }); expect(asked).toEqual(["GET /v1/teams"]); expect(el.textContent).toContain("Ask for the key, in Teams."); expect(el.textContent).toContain("There it shows the names and roles of your colleagues, and nothing else of the company."); expect(buttons(el)).toEqual(["Tie my Teams account"]); expect(el.textContent).not.toMatch(/Messages|Payment day|Also tied/); }
    me = { ...ME, asks_only: true }; const { card: el } = await card(() => ({ asks_only: true, me }), { m: { kind: "session", role: "clerk" } }); expect(el.textContent).toContain("You can ask in Teams."); expect(buttons(el)).toEqual(["Untie"]);
  });
  const ROOM = { id: "r_made-up-1", by: "Anna <img>", since: "2026-12-10T09:00:00Z", day: "2026-12-11", trouble: null };
  it("payment day in a chat: the question, where there is one, is the one thing to do, and only a press says yes; it ends with one press", async () => {
    let chat: object = { offer: { id: "r_made-up-1", added_at: "2026-12-14T09:12:00Z" }, room: null };
    const { card: el, asked } = await card(() => ({ ...ON, chat }), { answers: { "POST /v1/teams/room": () => { chat = { offer: null, room: ROOM }; return ok({ ...ON, chat }); }, "DELETE /v1/teams/room/r_made-up-1": () => { chat = { offer: null, room: null }; return ok({ ...ON, chat }); } } });
    expect(el.textContent).toContain("Show your payment day in that chat?"); expect(el.textContent).toContain("Everybody in that chat can read it"); expect(asked).toEqual(["GET /v1/teams"]);
    await press(tags(el, "button").find((b) => b.textContent === "Show it there")); expect(asked.at(-1)).toBe('POST /v1/teams/room {"id":"r_made-up-1"}'); expect(el.textContent).toContain("Anna <img>"); expect(el.textContent).toContain("11 December"); expect(tags(el, "img")).toHaveLength(0);
    await press(tags(el, "button").find((b) => b.textContent === "Stop showing it")); expect(asked.at(-1)).toBe("DELETE /v1/teams/room/r_made-up-1"); expect(el.textContent).toContain("Add Purser to it");
  });
  it("a server that cannot show it says nothing of it", async () => { expect((await card(() => ({ ...ON, chat: null }))).card.textContent).not.toContain("Payment day in a chat"); });
});
