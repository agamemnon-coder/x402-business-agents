// One rule for what the company's own bank said of a bill (cloud/src/billState.ts bankSaid): an AI client and Ask Purser say what the tab in Teams and the
// cells in Excel say. What that bank paid is paid; what asks for a look may have been paid; neither is ever "on its way", and no second payment is filed.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ownAnswer } from "../cloud/src/ask/own.js";
import type { Caller } from "../cloud/src/auth.js";
import { bankSaid } from "../cloud/src/billState.js";
import { flowOpen } from "../cloud/src/flow.js";
import { mcpAnswer } from "../cloud/src/claude/mcp.js";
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
it("one that the own bank sent back: not paid, and nothing of it is out", async () => { await put("AP-3", { own_bank: { state: "returned", on: "2026-11-06" } }); expect(await ask("Is AP-3 paid?")).toMatch(/not paid: the payment did not go through/); expect((await tool("route_money_out", { invoice_id: "AP-3" })).content[0]!.text).toMatch(/Not paid: the payment did not go through/); });
describe("a flow in Power Automate, and who has to do something now", () => {
  const open = async () => (await flowOpen(new TenantDb(c.env.sql, A.id), { lang: "en", origin: "https://app.example" })).items.map((i) => [i.id, i.state, i.says]), ball = async (id: string) => ((await c.req("GET", `/v1/invoices/${id}/who-said?lang=en`, { key: A.session })).json as { ball: object }).ball;
  it("the same: paid is not open and waits for nobody; what asks for a look is \"unsure\" and a person's; pending is at that bank", async () => {
    await put("AP-1", { own_bank: { state: "booked", on: "2026-11-05" } }); await put("AP-2", { own_bank: { state: "check" } }); await put("AP-3", { own_bank: { state: "pending" } }); await put("AP-4", { own_bank: { state: "filed" } }); await put("AP-5", { unmatched_lines: [{ key: "x" }] }, { status: "waiting_cfo", proposal: "P-5" }); await put("AP-6", { own_bank: { state: "returned" } }); await put("AP-7", { own_bank: { state: "confirmed" } }, { status: "needs_review" });
    expect((await open()).map(([id, state]) => [id, state])).toEqual([["AP-2", "unsure"], ["AP-3", "on_its_way"], ["AP-4", "to_upload"], ["AP-5", "unsure"], ["AP-6", "held"]]);
    expect(await ball("AP-1")).toEqual({ who: "nobody" }); expect(await ball("AP-7")).toEqual({ who: "nobody" }); expect(await ball("AP-2")).toEqual({ who: "person" }); expect(await ball("AP-3")).toEqual({ who: "nobody", at: "bank" }); expect(await ball("AP-5")).toEqual({ who: "person" });
  });
});
