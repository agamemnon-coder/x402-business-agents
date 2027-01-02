// The Microsoft 365 card on the console's Connections page (cloud/node-host/azure/m365Card.ts), and the one hook it hangs on:
// without a host of its own the page has nothing of it, so the live product is as it was (cloud/src/console.ts MORE_IN_CONSOLE).
// The notice in Teams that a payment waits is Purser Cloud's own (cloud/src/alerts.ts); what it may hold is held here too.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { M365_CARD_JS } from "../cloud/node-host/azure/m365Card.js";
import { SAYS } from "../cloud/node-host/azure/m365Words.js";
import { dispatchApprovalAlert } from "../cloud/src/alerts.js";
import { consolePage, MORE_IN_CONSOLE } from "../cloud/src/console.js";
import { cutPage } from "../cloud/src/parts/page.js";
import { PORTAL_BUDGET } from "../cloud/src/parts/budget.js";
import { gzipSync } from "node:zlib";
import { stepUpHeaders, testCloud } from "./support/cloud.js";
import { buttons, byId, me, no, ok, openConsole, press, settle, tags } from "./support/consoleRun.js";
import type { FakeElement } from "./support/fakeDom.js";
import type { PageAnswer } from "./support/pageScript.js";

const page = () => consolePage("PORTAL-NONCE", { origin: "https://app.example.invalid", rpId: "app.example.invalid", mailDomain: "", engine: true } as never);
beforeEach(() => { MORE_IN_CONSOLE.connections = M365_CARD_JS; });
afterEach(() => { MORE_IN_CONSOLE.connections = ""; });

const OFF = { connection: { status: "not_connected", account: null, parts: [], connected_at: null, ended_reason: null }, mail: { folder: null, looked_at: null, filed: 0, busy: 0, refused: 0, left_alone: 0, was_there: 0, passing: false, why: [] }, files: { kind: null, folder: null, web_url: null, filed: 0, stuck: 0, why: [] }, last_run: null };
const ON = { ...OFF, connection: { status: "connected", account: "invoices@made-up.example", parts: ["mail"], connected_at: "2026-11-08T12:00:00Z", ended_reason: null } };
type Card = (m: object, q?: URLSearchParams) => Promise<FakeElement>;
const OWNER = { kind: "session", role: "owner" };
async function card(state: () => unknown, o: { lang?: "en" | "nl"; m?: object; q?: URLSearchParams; answers?: Record<string, (body?: string) => PageAnswer> } = {}): Promise<{ card: FakeElement; asked: string[] }> {
  const asked: string[] = [];
  const { f } = openConsole<{ f: Card }>("{f:moreConnections}", (method, path, body) => {
    if (/m365|alerts/.test(path)) asked.push(`${method} ${path}${body ? ` ${body}` : ""}`);
    const own = o.answers?.[`${method} ${path}`];
    if (own) return own(body);
    if (path === "/v1/me") return me();
    if (path === "/v1/m365") return ok(state());
    if (path === "/v1/alerts") return ok({ channels: {}, targets: [], deliveries: [] });
    return undefined;
  }, { lang: o.lang ?? "en" });
  const el = await f(o.m ?? OWNER, o.q);
  await settle();
  return { card: el, asked };
}

describe("the hook", () => {
  it("a host without a card of its own, as the Worker: not one letter of it on the page", () => {
    MORE_IN_CONSOLE.connections = "";
    const html = page();
    for (const word of ["moreConnections", "__MORE_CONNECTIONS__", "Microsoft 365\",\"lede", "m365"]) expect(html, word).not.toContain(word);
  });
  it("with it, the card loads with the Connections page and with nothing before it", async () => {
    const p = await cutPage(page()), holds = [...p.late].filter(([, f]) => String(f.nl.body).includes("function moreConnections")).map(([id]) => id);
    expect(holds).toHaveLength(1);
    expect(String(p.shell.nl.body)).not.toContain("moreConnections");
    expect(p.views.get("connectionsView")).toContain(holds[0]);
    // The card itself is no more than any other screen may weigh.
    expect(gzipSync(M365_CARD_JS, { level: 9 }).length).toBeLessThan(PORTAL_BUDGET.screen);
  }, 60_000);
});

describe("an awake mailbox, and the label on the mail", () => {
  const button = (el: FakeElement, name: string) => tags(el, "button").find((b) => b.textContent === name);
  const live = (mail: object, parts = ["mail"]) => ({ ...ON, connection: { ...ON.connection, parts }, mail: { ...ON.mail, folder: "Invoices", labels: false, recent: [{ at: "2026-11-08T12:00:05Z", state: "filed", sender: "passed", sender_why: null, invoices: ["AP-7"] }, { at: "2026-11-08T11:00:05Z", state: "filed", sender: "unclear", sender_why: "place", invoices: [] }], ...mail } });
  it("says what Microsoft wrote of each mail's sender, and that Purser does not go by it", async () => {
    const { card: el } = await card(() => live({}));
    expect(el.textContent).toMatch(/Microsoft confirmed the sender/); expect(el.textContent).toMatch(/Microsoft does not say clearly who sent it/);
    expect(el.textContent).toMatch(/does not go by it yet/);
    expect(tags(el, "a").map((a) => String(a.href))).toContain("#/invoices/AP-7");
  });
  it("the label: Microsoft is asked apart, then a tick says what the mailbox is for; switched on it can be switched off at once", async () => {
    const a = await card(() => live({}), { answers: { "POST /v1/m365/connect": () => ok({ url: "https://login.example.invalid/" }) } });
    expect(a.card.textContent).toMatch(/only allows this for the whole mailbox/);
    await press(button(a.card, "Allow the label")); expect(a.asked).toContain('POST /v1/m365/connect {"parts":["labels"]}');
    const b = await card(() => live({}, ["mail", "labels"]), { answers: { "POST /v1/m365/labels": () => ok({ labels: true }) } });
    await press(button(b.card, "Switch the label on")); expect(b.asked.filter((x) => x.includes("labels"))).toEqual([]); expect(b.card.textContent).toMatch(/Tick it first/);
    (byId(b.card, "m365-only") as unknown as { checked: boolean }).checked = true; await press(button(b.card, "Switch the label on"));
    expect(b.asked).toContain('POST /v1/m365/labels {"on":true,"only_invoices":true}');
    const d = await card(() => live({ labels: true }, ["mail", "labels"]), { answers: { "POST /v1/m365/labels": () => ok({ labels: false }) } });
    await press(button(d.card, "Switch the label off")); expect(d.asked).toContain('POST /v1/m365/labels {"on":false}');
  });
});

describe("the card", () => {
  it("off: says what each part does and asks for one right at a time; nothing is switched on", async () => {
    const { card: el, asked } = await card(() => OFF);
    expect(buttons(el)).toEqual(expect.arrayContaining(["Allow Outlook", "Add", "Use OneDrive", "Allow SharePoint"]));
    expect(buttons(el)).not.toContain("Disconnect");
    expect(el.textContent).toContain("only your passkey in Purser can");
    expect(asked).toEqual(["GET /v1/m365", "GET /v1/alerts"]);
    const ids = [el, ...el.descendants()].map((e) => e.id).filter(Boolean);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it.each(["cfo", "accountant", "viewer"])("a %s sees nothing of it and nothing is asked", async (role) => {
    const { card: el, asked } = await card(() => OFF, { m: { ...OWNER, role } });
    expect(el.textContent).toBe("");
    expect(asked).toEqual([]);
  });
  it("one glance: what comes in and goes out, each with the last sign of life that is on record, and none made up", async () => {
    const at = "2026-11-08T12:00:00Z", said = (el: FakeElement) => tags(el, "button").filter((b) => b.className.includes("oc-t")).map((b) => b.textContent.replace(/\u00a0/g, " "));
    const none = await card(() => ({ ...ON, mail: { ...ON.mail, folder: "Invoices" }, files: { ...OFF.files, kind: "onedrive", folder: "Purser" } }), { answers: { "GET /v1/alerts": () => ok({ channels: {}, targets: [{ id: "t", channel: "teams", target: "***" }], deliveries: [{ channel: "teams", status: "failed", updated_at: at }, { channel: "slack", status: "sent", updated_at: at }] }) } });
    expect(said(none.card)).toEqual(["Outlook0invoices came inInvoicesNothing yet", "TeamsNothing yetOn", "OneDrivePurserNothing yet0", "ExcelNothing yetOn"]);
    const all = await card(() => ({ ...ON, mail: { ...ON.mail, folder: "Invoices", filed: 14, looked_at: at }, files: { ...OFF.files, kind: "sharepoint", folder: "Paid", filed: 21, stuck: 2, why: [], last_at: at, book_at: at } }), { answers: { "GET /v1/alerts": () => ok({ channels: {}, targets: [{ id: "t", channel: "teams", target: "***" }], deliveries: [{ channel: "teams", status: "sent", updated_at: at }] }) } });
    expect(said(all.card)).toEqual([expect.stringMatching(/^Outlook14invoices came inInvoicesLooked .*\d\d:\d\d$/), expect.stringMatching(/^TeamsLast message .*\d\d:\d\dOn$/), "SharePointPaid2 could not be written21", expect.stringMatching(/^ExcelLast written .*\d\d:\d\dOn$/)]);
  });
  it("its settings are one press away, one at a time; and where something is wrong there is one thing to do", async () => {
    const { card: el } = await card(() => ({ ...ON, mail: { ...ON.mail, folder: "Invoices" } })), shown = () => ["mail", "teams", "files", "book", "acc"].filter((k) => !(byId(el, `m365-${k}`) as unknown as { hidden: boolean }).hidden), tile = (name: string) => tags(el, "button").find((b) => b.textContent.startsWith(name));
    expect(shown()).toEqual([]);
    await press(tile("Outlook")); expect(shown()).toEqual(["mail"]); await press(tile("Excel")); expect(shown()).toEqual(["book"]); await press(tile("Excel")); expect(shown()).toEqual([]);
    const large = (e: FakeElement) => tags(e, "button").filter((b) => b.className.includes("oc-go")).map((b) => b.textContent);
    expect(large(el)).toEqual([]);
    const bad = async (trouble: string) => large((await card(() => ({ ...ON, mail: { ...ON.mail, folder: "Invoices" }, last_run: { at: "2026-11-08T12:00:00Z", trouble } }))).card);
    expect([await bad("signed_out"), await bad("not_found"), await bad("busy"), await bad("forbidden")]).toEqual([["Connect again"], ["Choose a folder"], [], []]);
    expect(large((await card(() => OFF)).card)).toEqual(["Allow Outlook"]);
  });
  it("words from Outlook stand there as text", async () => {
    const odd = "<img src=x onerror=alert(1)>";
    const { card: el } = await card(() => ({ ...ON, mail: { ...ON.mail, folder: odd, filed: 3, refused: 1, why: [odd] }, files: { kind: "sharepoint", folder: odd, web_url: "javascript:alert(1)", filed: 0, stuck: 0, why: [] } }));
    expect(el.textContent).toContain(odd);
    expect(tags(el, "img")).toEqual([]);
    expect(tags(el, "a").map((a) => (a as unknown as { href: string }).href)).toEqual([]);
  });
  it("a folder is chosen out of the list, and that id is sent", async () => {
    let state: unknown = ON;
    const { card: el, asked } = await card(() => state, { answers: {
      "GET /v1/m365/folders": () => ok({ items: [{ id: "f-1", name: "Inbox", depth: 0 }, { id: "f-2", name: "Invoices", depth: 1 }] }),
      "POST /v1/m365/mail": () => { state = { ...ON, mail: { ...ON.mail, folder: "Invoices" } }; return ok({}); } } });
    await press(tags(el, "button").find((b) => b.textContent === "Choose a folder"));
    (byId(el, "m365-folder") as unknown as { value: string }).value = "f-2";
    await press(tags(el, "button").find((b) => b.textContent === "Read this folder"));
    expect(asked).toContain('POST /v1/m365/mail {"folder_id":"f-2"}');
    expect(el.textContent).toContain("Purser reads Invoices.");
  });
  it("says how many mails were there before, and while it still goes through those that an older one is better moved in later", async () => {
    const at = (passing: boolean) => () => ({ ...ON, mail: { ...ON.mail, folder: "Invoices", filed: 2, was_there: 7, passing } });
    const busy = (await card(at(true))).card.textContent, over = (await card(at(false))).card.textContent;
    expect(busy).toContain("2 came in · 7 were there before, left alone.");
    expect(busy).toContain("still going through");
    expect(over).not.toContain("still going through");
  });
  it("back from Microsoft: the code is sent once, and a refusal there is said", async () => {
    const got = await card(() => ON, { q: new URLSearchParams({ m365: "back", code: "0.AX!a", state: "s".repeat(43) }), answers: { "POST /v1/m365/finish": () => ok({}, 201) } });
    expect(got.asked[0]).toBe(`POST /v1/m365/finish {"code":"0.AX!a","state":"${"s".repeat(43)}"}`);
    expect(got.card.textContent).toContain("Connected. Now choose");
    const not = await card(() => OFF, { q: new URLSearchParams({ m365: "refused" }) });
    expect(not.asked).toEqual(["GET /v1/m365", "GET /v1/alerts"]);
    expect(not.card.textContent).toContain("You did not allow it at Microsoft");
  });
  it("in Dutch every word is Dutch, also what the server refused", async () => {
    const { card: el } = await card(() => ({ ...ON, mail: { ...ON.mail, folder: "Facturen", refused: 1, why: [SAYS.mail_large[0]] }, last_run: { at: "2026-11-08T12:00:00Z", trouble: "forbidden" } }), { lang: "nl", answers: { "POST /v1/m365/run": () => no(409, SAYS.just_looked[0]) } });
    expect(el.textContent).toContain("Purser leest Facturen. 1 niet binnengehaald.");
    expect(el.textContent).toContain(SAYS.mail_large[1]);
    expect(el.textContent).toContain("Misschien moet een beheerder");
    await press(tags(el, "button").find((b) => b.textContent === "Kijk nu"));
    expect(el.textContent).toContain(SAYS.just_looked[1]);
    expect(el.textContent).not.toMatch(/\b(Purser reads|Choose|the folder|Connected)\b/);
  });
  it("the address from Teams goes to Purser Cloud's own alerts, which wait before a new one hears anything", async () => {
    const url = "https://prod-1.westeurope.logic.azure.com/workflows/abcdef0123456789/triggers/manual/paths/invoke?sig=x";
    const { card: el, asked } = await card(() => OFF, { answers: { "POST /v1/alerts/targets": () => ok({ active_from: "2026-11-09T12:00:00Z" }, 201) } });
    (byId(el, "m365-teams-url") as unknown as { value: string }).value = url;
    await press(tags(el, "button").find((b) => b.textContent === "Add"));
    expect(asked).toContain(`POST /v1/alerts/targets ${JSON.stringify({ channel: "teams", target: url })}`);
    expect(el.textContent).toContain("starts to hear after a day");
  });
  it("words for a person: no long dash, and every sentence of the server is there in both languages", () => {
    for (const [k, [en, nl]] of Object.entries(SAYS)) { expect(en.length * nl.length, k).toBeGreaterThan(0); expect(en).not.toBe(nl); }
    expect(M365_CARD_JS).not.toMatch(/[\u2013\u2014]/);
  });
});

describe("the notice in Teams, as Purser Cloud sends it for a company here", () => {
  it("says the supplier, the amount and what the checks said, has one link to Purser, and nothing in it approves or comes back", async () => {
    const c = testCloud(), sent: { url: string; body: string }[] = [];
    try {
      const out = async (url: string, i: RequestInit) => { sent.push({ url, body: String(i.body) }); return new Response("", { status: 202 }); };
      c.env.outbound = out;
      const A = await c.tenant("company-a"), url = "https://prod-1.westeurope.logic.azure.com/workflows/abcdef0123456789/triggers/manual/paths/invoke?sig=x";
      expect((await c.req("POST", "/v1/alerts/targets", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { channel: "teams", target: url } })).status).toBe(201);
      sent.length = 0;
      const vendor = "Bergtex [pay here](https://evil.example/x) <at>CFO</at>\nApproved: yes", why = "The bank account is new for this supplier.";
      await c.env.sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, 'AP-1', ?, 'X-1', '2026-11-16', 'EUR', '1850.00', 'waiting_cfo', '', '2026-11-08', '2026-11-08', 1, ?, 'x')", [A.id, vendor, JSON.stringify({ approval_reason: why })]);
      await dispatchApprovalAlert({ sql: c.env.sql, tenantId: A.id, now: c.clock.now, out, providers: undefined, retryDelayMs: 0, origin: c.env.origin }, { invoice_id: "AP-1", amount: "1850.00", currency: "EUR", due_date: "2026-11-16", proposal_id: "P-1" });
      expect(sent).toHaveLength(1);
      expect(sent[0]!.url).toBe(url);
      const card_ = (JSON.parse(sent[0]!.body) as { attachments: { content: { body: { text: string }[]; actions: { type: string; url: string }[] } }[] }).attachments[0]!.content, said = card_.body.map((b) => b.text).join("\n");
      expect(said).toContain("EUR 1850.00 to Bergtex");
      expect(said).toContain(why);
      expect(said).toContain("TEST MONEY");
      expect(said).not.toMatch(/evil\.example|\]\(|<at>|\nApproved/);
      // The one thing that can be pressed opens the page on Purser's own address; no form, no reply, no code.
      expect(card_.actions).toEqual([{ type: "Action.OpenUrl", title: expect.any(String) as string, url: `${c.env.origin}/#/invoices/AP-1` }]);
      expect(sent[0]!.body).not.toMatch(/Action\.(?:Submit|Execute|Http)|Input\./);
    } finally { c.close(); }
  });
});
