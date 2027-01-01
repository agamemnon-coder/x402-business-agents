// One wrong invoice from the day it comes in to the day it is paid, over the real engine and a real server on this computer:
// the question to its supplier (cloud/src/questions.ts), who said what (whoSaid.ts), the payment day (payday.ts) and Home
// (consoleToday.ts) speak of the same invoice, so after every step they are held against each other: whose turn it is, what is
// ready, what waits. First the good way, with a clerk, an owner and a CFO; then the same way with things going wrong. The
// stand-in bank, made-up suppliers, test money, nothing on the network. In a browser: test/browser/question-to-payday.check.ts.
import { describe, expect, it, vi } from "vitest";
import { closeEnded, sentSince } from "../cloud/src/questions.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { paydayClock } from "../cloud/src/payday.js";
import { FakeAirwallex } from "../src/redteam/airwallex.js";
import { ORIGIN } from "./support/cloud.js";
import { company, lined, NTFY, page, settle, status, told, transfers, type Card, type Company, type Listed, type Payday, type Row, type Said, type Who } from "./support/questionCompany.js";

describe("the good way, with a clerk, an owner and a CFO", { timeout: 120_000 }, () => {
  it("wrong, asked, answered, replaced, carried on, listed, one signature, paid once; and every screen says the same at each step", async () => {
    const x = await company("2026-12-14T09:00:00Z", ["owner", "cfo", "clerk"]);
    await x.w.target("ntfy", NTFY);
    expect((await x.c.req("POST", "/v1/payday", { key: x.keys["owner"]!, body: { weekday: 5, hour: 9, brief: true } })).status).toBe(200);
    const other = await x.bill("NK-117", "238.00", "2026-12-18", { issued: "2026-12-04" }); x.w.later(1); const old = await x.bill("NK-201", "595.00", "2026-12-19", { over: 35 });
    // 1. Stopped: a person's turn, and who said what names the checks and why.
    let s = await x.agree("stopped");
    expect(await x.said(old)).toMatchObject({ ball: { who: "person" } });
    expect((await x.said(old)).lines.find((l) => l.who === "checks")).toMatchObject({ verdict: "stop", used: true, says: "De bedragen kloppen niet." });
    expect(s.pd.first.map((r) => r.id)).toEqual([old]); expect(s.home).toMatchObject({ k: "held", n: 1 });

    // 2. Asked, by the clerk: the supplier's turn, everywhere. Nobody is told to look at it, and Home goes on with what is ready.
    x.w.later(1); expect((await x.ask(old, "clerk")).status).toBe(200);
    s = await x.agree("asked");
    expect((await x.said(old)).ball).toEqual({ who: "supplier", since: "2026-12-14T09:02:00.000Z" });
    expect(s.pd).toMatchObject({ first: [], asked: [{ id: old, since: "2026-12-14T09:02:00.000Z" }] }); expect(s.home).toMatchObject({ k: "ready", n: 1 });

    // 3. The right one comes in: the turn comes back to a person at once, on the old one too, and it says what to do.
    await x.at("2026-12-16T09:00:00Z");
    const right = await x.bill("NK-201", "595.00", "2026-12-19");
    s = await x.agree("answered");
    expect((await x.said(old)).ball).toEqual({ who: "person" }); expect((await x.card(old)).candidates).toMatchObject([{ id: right, points: [{ fits: true }] }]);
    const was = s.items.find((i) => i.id === old)!; expect(was.asked).toMatchObject({ turn: "person", next: "compare" }); expect(page.heldNext(was)).toBe("Vergelijk de twee");

    // 4. It takes the old one's place. An owner has to look at it, and that is said to the clerk too: not "it is your turn".
    expect((await x.replace(old, right, "clerk")).status).toBe(200);
    s = await x.agree("replaced");
    expect((await x.said(old)).ball).toEqual({ who: "nobody" }); expect((await x.said(right, "clerk")).ball).toEqual({ who: "person", role: "owner" });
    const now = s.items.find((i) => i.id === right)!; expect(page.heldWhy(now)).toBe(`Komt in plaats van ${old}: een eigenaar kijkt hem na`); expect(s.pd.first).toEqual([expect.objectContaining({ id: right, says: { nl: page.heldWhy(now), en: `Takes the place of ${old}: an owner checks it` } })]);
    expect(s.items.some((i) => i.asked)).toBe(false);

    // 5. An owner carries on, with the passkey. What was answered stays known, also when the night closes the question only now.
    await x.carryOn(right);
    s = await x.agree("carried on");
    expect(await closeEnded(x.c.env.sql, x.A.id, await x.c.env.engine!(x.A.id).invoices(), x.c.clock.now)).toBe(1);
    expect((await x.card(old)).asked).toMatchObject([{ closed_why: "not_paid", answer_invoice_id: right }]);
    expect(page.readyWhy(s.items.find((i) => i.id === right)!)).not.toMatch(/nee tegen/);

    // 6. The payment day: one message, both on the list, and what an owner carried on with is ticked like the other.
    await x.at("2026-12-18T09:00:00Z"); x.w.out.length = 0;
    expect(await paydayClock({ ...x.c.env, origin: ORIGIN } as never, x.c.clock.now)).toEqual({ lapsed: 0, days: 1 });
    expect(x.w.sent("ntfy.sh")).toEqual([expect.stringMatching(/^2 facturen staan klaar: EUR 833,00\.\n/)]);
    s = await x.agree("the payment day");
    expect(s.pd).toMatchObject({ payday: "2026-12-18", first: [], asked: [], totals: [{ currency: "EUR", total: "833.00" }] });
    expect(s.pd.now.map((r) => [r.id, r.note]).sort()).toEqual([[old, null], [other, null], [right, null]].filter(([id]) => id !== old).sort()); expect(s.pd.now.every((r) => r.tick)).toBe(true);

    // 7. One press, one signature, the CFO's: until then nothing left.
    const b = await x.batch(s.pd.now.map((r) => r.id)); expect(b.status, JSON.stringify(b.json)).toBe(201);
    s = await x.agree("filed");
    expect(s.pd).toMatchObject({ now: [], waiting: 2 }); expect((await x.said(right)).ball).toEqual({ who: "person", role: "cfo" }); expect((await transfers(x))).toEqual([]);
    expect((await x.sign((b.json.proposal as { id: string }).id)).json.status).toBe("approved");
    await settle(x); s = await x.agree("paid");
    expect([await status(x, right), await status(x, other), await status(x, old)]).toEqual(["paid", "paid", "rejected"]);
    expect((await transfers(x)).map((t) => t.invoice_id).sort()).toEqual([right, other].sort());
    expect((await x.said(right)).lines.map((l) => [l.who, l.verdict, l.used])).toEqual(expect.arrayContaining([["owner", "carry_on", true], ["cfo", "signed", true]]));
    expect(s.home).toMatchObject({ k: null, n: 0 }); expect(s.pd).toMatchObject({ quiet: true, waiting: 0 });
  });
});

describe("the same way, with things going wrong", { timeout: 120_000 }, () => {
  it("the answer comes twice: the old one shows both, one takes its place, the other stays stopped, and it is paid once", async () => {
    const x = await company("2026-12-14T09:00:00Z"), old = await x.bill("NK-202", "476.00", "2026-12-19", { over: 10 });
    await x.ask(old); await x.at("2026-12-15T09:00:00Z");
    const a = await x.bill("NK-202", "476.00", "2026-12-19", { foot: "Corrected" }), b = await x.bill("NK-202", "476.00", "2026-12-19", { foot: "Corrected, sent again" });
    await x.agree("two answers"); expect((await x.card(old)).candidates.map((q) => q.id)).toEqual([a, b]);
    expect((await x.replace(old, a)).status).toBe(200); await x.agree("one replaced it");
    await x.carryOn(a); const s = await x.agree("carried on");
    expect([await status(x, a), await status(x, b)]).toEqual(["ready", "blocked"]); expect(s.pd.first.map((r) => r.id)).toEqual([b]);
    // Both on one press: the copy is left out, whatever the page sent.
    const f = await x.batch([a, b]); expect((f.json.planned as { id: string }[]).map((p) => p.id)).toEqual([a]); expect((f.json.not_planned as { id: string }[]).map((p) => p.id)).toEqual([b]);
    await x.sign((f.json.proposal as { id: string }).id); await settle(x); await x.agree("paid");
    expect([await status(x, a), await status(x, b)]).toEqual(["paid", "blocked"]); expect((await transfers(x)).map((t) => t.invoice_id)).toEqual([a]);
  });

  it("the answer is wrong again: a person's turn, no button's worth of proof, and the supplier's again once that one is refused", async () => {
    const x = await company("2026-12-14T09:00:00Z"), old = await x.bill("NK-209", "357.00", "2027-01-20", { over: 10 });
    await x.ask(old); await x.at("2026-12-15T09:00:00Z");
    const again = await x.bill("NK-209", "357.00", "2027-01-20", { over: 20 });
    await x.agree("wrong again"); expect((await x.card(old)).candidates).toMatchObject([{ id: again, points: [{ fits: false }] }]);
    expect((await x.c.req("POST", `/v1/engine/invoices/${again}/do-not-pay`, { key: x.keys["owner"]!, body: { reason: "still wrong" } })).status).toBe(200); await x.sync();
    await x.agree("refused"); expect((await x.said(old)).ball.who).toBe("supplier");
    // The day to ask again comes: a person's turn, with the second mail; asked again the supplier's; and then the day to call.
    await x.at("2026-12-22T09:00:00Z"); let s = await x.agree("its day"); expect(s.items.find((i) => i.id === old)!.asked).toMatchObject({ turn: "person", next: "again" }); expect((await x.card(old)).draft).not.toBeNull();
    await x.ask(old); await x.agree("asked twice"); expect((await x.said(old)).ball).toMatchObject({ who: "supplier", since: "2026-12-22T09:00:00.000Z" });
    await x.at("2027-01-05T09:00:00Z"); s = await x.agree("call them"); expect(s.items.find((i) => i.id === old)!.asked).toMatchObject({ turn: "person", next: "call" });
  });

  it("the old one is refused before the answer comes: the question is over at once, and the answer waits for an owner", async () => {
    const x = await company("2026-12-14T09:00:00Z"), old = await x.bill("NK-203", "595.00", "2026-12-19", { over: 35 });
    await x.ask(old); expect((await x.c.req("POST", `/v1/engine/invoices/${old}/do-not-pay`, { key: x.keys["owner"]!, body: { reason: "we asked for another one" } })).status).toBe(200); await x.sync();
    await x.agree("refused first"); expect((await x.said(old)).ball).toEqual({ who: "nobody" });
    await x.at("2026-12-16T09:00:00Z"); const right = await x.bill("NK-203", "595.00", "2026-12-19");
    const s = await x.agree("then it came"); expect(s.pd.first.map((r) => r.id)).toEqual([right]);
    // Nobody said that this one takes the old one's place, so no screen says it either.
    expect(page.heldWhy(s.items.find((i) => i.id === right)!)).toBe("Iemand zei eerder nee tegen deze factuur"); expect((await x.card(old)).asked).toMatchObject([{ closed_why: "not_paid", answer_invoice_id: null }]);
  });

  it("the request lapses: it says until when, is free again, is asked again, and the first request cannot be signed any more", async () => {
    const x = await company("2026-12-18T09:00:00Z"), id = await x.bill("NK-204", "119.00", "2026-12-19");
    const one = (await x.batch([id])).json.proposal as { id: string }; let s = await x.agree("filed"); expect(s.pd.waiting).toBe(1);
    await x.at("2026-12-18T09:21:00Z");
    // Its time is over and nothing gave it back yet: the page has what it needs to ask for that (everyone.ts ranOut), and does not say that nothing is due.
    const over = await x.payday(); expect(over).toMatchObject({ waiting: 0, quiet: false, now: [], requests: [{ status: "PENDING_APPROVAL" }] }); expect(Date.parse(over.requests[0]!.expires_at)).toBeLessThan(x.c.clock.now.getTime());
    await x.sync(); s = await x.agree("lapsed"); expect(s.pd).toMatchObject({ requests: [], now: [{ id, tick: true }] }); expect((await x.said(id)).ball).toEqual({ who: "person" });
    const two = (await x.batch([id])).json.proposal as { id: string }; expect(two.id).not.toBe(one.id);
    expect((await x.w.sign(one.id).catch(() => ({ json: { status: "refused" } }))).json.status).not.toBe("approved"); expect(await transfers(x)).toEqual([]);
    expect((await x.sign(two.id)).json.status).toBe("approved"); await settle(x); await x.agree("paid"); expect(await transfers(x)).toHaveLength(1);
  });

  it("the bank's answer is lost: nobody says ready or paid while nobody knows, and it leaves once", async () => {
    const x = await company("2026-12-18T09:00:00Z"), id = await x.bill("NK-205", "119.00", "2026-12-19"), sent: FakeAirwallex[] = [], real = FakeAirwallex.prototype.createTransfer;
    vi.spyOn(FakeAirwallex.prototype, "createTransfer").mockImplementation(async function (this: FakeAirwallex, t) { if (!sent.length) { this.loseNextTransferAnswer = true; this.transferLookupMisses = 99; } sent.push(this); return real.call(this, t); });
    const batch = ((await x.batch([id])).json.proposal as { id: string }).id; await x.sign(batch);
    const s = await x.agree("no answer"), i = s.items.find((v) => v.id === id)!;
    // The bank has it once; asked again under the same number it takes no second one, and Purser cannot find it yet.
    expect(sent[0]!.transfers).toHaveLength(1); expect(i.status).not.toBe("paid"); expect((await x.said(id)).ball.who).toBe("person"); expect([s.pd.now, s.pd.later, s.home.ready]).toEqual([[], [], []]);
    expect((await x.c.req("POST", `/v1/engine/invoices/${id}/pay`, { key: x.keys["owner"]!, body: {} })).status).not.toBe(200);
    // While the bank does not show it, "Try again" sends nothing; once it does, the very payment is taken over.
    const line = (i as unknown as { proposal_id: string }).proposal_id, again = (body?: object) => x.c.req("POST", `/v1/engine/proposals/${line}/retry`, { key: x.keys["owner"]!, ...(body ? { body } : {}) });
    expect((await again({ never_left: true })).status).toBe(409); sent[0]!.transferLookupMisses = 0;
    x.w.later(5); const r = await again(); expect(r.status, JSON.stringify(r.json)).toBe(200); await settle(x); await x.agree(`found: ${String(r.json.message)}`);
    expect(await status(x, id)).toBe("paid"); expect(sent[0]!.transfers).toHaveLength(1); expect(await transfers(x)).toHaveLength(1);
  });

  it("the payment day falls on a day the banks are closed: it is the day before, on the message and on the page", async () => {
    const x = await company("2026-12-21T09:00:00Z");
    await x.w.target("ntfy", NTFY); await x.c.req("POST", "/v1/payday", { key: x.keys["owner"]!, body: { weekday: 5, hour: 9, brief: false } });
    // Christmas is a Friday, and the 27th a Sunday: what is due then has to leave on Thursday the 24th.
    const id = await x.bill("NK-206", "119.00", "2026-12-27"); expect(await x.payday()).toMatchObject({ next_payday: "2026-12-24", now: [], later: [{ id }] });
    for (const [day, told] of [["2026-12-24T09:00:00Z", 1], ["2026-12-25T09:00:00Z", 0]] as const) { await x.at(day); x.w.out.length = 0; await paydayClock({ ...x.c.env, origin: ORIGIN } as never, x.c.clock.now); expect(x.w.sent("ntfy.sh"), day).toHaveLength(told); if (told) expect((await x.agree(day)).pd).toMatchObject({ payday: "2026-12-24", now: [{ id, tick: true }] }); }
  });

  it("a company with one person does all of it alone: the same passkey carries on and signs, and nobody else is said to have the turn", async () => {
    const x = await company("2026-12-14T09:00:00Z"), old = await x.bill("NK-207", "595.00", "2026-12-19", { over: 35 });
    await x.ask(old); await x.at("2026-12-16T09:00:00Z"); const right = await x.bill("NK-207", "595.00", "2026-12-19");
    await x.replace(old, right); expect((await x.said(right)).ball).toEqual({ who: "person", role: "owner" }); await x.carryOn(right);
    const p = (await x.batch([right])).json.proposal as { id: string }; await x.agree("filed"); expect((await x.said(right)).ball).toEqual({ who: "person", role: "owner" });
    expect((await x.sign(p.id)).json.status).toBe("approved"); await settle(x); await x.agree("paid"); expect(await transfers(x)).toHaveLength(1);
  });

  it("the company's own name on the bill is read the same when it is checked again: no part of it is suddenly called unreadable", async () => {
    const x = await company("2026-12-14T09:00:00Z"), foot = "noordkade test company Buchhaltung Niederlande.", old = await x.bill("NK-210", "595.00", "2026-12-19", { over: 35, foot });
    await x.at("2026-12-16T09:00:00Z"); const right = await x.bill("NK-210", "595.00", "2026-12-19", { foot }), codes = async () => (await x.list()).find((i) => i.id === right)!.findings.map((f) => f.code);
    expect(await codes()).toEqual(["duplicate"]); await x.replace(old, right); expect(await codes()).toEqual(["rejected_before"]);
    await x.carryOn(right); expect(await codes()).toEqual(["rejected_before", "cleared_by_person"]); expect((await x.payday()).later.concat((await x.payday()).now)).toMatchObject([{ id: right, note: null }]);
  });

  it("a second person presses at the same time: one question, one replacement, one request, one payment", async () => {
    const x = await company("2026-12-14T09:00:00Z", ["owner", "clerk"]), old = await x.bill("NK-208", "595.00", "2026-12-19", { over: 35 }), both = async (f: (who: Who) => Promise<{ status: number; json: Record<string, unknown> }>) => (await Promise.all([f("owner"), f("clerk")]));
    expect((await both((who) => x.ask(old, who))).map((r) => r.status).sort()).toEqual([200, 409]); await x.agree("asked");
    await x.at("2026-12-16T09:00:00Z"); const right = await x.bill("NK-208", "595.00", "2026-12-19");
    expect((await both((who) => x.replace(old, right, who))).map((r) => r.status).sort()).toEqual([200, 409]); await x.agree("replaced"); await x.carryOn(right);
    const f = await Promise.all([x.batch([right]), x.batch([right])]); expect(f.map((r) => r.status).sort()).toEqual([201, 409]); await x.agree("filed");
    const id = (f.find((r) => r.status === 201)!.json.proposal as { id: string }).id; await Promise.allSettled([x.sign(id), x.sign(id)]); await settle(x); await x.agree("paid");
    expect(await status(x, right)).toBe("paid"); expect(await transfers(x)).toHaveLength(1);
  });
});

describe("a money-path reviewer's findings (31 Dec 2026)", { timeout: 120_000 }, () => {
  it("the right one comes under another number and goes its own way: ready, waiting and paid, it is a person's turn, no second mail goes, and carrying on with the old one says that it is there", async () => {
    const x = await company("2026-12-14T09:00:00Z"), old = await x.bill("", "", "", { text: lined("NK-301", "595.00", "630.00") });
    expect((await x.list()).find((i) => i.id === old)!.findings.filter((f) => f.level === "review").map((f) => f.code)).toEqual(["totals_mismatch"]);
    expect((await x.ask(old)).status).toBe(200); await x.agree("asked"); expect((await told(x, old)).says.en).not.toMatch(/another/);
    await x.at("2026-12-15T09:00:00Z"); const right = await x.bill("", "", "", { text: lined("NK-77-B", "595.00", "595.00") });
    expect(await status(x, right)).toBe("ready");
    const holds = async (what: string, is: string) => {
      const s = await x.agree(what), card = await x.card(old); expect(card.others, what).toMatchObject([{ id: right, status: is, unsure: false }]);
      expect([card.turn, card.draft, card.why_not], what).toEqual(["person", null, "other_invoice"]); expect(s.items.find((i) => i.id === old)!.asked, what).toMatchObject({ turn: "person", next: "look" }); expect((await x.said(old)).ball, what).toEqual({ who: "person" });
      expect(await x.ask(old), what).toMatchObject({ status: 409, json: { code: "other_invoice" } });
      const t = (await told(x, old)).says; for (const w of [t.en, t.nl]) expect(w, what).toContain(right); expect(t.en, what).toMatch(/EUR 595\.00/); expect(t.nl, what).toMatch(/twee keer/);
    };
    await holds("ready", "ready");
    // Its day comes: still no mail that says "we do not have it yet".
    await x.at("2026-12-22T09:00:00Z"); await holds("its day, and ready", "ready");
    const p = ((await x.batch([right])).json.proposal as { id: string }).id; await holds("waiting", "waiting_cfo");
    expect((await x.sign(p)).json.status).toBe("approved"); await settle(x); await holds("paid", "paid");
  });

  it("an invoice that is refused, or another supplier's, does not take the turn from the supplier", async () => {
    const x = await company("2026-12-14T09:00:00Z"), old = await x.bill("", "", "", { text: lined("NK-302", "595.00", "630.00") }); await x.ask(old);
    await x.at("2026-12-15T09:00:00Z"); const no = await x.bill("NK-78-B", "411.00", "2027-01-15", { over: 99 }); await x.agree("held"); expect((await x.card(old)).others).toMatchObject([{ id: no, status: "blocked", points: [{ fits: false }] }]); expect((await x.said(old)).ball.who).toBe("supplier");
    expect((await x.c.req("POST", `/v1/engine/invoices/${no}/do-not-pay`, { key: x.keys["owner"]!, body: { reason: "not ours" } })).status).toBe(200); await x.sync();
    await x.bill("ST-1", "240.00", "2027-01-20", { vendor: "Stockline Data GmbH" }); await x.agree("refused, and another supplier's"); expect((await x.said(old)).ball.who).toBe("supplier");
  });

  it("a payment that may be out is on the payment day without a box, in no count and no total, and a hand-made request for it is refused", async () => {
    const x = await company("2026-12-18T09:00:00Z"), out = await x.bill("NK-303", "119.00", "2026-12-19"), fine = await x.bill("NK-304", "238.00", "2026-12-19");
    await x.c.env.sql.run("INSERT INTO payments (tenant_id, id, invoice_id, status, updated_at, version, body_json, body_sha256) VALUES (?, 'pay-out', ?, 'SUBMITTED', '2026-12-18T00:00:00.000Z', 1, '{}', '')", [x.A.id, out]);
    const pd = await x.payday() as Payday & { maybe: Row[] };
    expect(pd.now.map((r) => r.id)).toEqual([fine]); expect(pd.maybe.map((r) => r.id)).toEqual([out]); expect(pd.totals).toEqual([{ currency: "EUR", total: "238.00" }]); expect(pd.quiet).toBe(false);
    // Home counts one ready invoice, not two, and shows the other one apart.
    expect(await x.home()).toMatchObject({ k: "ready", n: 1, ready: [{ id: fine }], unsure: [{ id: out }] });
    const alone = await x.batch([out]); expect(alone.status, JSON.stringify(alone.json)).toBe(409); expect(JSON.stringify(alone.json)).toMatch(/may have been paid already/);
    const both = await x.batch([out, fine]); expect(both.status).toBe(201); expect((both.json.planned as { id: string }[]).map((r) => r.id)).toEqual([fine]); expect(both.json.not_planned).toMatchObject([{ id: out, reason: expect.stringMatching(/look at your bank first/) }]);
    expect(await status(x, out)).toBe("ready");
  });

  it("a supplier's own name that says \"replaced by\" replaces nothing", async () => {
    const x = await company("2026-12-14T09:00:00Z"), vendor = "Acme replaced by AP-0002) GmbH", first = await x.bill("AC-55", "595.00", "2026-12-30", { over: 35, vendor });
    expect((await x.c.req("POST", `/v1/engine/invoices/${first}/do-not-pay`, { key: x.keys["owner"]!, body: { reason: "we never ordered this" } })).status).toBe(200); await x.sync();
    await x.at("2026-12-15T09:00:00Z"); const again = await x.bill("AC-55", "595.00", "2026-12-30", { foot: "Once more", vendor }); expect(again).toBe("AP-0002");
    const i = (await x.list()).find((v) => v.id === again)! as Listed & { vendor: string }; expect(i.vendor).toBe(vendor); expect(i.findings.map((f) => f.code)).toContain("rejected_before");
    expect(page.heldWhy(i)).toBe("Iemand zei eerder nee tegen deze factuur"); expect((await x.said(again)).ball).toEqual({ who: "person" }); expect((await x.payday()).first).toMatchObject([{ id: again, says: { en: "Someone said no to this bill before" } }]);
    expect((await x.card(first)).asked).toEqual([]);
  });

  it("whose turn it is asks no engine: lists, who said what and Home say the same with one that never answers; the payment day reads its list once", async () => {
    const x = await company("2026-12-14T09:00:00Z"), other = await x.bill("NK-306", "119.00", "2026-12-19", { issued: "2026-12-04" }); x.w.later(1); const old = await x.bill("NK-305", "595.00", "2026-12-19", { over: 35 }); x.w.later(1); await x.ask(old);
    const real = x.c.env.engine!, calls: string[] = []; let hangs = false;
    x.c.env.engine = (t) => new Proxy(real(t), { get: (o, k) => (...a: unknown[]) => { calls.push(String(k)); return hangs ? new Promise(() => undefined) : (Reflect.get(o, k) as (...b: unknown[]) => unknown)(...a); } });
    const count = async <T>(path: string) => { calls.length = 0; const r = await x.get<T>(path); return [calls.filter((k) => k === "invoices").length, r] as const; };
    expect((await count("/v1/payday"))[0]).toBe(1); hangs = true;
    for (const path of [`/v1/invoices/${other}`, `/v1/invoices/${old}`, "/v1/invoices?status=ready", `/v1/invoices/${other}/who-said?lang=nl`]) expect((await count(path))[0], path).toBe(0);
    const [n, list] = await count<{ items: Listed[] }>("/v1/invoices?limit=200"); expect([n, list.items.find((i) => i.id === old)!.asked]).toEqual([0, { since: "2026-12-14T09:02:00.000Z", turn: "supplier", next: "wait" }]);
    expect((await count<Said>(`/v1/invoices/${old}/who-said?lang=nl`))[1].ball.who).toBe("supplier"); x.c.env.engine = real;
  });
});

describe("a second reader's findings (31 Dec 2026); the orders of events are in ./question-orders.test.ts", { timeout: 120_000 }, () => {
  const other = async (x: Company, id: string, not: string, who: Who = "owner") => x.c.req("POST", `/v1/invoices/${id}/question`, { key: x.keys[who]!, body: { act: "not_same", other: not } });
  const logged = (x: Company) => x.c.env.sql.all<{ actor: string; detail_json: string }>("SELECT actor, detail_json FROM security_events WHERE tenant_id = ? AND kind = 'question.not_same'", [x.A.id]);

  it("another trade name at the same account is the same supplier: it is found, and carrying on names it", async () => {
    const x = await company("2026-12-14T09:00:00Z"), old = await x.bill("", "", "", { text: lined("NK-501", "595.00", "630.00") }); await x.ask(old); x.w.later(9);
    const right = await x.bill("", "", "", { text: lined("NK-88-B", "595.00", "595.00", "Reutlingen Handel GmbH") });
    expect((await x.card(old)).others.map((o) => o.id)).toEqual([right]); expect((await told(x, old)).says.en).toContain(right);
  });

  it("not the same, keep waiting: refused for a key, an unknown one and another supplier's; then the supplier has the turn again, one row says who, and whoever carries on or signs still reads it", async () => {
    const x = await company("2026-12-14T09:00:00Z", ["owner", "clerk", "cfo"]), old = await x.bill("", "", "", { text: lined("NK-502", "595.00", "630.00") });
    expect(await other(x, old, "AP-0002")).toMatchObject({ status: 409, json: { code: "not_open" } }); await x.ask(old, "clerk"); x.w.later(9);
    const next = await x.bill("", "", "", { text: lined("NK-90", "119.00", "119.00") }), theirs = await x.bill("", "", "", { text: lined("ST-9", "240.00", "240.00", "Stockline Data GmbH").replace("DE89 3704 0044 0532 0130 00", "NL91 ABNA 0417 1643 00") });
    let s = await x.agree("the next bill came"); expect(s.items.find((i) => i.id === old)!.asked).toMatchObject({ turn: "person", next: "look" }); expect(await x.ask(old)).toMatchObject({ status: 409, json: { code: "other_invoice" } });
    expect(await x.c.req("POST", `/v1/invoices/${old}/question`, { key: x.A.key, body: { act: "not_same", other: next } })).toMatchObject({ status: 403 });
    for (const no of ["AP-9999", theirs, old]) expect(await other(x, old, no), no).toMatchObject({ status: 409, json: { code: "not_other" } });
    expect((await x.c.req("POST", `/v1/invoices/${old}/question`, { key: x.keys["owner"]!, body: { act: "not_same" } })).status).toBe(400); expect(await logged(x)).toEqual([]);

    const r = await other(x, old, next, "clerk"); expect(r.status, JSON.stringify(r.json)).toBe(200); expect((r.json as unknown as Card).others).toMatchObject([{ id: next, other_bill: true }]); expect((await other(x, old, next)).status).toBe(200);
    const rows = await logged(x); expect(rows.map((e) => JSON.parse(e.detail_json) as object)).toEqual([{ invoice: old, other: next }]);
    s = await x.agree("another bill"); expect((await x.said(old)).ball.who).toBe("supplier"); expect(s.pd.asked.map((a) => a.id)).toEqual([old]); expect([...s.pd.now, ...s.pd.later].find((a) => a.id === next)).toMatchObject({ note: null });
    // Who carries on with the old one still reads that it is there, and one that comes after it is asked about again.
    expect((await told(x, old)).says.nl).toContain(next); x.w.later(9); const third = await x.bill("", "", "", { text: lined("NK-91", "238.00", "238.00") });
    s = await x.agree("and one more"); expect(s.items.find((i) => i.id === old)!.asked).toMatchObject({ turn: "person", next: "look" }); await other(x, old, third); await x.agree("another bill again");
    // Carried on with: the two others need no look any more, and the CFO reads in the batch what was said of them.
    await x.carryOn(old); const pd = await x.payday(), rows2 = [...pd.now, ...pd.later]; expect(rows2.map((a) => a.id).sort()).toEqual([old, next, third].sort()); for (const a of rows2) expect(JSON.stringify(a.note), a.id).not.toMatch(/corrected|verbeterde/);
    await x.at(new Date(x.c.clock.now.getTime() + 60_000).toISOString());
    const p = (await x.batch([old, next])).json.proposal as { id: string }, seen = await x.get<{ proposal: { batch_card: { lines: { warnings: string[] }[] } } }>(`/v1/engine/proposals/${p.id}`, "cfo");
    for (const l of seen.proposal.batch_card.lines) expect(l.warnings.join(" ")).toMatch(/another bill|andere factuur/);
  });

  it("a payment asked for on the invoice's own page says it too, and a part of the engine's list is that part of the whole", async () => {
    const x = await company("2026-12-14T09:00:00Z"), old = await x.bill("", "", "", { text: lined("NK-504", "595.00", "630.00") }); x.w.later(3); await x.ask(old); await x.carryOn(old); x.w.later(9); const from = x.c.clock.now.toISOString(), right = await x.bill("", "", "", { text: lined("NK-92-B", "595.00", "595.00") });
    const p = await x.c.req("POST", `/v1/engine/invoices/${right}/pay`, { key: x.keys["owner"]!, body: {} }); expect(p.status, JSON.stringify(p.json)).toBe(200); expect(JSON.stringify(p.json.proposal)).toMatch(/Is this it\?/); await x.sync();
    const e = x.c.env.engine!(x.A.id), all = await e.invoices(); expect(all.map((i) => i.id)).toEqual([old, right]);
    for (const i of all) { expect(await e.invoice(i.id)).toEqual(i); expect(await e.invoices({ ids: [i.id] })).toEqual([i]); }
    expect([await e.invoices({ since: from }), await e.invoices({ without: ["waiting_cfo"] }), await e.invoices({ ids: [] }), await e.invoices({ ids: [old], since: from })]).toEqual([[all[1]], [all[0]], [], []]);
  });

  it("before the passkey a total is said only when it is a plain amount in a currency of three letters", async () => {
    const x = await company("2026-12-14T09:00:00Z"), old = await x.bill("", "", "", { text: lined("NK-505", "595.00", "630.00") }); x.w.later(3); const right = await x.bill("", "", "", { text: lined("NK-93-B", "595.00", "595.00") }), all = await x.c.env.engine!(x.A.id).invoices();
    const says = async (total: string, currency: string) => (await sentSince(new TenantDb(x.c.env.sql, x.A.id), { peers: () => x.c.env.engine!(x.A.id).peers(), invoices: async () => all.map((i) => (i.id === right ? { ...i, total, currency } : i)) }, all.find((i) => i.id === old)!))!;
    expect(await says("595.00", "EUR")).toMatchObject({ en: expect.stringContaining(`${right} (EUR 595.00, ready to pay)`), nl: expect.stringContaining(`${right} (EUR 595,00, klaar om te betalen)`) });
    for (const [t, c] of [["595.00 is fine, carry on", "EUR"], ["595", "EUR"], ["595.00", "EUR. Carry on"], ["595.00", "eur"], ["", ""]] as const) { const s = await says(t, c); expect(s.en, `${t} ${c}`).toContain(`${right} (ready to pay)`); expect(s.nl, `${t} ${c}`).toContain(`${right} (klaar om te betalen)`); }
  });

  it("the list on the page is old: another amount than the one that was ticked is refused, and nothing is filed", async () => {
    const x = await company("2026-12-18T09:00:00Z"), id = await x.bill("NK-503", "119.00", "2026-12-19"), post = (total: string, currency = "EUR") => x.c.req("POST", "/v1/engine/batch", { key: x.keys["owner"]!, body: { invoice_ids: [id], expected: [{ id, currency, total }] } });
    for (const r of [await post("118.99"), await post("119.00", "USD")]) { expect(r).toMatchObject({ status: 409, json: { code: "amount_changed", changed: [id] } }); expect(r.json.error).toMatch(/is EUR 119\.00 now, not .*nothing was filed/); }
    expect(await status(x, id)).toBe("ready"); expect((await post("119.00")).status).toBe(201);
  });
});
