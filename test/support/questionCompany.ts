// A company on a server of its own for the tests of a question to a supplier and what it is paid by (../question-to-payday.test.ts,
// ../question-orders.test.ts): the real engine, the stand-in bank, a real passkey signature, made-up suppliers and test money.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { runInNewContext } from "node:vm";
import { afterAll, afterEach, beforeAll, expect, vi } from "vitest";
import { handle } from "../../cloud/src/app.js";
import { OWN_BANK_JS } from "../../cloud/src/consoleOwnBank.js";
import { OUTSIDE_JS } from "../../cloud/src/consolePaidElsewhere.js";
import { closeEnded } from "../../cloud/src/questions.js";
import { TODAY_JS } from "../../cloud/src/consoleToday.js";
import { FakeAuthenticator } from "../../src/redteam/authenticator.js";
import { pdfOf } from "../fakes/pdf.js";
import { addPerson, boundProof, listedSession, ORIGIN, RP } from "./cloud.js";
import { billText, paydayWorld } from "./paydayWorld.js";

export interface Ball { who: string; role?: string; since?: string }
export interface Asked { since: string; turn: "supplier" | "person"; next: string }
/** Beside an invoice that may be the same bill as another one of its supplier, after a corrected one was asked for (cloud/src/questions.ts). */
export interface Double { id: string; asked: string; state: string; answered: string | null; says: { en: string; nl: string } }
export interface Listed { id: string; status: string; asked?: Asked; double?: Double; findings: { code: string; level: string }[] }
export interface Row { id: string; tick: boolean; note: { en: string; nl: string } | null }
export interface Payday { next_payday: string | null; payday: string | null; now: Row[]; later: Row[]; first: { id: string; says: { en: string; nl: string } }[]; asked: { id: string; since: string }[]; requests: { id: string; status: string; expires_at: string }[]; waiting: number; quiet: boolean; totals: { currency: string; total: string }[] }
export interface Card { turn: string | null; draft: unknown; why_not: string | null; asked: { n: number; due: boolean; closed_why: string | null; answer_invoice_id: string | null }[]; candidates: { id: string; points: { fits: boolean | null }[] }[]; others: { id: string; status: string; unsure: boolean; points: { fits: boolean | null }[] }[] }
export interface Said { lines: { who: string; word: string; used: boolean; says: string; verdict: string }[]; ball: Ball }
export interface Home { k: string | null; n: number; held: Listed[]; asked: Listed[]; ready: Listed[]; unsure: Listed[]; sign: Listed[]; others: Listed[]; out: Listed[]; fresh: Listed[] }
export type Who = "owner" | "cfo" | "clerk";

export const page = runInNewContext(`const NL=true,S=null,toCents=(v)=>Math.round(Number(v)*100),isCn=(i)=>i.doc_kind==='credit_note'||!!i.credit_note;${OWN_BANK_JS};${OUTSIDE_JS};${TODAY_JS};({homeCount,heldWhy,heldNext,readyWhy})`,
  { Intl, Date, setTimeout, document: { addEventListener: () => undefined }, addEventListener: () => undefined, el: () => ({}), ic: () => ({}) }) as { homeCount(m: object, items: object[], stands?: object): Home; heldWhy(i: object): string; heldNext(i: object): string; readyWhy(i: object): string };

export const NTFY = "https://ntfy.sh/purser-question-to-payday-topic", open: (() => void)[] = [];
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); });
afterEach(() => { for (const f of open.splice(0)) f(); vi.restoreAllMocks(); });
afterAll(() => { vi.useRealTimers(); });

/** A company on a server of its own, with the people it has; every request of the test goes over HTTP. */
export async function company(now: string, people: readonly Who[] = ["owner"]) {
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
    bill: async (no: string, amount: string, due: string, o: { over?: number; foot?: string; text?: string; vendor?: string; issued?: string } = {}) => {
      const text = o.text ?? billText({ no, amount, due, issued: o.issued ?? "2026-12-10", ...(o.vendor ? { vendor: o.vendor } : {}) }), wrong = o.over ? text.replace(/^Total due .*$/m, `Total due EUR ${(Number(amount) + o.over).toFixed(2)}`) : text;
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
    /** What the nightly run does for the questions (cloud/src/edge/autopilot.ts). */
    night: async () => closeEnded(c.env.sql, A.id, await c.env.engine!(A.id).invoices(), c.clock.now),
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
export type Company = Awaited<ReturnType<typeof company>>;
/** A bill whose one line says less than its total, and nothing of VAT: a person may carry on over that. */
export const lined = (no: string, line: string, total: string, vendor = "Bergtex Textil GmbH", date = "Date: 10 December 2026") => [
  vendor, "Textilweg 4, 72760 Reutlingen, Germany", "", `INVOICE ${no}`, date, "Due date: 15 January 2027", "", "Bill to: Noordkade", "", `${"Description".padEnd(46)}Amount`,
  `${"Down jackets, production lot November 2026".padEnd(46)}EUR ${line}`, "", `${"Total due".padEnd(46)}EUR ${total}`, "", "Pay by SWIFT to:", `Account name: ${vendor}`, "IBAN: DE89 3704 0044 0532 0130 00", "BIC: COBADEFFXXX", `Payment reference: ${no}`].join("\n");
/** Until the stand-in bank is done with what was signed. */
export const settle = async (x: Company) => { for (let n = 0; n < 4; n++) { x.w.later(1); await x.sync(); } };
export const status = async (x: Company, id: string) => (await x.list()).find((i) => i.id === id)!.status;
/** What left for the bank, by the company's own copy of its ledger. */
export const transfers = (x: Company) => x.c.env.sql.all<{ invoice_id: string | null; status: string }>("SELECT invoice_id, status FROM payments WHERE tenant_id = ?", [x.A.id]);
/** What an owner is told before the passkey, when they would carry on with this one. */
export const told = async (x: Company, id: string) => (await x.c.req("POST", "/v1/engine/hold-actions/challenge", { key: x.keys["owner"]!, body: { action: "clear_hold", target: id, text: "we agreed on this amount by phone" } })).json as { says: { en: string; nl: string } };
