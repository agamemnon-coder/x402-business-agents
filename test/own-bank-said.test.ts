// One rule for what the company's own bank said of a bill (cloud/src/billState.ts bankSaid): an AI client and Ask Purser say what the tab in Teams and the
// cells in Excel say. What that bank paid is paid; what asks for a look may have been paid; neither is ever "on its way", and no second payment is filed.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { officeAnswer } from "../cloud/node-host/azure/officeAnswer.js";
import { readToday } from "../cloud/node-host/azure/speechToday.js";
import { paymentMessage } from "../cloud/node-host/azure/teamsNotices.js";
import { dueWords, paymentsOf, stillToPay } from "../cloud/node-host/azure/teamsView.js";
import { ownAnswer } from "../cloud/src/ask/own.js";
import type { Caller } from "../cloud/src/auth.js";
import { bankSaid } from "../cloud/src/billState.js";
import { flowOpen } from "../cloud/src/flow.js";
import { pendingApprovals } from "../cloud/src/claude/insight.js";
import { mcpAnswer } from "../cloud/src/claude/mcp.js";
import { withBank } from "../cloud/src/stands.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { invoice } from "./support/fakeTeams.js";

let c: TestCloud, A: TestTenant;
beforeEach(async () => { c = testCloud(); c.clock.now = new Date("2026-11-10T10:00:00Z"); A = await c.tenant("company-a"); }, 60_000);
afterEach(() => { c.close(); });
const put = (id: string, more: object, o: object = {}) => invoice(c, A.id, id, { status: "bank_file", proposal: null, vendor: "Molen De Hoop", due: "2026-11-01", more, ...o });
const ask = async (q: string, l: "en" | "nl" = "en") => (await ownAnswer({ sql: c.env.sql, tenantId: A.id, owner: true, now: c.clock.now, origin: "https://app.example" }, q, l, null))!.text.replaceAll("\u00a0", " ");
const tool = async (name: string, args: object) => { const r = await mcpAnswer({ origin: "https://app.example", company: "N", demo: false, engine: {} as never, now: c.clock.now, db: new TenantDb(c.env.sql, A.id), caller: { tenantId: A.id, kind: "key", principal: "k", scopes: new Set(["read"]) as Caller["scopes"], user: null, purpose: "claude-propose" } }, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }), new Headers({ "mcp-protocol-version": "2025-11-25" })); return (r.body as { result: { content: { text: string }[]; structuredContent: Record<string, unknown> } }).result; };
const WAY = /on its way|onderweg|waits for the CFO|wacht op een handtekening/i, UNSURE = /may have been paid already|kan al betaald zijn/;

it("the rule itself: done stays done, and only the bank's own words change anything", () => {
  for (const [i, is] of [[{ status: "bank_file", own_bank: { state: "booked" } }, "paid"], [{ status: "bank_file", own_bank: { state: "confirmed" } }, "paid"], [{ status: "bank_file", own_bank: { state: "check" } }, "unsure"], [{ status: "bank_file", own_bank: { state: "unpaid" } }, "unsure"], [{ status: "ready", unmatched_lines: [{}] }, "unsure"], [{ status: "bank_file", own_bank: { state: "returned" } }, "came_back"], [{ status: "bank_file", own_bank: { state: "filed" } }, null], [{ status: "bank_file", own_bank: { state: "pending" } }, null], [{ status: "ready", unmatched_lines: [] }, null], [{ status: "paid", own_bank: { state: "check" }, unmatched_lines: [{}] }, null], [{ status: "rejected", own_bank: { state: "booked" } }, null], [{ status: "ready", own_bank: "booked" }, null]] as const) expect(bankSaid(i), JSON.stringify(i)).toBe(is);
});
describe("one the own bank paid", () => {
  beforeEach(() => put("AP-1", { own_bank: { state: "booked", on: "2026-11-05" } }));
  it("is paid, in both languages, is not overdue and waits for nobody", async () => {
    expect(await ask("Is AP-1 paid?")).toContain("It is paid: your own bank paid it."); expect(await ask("Is AP-1 betaald?", "nl")).toContain("Hij is betaald: je eigen bank betaalde hem."); expect(await ask("What is overdue?")).toContain("No invoice is overdue"); expect(await ask("What waits for me?")).toContain("Nothing waits for you");
    expect(await ask("How much did we spend this month?")).toContain("EUR 1,309.00 was paid by your own bank".replace("EUR", "€")); expect(await ask("How much did we spend at Molen De Hoop?")).toMatch(/Your own bank paid € 1,309\.00 to Molen De Hoop/); expect(await ask("How much did we spend in September 2026?")).toContain("Nothing was paid");
  });
  it("an AI client reads it as paid, files nothing and has it not among what waits", async () => {
    const r = await tool("route_money_out", { invoice_id: "AP-1" }); expect(r.structuredContent).toMatchObject({ route: "paid" }); expect(r.content[0]!.text).toMatch(/is paid already: do not pay it again/);
    expect(JSON.stringify((await tool("get_invoice", { id: "AP-1" })).structuredContent)).toContain("Paid: the company's own bank paid it"); expect(JSON.stringify((await tool("pending_approvals", {})).structuredContent)).not.toContain("AP-1");
  });
});
for (const [name, more, o] of [["a file whose line asks for a look", { own_bank: { state: "check", on: null } }, {}], ["one ready to pay, with a line on the statement that looks like it", { unmatched_lines: [{ key: "x" }] }, { status: "ready" }], ["one that waits for a signature, with such a line", { unmatched_lines: [{ key: "x" }] }, { status: "waiting_cfo", proposal: "P-1" }]] as const) it(`${name}: may have been paid, never on its way and never filed again`, async () => {
  await put("AP-2", more, o);
  for (const t of [await ask("Is AP-2 paid?"), await ask("Is AP-2 betaald?", "nl"), await ask("What waits for me?")]) { expect(t).toMatch(t.includes("not certain") ? /not certain/ : UNSURE); expect(t).not.toMatch(WAY); }
  const r = await tool("route_money_out", { invoice_id: "AP-2" }); expect([r.structuredContent.route, (r.structuredContent.matches as { next_tool: string }[])[0]!.next_tool]).toEqual(["held", "get_invoice"]); expect(r.content[0]!.text).toMatch(UNSURE);
  const p = await tool("pending_approvals", {}); expect(p.structuredContent.invoices).toEqual([]); expect(p.content.map((x) => x.text).join("\n")).toMatch(/held: AP-2 .*may have been paid already/);
});
describe("one that the own bank sent back", () => {
  const EN = "Your bank sent the money back on 6 Nov 2026. Look at your bank before you pay it again", NL = "Je bank stuurde het geld terug op 6 nov 2026. Kijk bij je bank voordat je hem opnieuw betaalt", UNKNOWN = /not paid|niet betaald|nothing of it|niets van weg|did not go through|niet doorgegaan|may have been paid|kan al betaald|Nothing of that is paid|niets van betaald/i;
  beforeEach(() => put("AP-3", { own_bank: { state: "returned", on: "2026-11-06" } }));
  it("says what is known and what to do, everywhere: not that nothing is out, as that bank may have taken it back again, and not that it may be paid", async () => {
    const db = new TenantDb(c.env.sql, A.id), now = c.clock.now, said: [string, string, string][] = [];
    for (const [l, is, q, w, late] of [["en", EN, "Is AP-3 paid?", "What waits for me?", "What is overdue?"], ["nl", NL, "Is AP-3 betaald?", "Wat wacht op mij?", "Wat is te laat?"]] as const) {
      said.push([`Ask, ${l}`, await ask(q, l), is], [`Ask what waits, ${l}`, await ask(w, l), is], [`the voice, ${l}`, (await readToday(db, l, "2026-11-10")).lines.map((x) => x.text).join("\n"), is], [`a flow, ${l}`, (await flowOpen(db, { lang: l, origin: "https://app.example" })).items[0]!.says, is]); expect(await ask(late, l)).toMatch(l === "en" ? /your bank sent the money back, look there before you pay it again/ : /je bank stuurde het geld terug, kijk daar voordat je hem opnieuw betaalt/);
      const [p] = (await paymentsOf(c.env.sql, { tenantId: A.id, role: "owner" }, now)).items; expect([p!.state, p!.mine]).toEqual(["sent_back", true]); said.push([`Teams, ${l}`, paymentMessage(p!, { now, lang: l, origin: "https://app.example" }).says, is], [`the pane, ${l}`, (await officeAnswer(c.env.sql, { tenantId: A.id, role: "owner" }, "AP-3", { now, lang: l, origin: "https://app.example", there: false }))!.say, is]);
    }
    for (const [name, args] of [["get_invoice", { id: "AP-3" }], ["route_money_out", { invoice_id: "AP-3" }], ["pending_approvals", {}]] as const) said.push([name, (await tool(name, args)).content.map((x) => x.text).join("\n"), EN]);
    for (const [who, t, is] of said) { expect(t.replaceAll("\u00a0", " "), who).toContain(is); expect(t, who).not.toMatch(UNKNOWN); }
  });
  it("is for a person, is not filed anew and is not still to pay; a day that is none is left out", async () => {
    const r = await tool("route_money_out", { invoice_id: "AP-3" }); expect([r.structuredContent.route, (r.structuredContent.matches as { next_tool: string }[])[0]!.next_tool]).toEqual(["held", "get_invoice"]); expect((await tool("pending_approvals", {})).structuredContent.invoices).toEqual([]); expect(((await pendingApprovals(new TenantDb(c.env.sql, A.id), "https://app.example")) as { held: object[] }).held).toMatchObject([{ id: "AP-3", state: "sent_back" }]);
    const [p] = (await paymentsOf(c.env.sql, { tenantId: A.id, role: "owner" }, c.clock.now)).items; expect([stillToPay(p!), dueWords(p!, c.clock.now, "en")]).toEqual([false, null]); await put("AP-3", { own_bank: { state: "returned", on: "<b>x</b>" } }); expect(await ask("Is AP-3 paid?")).toContain("Your bank sent the money back. Look at your bank");
  });
  it("another payment of it that may be out is still said to be so", () => { const at = withBank(new Map([["AP-3", { stand: "unfinished" }]]), [{ id: "AP-3", status: "bank_file", own_bank: { state: "returned", on: "2026-11-06" } }]); expect(at.get("AP-3")).toEqual({ stand: "unfinished" }); });
});
describe("a flow in Power Automate, and who has to do something now", () => {
  const open = async () => (await flowOpen(new TenantDb(c.env.sql, A.id), { lang: "en", origin: "https://app.example" })).items.map((i) => [i.id, i.state, i.says]), ball = async (id: string) => ((await c.req("GET", `/v1/invoices/${id}/who-said?lang=en`, { key: A.session })).json as { ball: object }).ball;
  it("the same: paid is not open and waits for nobody; what asks for a look is \"unsure\" and a person's; pending is at that bank", async () => {
    await put("AP-1", { own_bank: { state: "booked", on: "2026-11-05" } }); await put("AP-2", { own_bank: { state: "check" } }); await put("AP-3", { own_bank: { state: "pending" } }); await put("AP-4", { own_bank: { state: "filed" } }); await put("AP-5", { unmatched_lines: [{ key: "x" }] }, { status: "waiting_cfo", proposal: "P-5" }); await put("AP-6", { own_bank: { state: "returned" } }); await put("AP-7", { own_bank: { state: "confirmed" } }, { status: "needs_review" });
    expect((await open()).map(([id, state]) => [id, state])).toEqual([["AP-2", "unsure"], ["AP-3", "on_its_way"], ["AP-4", "to_upload"], ["AP-5", "unsure"], ["AP-6", "sent_back"]]);
    expect(await ball("AP-1")).toEqual({ who: "nobody" }); expect(await ball("AP-7")).toEqual({ who: "nobody" }); expect(await ball("AP-2")).toEqual({ who: "person" }); expect(await ball("AP-3")).toEqual({ who: "nobody", at: "bank" }); expect(await ball("AP-5")).toEqual({ who: "person" });
  });
});
