// What the portal keeps, reads ahead and draws first (cloud/src/consoleFast.ts, 28 Dec 2026), by the console's own script. The
// memory is of one session only, is emptied by whatever is sent, and never stands in for what a payment or a signature
// reads; the three reads before Face ID go beside each other and each of them can still stop it.
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { buttons, CREDENTIAL, ENGINE, me, no, ok, openConsole, press, settle, tags } from "./support/consoleRun.js";
import type { FakeElement } from "./support/fakeDom.js";
import type { PageAnswer } from "./support/pageScript.js";

interface Page {
  api(p: string, o?: object): Promise<unknown>; ahead(p: string): Promise<unknown>; to(h: string): Promise<void>; text(): string; keeps(): string[]; near(): string[]; quiet(): void;
  token(t: string | null): void; hash(): string; swap(p: Promise<unknown>): void;
}
const EXPOSE = `{api,ahead:fastAhead,to:(h)=>{location.hash=h;return route()},text:()=>view().textContent,keeps:()=>[...FAST.mem.keys()],near:()=>[...FAST.near.keys()],
  quiet:()=>{const q=document.querySelector;document.querySelector=(s)=>s==='dialog[open]'?null:q(s)},token:(t)=>{S=t?{...S,token:t}:null},hash:()=>location.hash,swap:(p)=>{api.swap=p}}`;
const BASE: Record<string, unknown> = { "/v1/invoices": { items: [], next_cursor: null }, "/v1/engine": ENGINE, "/v1/engine/invoices": { items: [] }, "/v1/books/bookings": { bookings: {} }, "/v1/home": { paid: [] } };
function open(over: (method: string, path: string, n: number, headers?: Record<string, string>) => PageAnswer | Promise<PageAnswer> | undefined = () => undefined) {
  const asked: string[] = [];
  const page = openConsole<Page>(EXPOSE, (m, p, _b, h) => {
    asked.push(`${m} ${p}`);
    return over(m, p, asked.filter((x) => x === `${m} ${p}`).length, h) ?? (p === "/v1/me" ? me() : p in BASE ? ok(BASE[p]) : no(404, "not here"));
  });
  return { ...page, asked, count: (x: string) => asked.filter((a) => a === x).length };
}
const list = (id: string, vendor: string) => ({ items: [{ id, vendor, invoice_no: id, status: "ready", currency: "EUR", total: "10.00", findings: [], received_at: "2026-12-01T10:00:00Z" }], next_cursor: null });

describe("the memory of a session", () => {
  it("draws a page seen before at once, reads it again behind it, and draws it anew when an answer is another one", async () => {
    // The small document finds an element for every question; here no window is open.
    let now = "First B.V.", hold: (() => void)[] | null = null;
    const p = open((m, path) => path !== "/v1/invoices" ? undefined : hold ? new Promise<PageAnswer>((r) => { hold!.push(() => r(ok(list("AP-1", now)))); }) : ok(list("AP-1", now)));
    p.quiet();
    await p.to("#/invoices"); await settle();
    expect(p.text()).toContain("First B.V.");
    await p.to("#/more"); await settle();
    hold = []; now = "Second B.V.";
    void p.to("#/invoices"); await settle();
    // Its answers are still under way: what is seen is what was there last.
    expect(p.text()).toContain("First B.V.");
    for (const go of hold) go();
    hold = null; await settle();
    expect(p.text()).toContain("Second B.V.");
    expect(p.text()).not.toContain("First B.V.");
  });

  it("is empty after anything that is sent, whether it was taken or refused, and an answer from before it is not kept", async () => {
    for (const answer of [ok({}), no(409, "no")]) {
      let late: (() => void) | null = null;
      const p = open((m, path) => m === "POST" ? answer : path === "/v1/home" ? new Promise<PageAnswer>((r) => { late = () => r(ok({ paid: [] })); }) : undefined);
      await p.api("/v1/engine/invoices"); await p.ahead("/v1/engine");
      expect(p.keeps()).toEqual(["/v1/engine/invoices", "/v1/engine"]);
      const slow = p.api("/v1/home");
      const sent = p.api("/v1/engine/sync", { method: "POST" }).catch(() => undefined);
      expect([p.keeps(), p.near()], "as it goes").toEqual([[], []]);
      await sent;
      expect([p.keeps(), p.near()]).toEqual([[], []]);
      late!(); await slow;
      expect(p.keeps()).toEqual([]);
    }
  });

  it("belongs to one session: another token or none finds nothing", async () => {
    const p = open();
    for (const next of ["another", null]) {
      await p.api("/v1/engine/invoices"); expect(p.keeps()).toHaveLength(1);
      p.token(next);
      await p.api("/v1/me").catch(() => undefined);
      expect(p.keeps(), String(next)).toEqual([]);
      if (!next) return;
    }
  });

  it("keeps no invoice, proposal, terms or event, and an invoice's own page always reads the server", async () => {
    const p = open((_m, path) => path === "/v1/invoices/AP-1" ? ok({ ...list("AP-1", "Own B.V.").items[0], status: "needs_review" }) : /proposals|events|wraps/.test(path) ? ok({ items: [] }) : undefined);
    for (const x of ["/v1/invoices/AP-1", "/v1/engine/proposals/P-1", "/v1/engine/proposals/P-1/terms", "/v1/engine/events?after=0&limit=200", "/v1/me", "/v1/engine/passkey/pq/wraps"]) await p.api(x);
    expect(p.keeps().filter((x) => x !== "/v1/engine")).toEqual([]);
    await p.to("#/invoices/AP-1"); await settle();
    const once = p.count("GET /v1/invoices/AP-1"), engine = p.count("GET /v1/engine/invoices");
    await p.to("#/more"); await p.to("#/invoices/AP-1"); await settle();
    expect(p.count("GET /v1/invoices/AP-1")).toBeGreaterThan(once);
    expect(p.count("GET /v1/engine/invoices")).toBeGreaterThan(engine);
  });

  it("reads ahead once for the page that opens, and asks again as the page's own when that did not arrive", async () => {
    const p = open((_m, path, n) => path === "/v1/home" && n === 1 ? no(503, "down") : undefined);
    void p.ahead("/v1/engine/invoices"); await p.api("/v1/engine/invoices");
    expect(p.count("GET /v1/engine/invoices")).toBe(1);
    p.ahead("/v1/home").catch(() => undefined);
    await expect(p.api("/v1/home")).resolves.toBeDefined();
    expect(p.count("GET /v1/home")).toBe(2);
  });
});

describe("a passkey made while something was under way", () => {
  it("the 401 to the session before it logs nobody out: a read is asked again as the person, a write is not", async () => {
    let made!: () => void;
    const p = open((m, path, _n, h) => path === "/v1/usage" || m === "POST" ? (h!.authorization === "Bearer test" ? no(401, "revoked") : ok({ who: h!.authorization })) : undefined);
    p.swap(new Promise<void>((r) => { made = r; }));
    const read = p.api("/v1/usage"), write = p.api("/v1/engine/sync", { method: "POST" }).then(() => "sent", (e: Error) => e.name);
    await settle();
    p.token("person"); made();
    expect(await read).toEqual({ who: "Bearer person" });
    expect(await write).toBe("TypeError");
    expect(p.count("POST /v1/engine/sync")).toBe(1);
    expect(p.hash()).not.toBe("#/sign-in");
  });
  it("a session that really ended still goes to the sign-in", async () => {
    const p = open((_m, path) => path === "/v1/usage" ? no(401, "ended") : undefined);
    await expect(p.api("/v1/usage")).rejects.toThrow();
    expect(p.hash()).toBe("#/sign-in");
  });
});

describe("the three reads before Face ID", () => {
  const SHA = "a".repeat(64), P = { id: "P-1", kind: "supplier_payment", status: "PENDING_APPROVAL", terms_sha256: SHA, challenge: "AAAA", warnings: [], facts: [["Amount", "EUR 10.00"], ["Payee", "Own B.V."]], expires_at: "2027-01-01T00:00:00Z" };
  const reads = ["/v1/engine/proposals/P-1", "/v1/engine/proposals/P-1/terms", "/v1/engine/passkey/pq/wraps"];
  async function card(answers: Record<string, PageAnswer> = {}) {
    const held = new Map<string, () => void>(), asked: string[] = []; let prompts = 0, hold = false;
    const c = openConsole<{ card(p: object, eng: object): FakeElement }>("{card:(p,eng)=>{ME={kind:'session',scopes:['read','approve'],user:{},tenant:{}};return payCard({inv:{id:'AP-1',status:'waiting_cfo',currency:'EUR',proposal:p},eng,approve:true,write:false,moved:async()=>{}})}}", (m, path) => {
      asked.push(`${m} ${path}`);
      const a = answers[path] ?? (path === reads[0] ? ok({ proposal: P }) : path === reads[1] ? ok({ canonical: "{}", payee_on_file: null }) : path === reads[2] ? ok({ company_id: null, legs: [] }) : path === "/v1/me" ? me("cfo", ["read", "approve"]) : path === "/v1/engine" ? ok(ENGINE) : no(409, "not here"));
      return hold && reads.includes(path) ? new Promise<PageAnswer>((r) => held.set(path, () => r(a))) : a;
    }, { credentials: { get: async () => { prompts++; return CREDENTIAL; } } });
    const box = c.card(P, ENGINE); await settle();
    hold = true; asked.length = 0;
    const b = tags(box, "button").find((x) => /\bsign\b/.test(x.className) && !(x as unknown as { disabled?: boolean }).disabled);
    if (!b) throw new Error(`no button: ${buttons(box).join()} ${box.textContent.slice(0, 300)}`);
    void press(b); await settle();
    return { box, held, asked, prompts: () => prompts, answer: async (path: string) => { held.get(path)!(); await settle(); } };
  }

  it("go together, after the press, and no prompt opens before the last of them is in", async () => {
    for (const last of reads) {
      const c = await card();
      expect([...c.held.keys()].sort()).toEqual([...reads].sort());
      for (const path of [...reads.filter((x) => x !== last), last]) { expect(c.prompts(), `${last} last`).toBe(0); await c.answer(path); }
      expect(c.prompts()).toBe(1);
    }
  });

  it.each([
    ["the terms were changed meanwhile", reads[0]!, ok({ proposal: { ...P, terms_sha256: "b".repeat(64) } })],
    ["it was cancelled meanwhile", reads[0]!, ok({ proposal: { ...P, status: "REJECTED" } })],
    ["the proposal could not be read", reads[0]!, no(503, "down")],
  ])("%s: no prompt, whatever the others say", async (_why, path, answer) => {
    const c = await card({ [path]: answer });
    for (const x of [...reads].reverse()) await c.answer(x);
    expect(c.prompts()).toBe(0);
    expect(c.asked.some((a) => a.endsWith("/approve"))).toBe(false);
  });

  it("no rule of the portal watches the whole page: one with body:has() makes the browser style every element at each small change", () => {
    const css = consolePage("n", { origin: "https://x.test", rpId: "x.test", mailDomain: "", engine: true });
    expect(css.match(/(?:body|html|main)(?:\.[\w-]+)*:has\(\s*(?!>)[^{]*\{/g) ?? []).toEqual([]);
    // (One that looks at its own children alone, :has(> x), is asked again only when those change.) What such rules asked is on <body> as a mark, and each mark has its rule.
    for (const [, k] of [...css.matchAll(/\['[^']+','(w-[a-z]+)'\]/g)]) expect(css, k).toMatch(new RegExp(`\\.${k}[ ,]`));
  });
});
