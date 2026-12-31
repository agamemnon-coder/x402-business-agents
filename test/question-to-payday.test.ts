// One wrong invoice from the day it comes in to the day it is paid, over the real engine and a real server on this computer:
// the question to its supplier (cloud/src/questions.ts), who said what (whoSaid.ts), the payment day (payday.ts) and Home
// (consoleToday.ts) speak of the same invoice, so after every step they are held against each other: whose turn it is, what is
// ready, what waits. First the good way, with a clerk, an owner and a CFO; then the same way with things going wrong. The
// stand-in bank, made-up suppliers, test money, nothing on the network. In a browser: test/browser/question-to-payday.check.ts.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { runInNewContext } from "node:vm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { handle } from "../cloud/src/app.js";
import { OWN_BANK_JS } from "../cloud/src/consoleOwnBank.js";
import { OUTSIDE_JS } from "../cloud/src/consolePaidElsewhere.js";
import { TODAY_JS } from "../cloud/src/consoleToday.js";
import { closeEnded } from "../cloud/src/questions.js";
import { paydayClock } from "../cloud/src/payday.js";
import { FakeAirwallex } from "../src/redteam/airwallex.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { pdfOf } from "./fakes/pdf.js";
import { addPerson, boundProof, listedSession, ORIGIN, RP } from "./support/cloud.js";
import { billText, paydayWorld } from "./support/paydayWorld.js";

interface Ball { who: string; role?: string; since?: string }
interface Asked { since: string; turn: "supplier" | "person"; next: string }
interface Listed { id: string; status: string; asked?: Asked; findings: { code: string; level: string }[] }
interface Row { id: string; tick: boolean; note: { en: string; nl: string } | null }
interface Payday { next_payday: string | null; payday: string | null; now: Row[]; later: Row[]; first: { id: string; says: { en: string; nl: string } }[]; asked: { id: string; since: string }[]; requests: { id: string; status: string; expires_at: string }[]; waiting: number; quiet: boolean; totals: { currency: string; total: string }[] }
interface Card { turn: string | null; draft: unknown; why_not: string | null; asked: { n: number; due: boolean; closed_why: string | null; answer_invoice_id: string | null }[]; candidates: { id: string; points: { fits: boolean | null }[] }[]; others: { id: string; status: string; unsure: boolean; points: { fits: boolean | null }[] }[] }
interface Said { lines: { who: string; word: string; used: boolean; says: string; verdict: string }[]; ball: Ball }
interface Home { k: string | null; n: number; held: Listed[]; asked: Listed[]; ready: Listed[]; sign: Listed[]; others: Listed[]; out: Listed[]; fresh: Listed[] }
type Who = "owner" | "cfo" | "clerk";

const page = runInNewContext(`const NL=true,S=null,toCents=(v)=>Math.round(Number(v)*100),isCn=(i)=>i.doc_kind==='credit_note'||!!i.credit_note;${OWN_BANK_JS};${OUTSIDE_JS};${TODAY_JS};({homeCount,heldWhy,heldNext,readyWhy})`,
  { Intl, Date, setTimeout, document: { addEventListener: () => undefined }, addEventListener: () => undefined, el: () => ({}), ic: () => ({}) }) as { homeCount(m: object, items: object[], stands?: object): Home; heldWhy(i: object): string; heldNext(i: object): string; readyWhy(i: object): string };

const NTFY = "https://ntfy.sh/purser-question-to-payday-topic", open: (() => void)[] = [];
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); });
afterEach(() => { for (const f of open.splice(0)) f(); vi.restoreAllMocks(); });
afterAll(() => { vi.useRealTimers(); });

/** A company on a server of its own, with the people it has; every request of the test goes over HTTP. */
async function company(now: string, people: readonly Who[] = ["owner"]) {
  const w = await paydayWorld("noordkade", { now, clock: (d) => { vi.setSystemTime(d); }, key: !people.includes("cfo") }), { c, A } = w;
  const server: Server = createServer((q, res) => void (async () => {
    const chunks: Buffer[] = []; for await (const x of q) chunks.push(x as Buffer);
    const r = await handle(new Request(`${ORIGIN}${q.url!}`, { method: q.method!, headers: q.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), c.env);
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
  })());
  await new Promise<void>((r) => { server.listen(0, "127.0.0.1", () => { r(); }); });
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  open.push(() => { server.closeAllConnections(); server.close(); c.close(); });
  c.req = async (method, path, o = {}) => {
    const headers: Record<string, string> = { origin: ORIGIN, ...(o.body !== undefined ? { "content-type": "application/json" } : {}), ...(o.key ? { authorization: `Bearer ${o.key}` } : {}), ...(o.headers ?? {}) };
    const res = await fetch(`${at}${path}`, { method, headers, ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}) }), text = await res.text();
    return { status: res.status, json: (text.startsWith("{") ? JSON.parse(text) : {}) as Record<string, unknown>, res };
  };
  const ids: Partial<Record<Who, string>> = { owner: A.owner }, keys: Record<string, string> = { owner: A.session };
  for (const r of people) if (r !== "owner") { const p = await addPerson(c, "noordkade", A.session, r, r === "cfo" ? "Test CFO" : "Test Clerk"); ids[r] = p.id; keys[r] = p.session; }
  const phone = new FakeAuthenticator("platform"); let count = 0;
  if (ids.cfo) {
    const s = await c.req("POST", "/v1/engine/passkey/start", { key: keys["cfo"]! }), f = await c.req("POST", "/v1/engine/passkey/finish", { key: keys["cfo"]!, body: { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
    if (f.status >= 300) throw new Error(JSON.stringify(f.json));
  }
  const sync = () => c.env.engine!(A.id).sync();
  const get = async <T>(path: string, who: Who = "owner"): Promise<T> => { const r = await c.req("GET", path, { key: keys[who]! }); expect(r.status, `${path} ${JSON.stringify(r.json)}`).toBe(200); return r.json as T; };
  const my = {
    w, c, A, keys, get, sync,
    /** The clock moves to then, and everybody signs in again. */
    at: async (iso: string) => { w.later((Date.parse(iso) - c.clock.now.getTime()) / 60_000); for (const r of Object.keys(ids) as Who[]) keys[r] = await listedSession(c, { tenantId: A.id, userId: ids[r]!, role: r }); A.session = keys["owner"]!; },
    bill: async (no: string, amount: string, due: string, o: { over?: number; foot?: string; text?: string; vendor?: string } = {}) => {
      const text = o.text ?? billText({ no, amount, due, issued: "2026-12-10", ...(o.vendor ? { vendor: o.vendor } : {}) }), wrong = o.over ? text.replace(/^Total due .*$/m, `Total due EUR ${(Number(amount) + o.over).toFixed(2)}`) : text;
      const r = await c.req("POST", "/v1/engine/documents", { key: keys["owner"]!, body: { filename: `${no}.pdf`, base64: (await pdfOf(o.foot ? `${wrong}\n${o.foot}` : wrong)).toString("base64") } });
      expect(r.status, JSON.stringify(r.json)).toBe(200); await sync();
      return (r.json.invoice as { id: string }).id;
    },
    ask: (id: string, who: Who = "owner") => c.req("POST", `/v1/invoices/${id}/question`, { key: keys[who]!, body: { act: "asked", lang: "nl" } }),
    /** "This one replaces the old one", as the page presses it. */
    replace: async (old: string, by: string, who: Who = "owner") => { const r = await c.req("POST", `/v1/engine/invoices/${old}/do-not-pay`, { key: keys[who]!, body: { reason: `replaced by ${by}` } }); await sync(); return r; },
    carryOn: async (id: string) => {
      const note = "it is the corrected invoice we asked for", proof = await boundProof(c, keys["owner"]!, A.ownerPasskey, { action: "clear_hold", target: id, text: note });
      const r = await c.req("POST", `/v1/engine/invoices/${id}/hold-cleared`, { key: keys["owner"]!, body: { note, ...proof } }); expect(r.status, JSON.stringify(r.json)).toBe(200); await sync();
    },
    batch: async (list: string[]) => { const r = await c.req("POST", "/v1/engine/batch", { key: keys["owner"]!, body: { invoice_ids: list } }); await sync(); return r; },
    sign: async (id: string) => {
      if (!ids.cfo) { const r = await w.sign(id); await sync(); return r; }
      const p = (await get<{ proposal: { terms_sha256: string; challenge: string } }>(`/v1/engine/proposals/${id}`, "cfo")).proposal;
      const r = await c.req("POST", `/v1/engine/proposals/${id}/approve`, { key: keys["cfo"]!, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++count }) } }); await sync(); return r;
    },
    list: async () => (await get<{ items: Listed[] }>("/v1/invoices?limit=200")).items,
    card: (id: string) => get<Card>(`/v1/invoices/${id}/question`), said: (id: string, who: Who = "owner") => get<Said>(`/v1/invoices/${id}/who-said?lang=nl`, who), payday: (who: Who = "owner") => get<Payday>("/v1/payday", who),
    home: async (who: Who = "owner") => page.homeCount(await get("/v1/me", who), (await get<{ items: Listed[] }>("/v1/invoices?limit=200", who)).items, (await get<{ stands?: object }>("/v1/home", who)).stands),
    agree: async (what: string) => {
      const [items, home, pd, qs] = [await my.list(), await my.home(), await my.payday(), (await get<{ items: { invoice_id: string; turn: string; due: boolean; answer: string[] }[] }>("/v1/questions")).items], in_ = (l: readonly { id: string }[] | undefined, id: string) => !!l?.some((x) => x.id === id);
      for (const i of items) {
        const { ball } = await my.said(i.id), card = await my.card(i.id), q = qs.find((x) => x.invoice_id === i.id), say = `${what}: ${i.id} ${i.status} ${JSON.stringify({ ball, turn: card.turn, asked: i.asked })}`;
        const supplier = ball.who === "supplier", live = card.asked.length > 0 && !card.asked.at(-1)!.closed_why;
        // The supplier's turn: on the last line, on the card, in the list, on Home and on the payment day, or on none of them.
        expect([card.turn === "supplier", i.asked?.turn === "supplier", q?.turn === "supplier", home.asked.some((a) => a.id === i.id && a.asked!.turn === "supplier"), in_(pd.asked, i.id)], say).toEqual(Array(5).fill(supplier));
        // A question that is open names the invoice in every list, and one that is over in none.
        expect([!!q, !!i.asked], say).toEqual([live, live]);
        // Nobody is asked to look at what the supplier has, and nothing the supplier has is called ready.
        const held = ["blocked", "needs_review", "needs_vendor"].includes(i.status);
        expect([in_(home.held, i.id) || in_(home.fresh, i.id), in_(pd.first, i.id)], say).toEqual([held && !supplier, held && !supplier]);
        // While it is the supplier's turn there is no mail to send and no answer to look at.
        if (supplier) { expect(card, say).toMatchObject({ draft: null, candidates: [] }); expect(q, say).toMatchObject({ due: false, answer: [] }); }
        if (held && !supplier) expect(ball.who, say).toBe("person");
        // Ready is ready everywhere; a payment of it that may be out is a person's to look at.
        expect([in_(home.ready, i.id), in_(pd.now, i.id) || in_(pd.later, i.id)], say).toEqual([i.status === "ready", i.status === "ready"]);
        if (["paid", "rejected"].includes(i.status)) expect([ball.who, card.turn], say).toEqual(["nobody", null]);
      }
      // What waits for a signature waits on the payment day too; what somebody decided on, or may be out, does not.
      const stands = (await get<{ stands: Record<string, unknown> }>("/v1/home")).stands; expect(pd.requests, what).toHaveLength(items.filter((i) => i.status === "waiting_cfo" && !stands[i.id]).length);
      expect(pd.quiet && (pd.waiting > 0 || pd.first.length > 0 || pd.asked.length > 0), what).toBe(false);
      return { items, home, pd, qs };
    },
  };
  return my;
}
type Company = Awaited<ReturnType<typeof company>>;
/** A bill whose one line says less than its total, and nothing of VAT: a person may carry on over that. */
const lined = (no: string, line: string, total: string) => [
  "Bergtex Textil GmbH", "Textilweg 4, 72760 Reutlingen, Germany", "", `INVOICE ${no}`, "Date: 10 December 2026", "Due date: 15 January 2027", "", "Bill to: Noordkade", "", `${"Description".padEnd(46)}Amount`,
  `${"Down jackets, production lot November 2026".padEnd(46)}EUR ${line}`, "", `${"Total due".padEnd(46)}EUR ${total}`, "", "Pay by SWIFT to:", "Account name: Bergtex Textil GmbH", "IBAN: DE89 3704 0044 0532 0130 00", "BIC: COBADEFFXXX", `Payment reference: ${no}`].join("\n");
/** Until the stand-in bank is done with what was signed. */
const settle = async (x: Company) => { for (let n = 0; n < 4; n++) { x.w.later(1); await x.sync(); } };
const status = async (x: Company, id: string) => (await x.list()).find((i) => i.id === id)!.status;
/** What left for the bank, by the company's own copy of its ledger. */
const transfers = (x: Company) => x.c.env.sql.all<{ invoice_id: string | null; status: string }>("SELECT invoice_id, status FROM payments WHERE tenant_id = ?", [x.A.id]);

describe("the good way, with a clerk, an owner and a CFO", { timeout: 120_000 }, () => {
  it("wrong, asked, answered, replaced, carried on, listed, one signature, paid once; and every screen says the same at each step", async () => {
    const x = await company("2026-12-14T09:00:00Z", ["owner", "cfo", "clerk"]);
    await x.w.target("ntfy", NTFY);
    expect((await x.c.req("POST", "/v1/payday", { key: x.keys["owner"]!, body: { weekday: 5, hour: 9, brief: true } })).status).toBe(200);
    const old = await x.bill("NK-201", "595.00", "2026-12-19", { over: 35 }), other = await x.bill("NK-117", "238.00", "2026-12-18");
    // 1. Stopped: a person's turn, and who said what names the checks and why.
    let s = await x.agree("stopped");
    expect(await x.said(old)).toMatchObject({ ball: { who: "person" } });
    expect((await x.said(old)).lines.find((l) => l.who === "checks")).toMatchObject({ verdict: "stop", used: true, says: "De bedragen kloppen niet." });
    expect(s.pd.first.map((r) => r.id)).toEqual([old]); expect(s.home).toMatchObject({ k: "held", n: 1 });

    // 2. Asked, by the clerk: the supplier's turn, everywhere. Nobody is told to look at it, and Home goes on with what is ready.
    x.w.later(1); expect((await x.ask(old, "clerk")).status).toBe(200);
    s = await x.agree("asked");
    expect((await x.said(old)).ball).toEqual({ who: "supplier", since: "2026-12-14T09:01:00.000Z" });
    expect(s.pd).toMatchObject({ first: [], asked: [{ id: old, since: "2026-12-14T09:01:00.000Z" }] }); expect(s.home).toMatchObject({ k: "ready", n: 1 });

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
  /** What an owner is told before the passkey, when they would carry on with this one. */
  const told = async (x: Company, id: string) => (await x.c.req("POST", "/v1/engine/hold-actions/challenge", { key: x.keys["owner"]!, body: { action: "clear_hold", target: id, text: "we agreed on this amount by phone" } })).json as { says: { en: string; nl: string } };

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

  it("lists ask the engine only for an invoice in them that is asked about, once, and an engine that never answers costs them a moment", async () => {
    const x = await company("2026-12-14T09:00:00Z"), old = await x.bill("NK-305", "595.00", "2026-12-19", { over: 35 }), other = await x.bill("NK-306", "119.00", "2026-12-19"); await x.ask(old);
    const real = x.c.env.engine!, calls: string[] = []; let hangs = false;
    x.c.env.engine = (t) => new Proxy(real(t), { get: (o, k) => (...a: unknown[]) => { calls.push(String(k)); return hangs ? new Promise(() => undefined) : (Reflect.get(o, k) as (...b: unknown[]) => unknown)(...a); } });
    const count = async (path: string) => { calls.length = 0; const r = await x.get<object>(path); return [calls.filter((k) => k === "invoices").length, r] as const; };
    expect((await count(`/v1/invoices/${other}`))[0]).toBe(0); expect((await count("/v1/invoices?status=ready"))[0]).toBe(0); expect((await count(`/v1/invoices/${other}/who-said?lang=nl`))[0]).toBe(0);
    expect((await count("/v1/invoices?limit=200"))[0]).toBe(1); expect((await count("/v1/payday"))[0]).toBe(1); expect((await count(`/v1/invoices/${old}/who-said?lang=nl`))[0]).toBe(1);
    hangs = true; const at = performance.now();
    const list = (await count("/v1/invoices?limit=200"))[1] as { items: Listed[] }; expect(list.items.map((i) => i.id).sort()).toEqual([old, other]); expect(list.items.some((i) => i.asked)).toBe(false);
    // Whose turn it is is then not known, and that is what it says: never "it is your turn" on a guess.
    expect(((await count(`/v1/invoices/${old}/who-said?lang=nl`))[1] as Said).ball).toEqual({ who: "unknown" });
    expect(performance.now() - at).toBeLessThan(6_000); x.c.env.engine = real;
  });
});
