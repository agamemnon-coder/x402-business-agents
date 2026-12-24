// The portal as a bookkeeper with ten bills and twenty minutes meets it (24 Dec 2026): what a page says is what its
// record holds, one step has one name, and one signature for several bills is easy to find. Each case runs the page's
// own script (./support/pageScript.ts).
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { PAYMENT_WORDS } from "../cloud/src/consolePayment.js";
import { TODAY_WORDS } from "../cloud/src/consoleToday.js";
import { MESSAGES } from "../src/ui/i18n.js";
import type { FakeElement } from "./support/fakeDom.js";
import { runPage, type PageAnswer, type PageRun } from "./support/pageScript.js";

type Lang = "en" | "nl";
const ORIGIN = "https://app.example", RPID = "app.example";
const settle = async () => { for (let n = 0; n < 60; n++) await new Promise((r) => setTimeout(r, 0)); };
const textOf = (n: FakeElement): string => n.textContent;
const M = MESSAGES as Record<Lang, Record<string, string>>;
const ok = (json: unknown): PageAnswer => ({ status: 200, json }), no = (status: number, error: string): PageAnswer => ({ status, json: { error } });
const ME = { kind: "session", role: "owner", scopes: ["read", "admin", "approve"], approves: "engine", tenant: { slug: "acme", name: "Acme", language: "en" }, user: { id: "u1", display_name: "Owner", language: null } };
/** A bill as the list gives it, and as the engine does. */
const bill = (id: string, more: object = {}) => ({ id, vendor: `Supplier ${id}`, invoice_no: `N-${id}`, currency: "EUR", total: "100.00", status: "ready", status_words: "Ready to pay", findings: [], due_date: null, iban_last4: "0001", ...more });
type Answer = (method: string, path: string) => PageAnswer | Promise<PageAnswer> | undefined;

/** The console, signed in, in a company with the engine; `answer` first, then what an empty company answers. */
function portal<F>(expose: string, lang: Lang, answer: Answer = () => undefined, more: Partial<PageRun> = {}): F & { view: FakeElement; to(h: string): void } {
  const html = consolePage("n", { origin: ORIGIN, rpId: RPID, mailDomain: "", engine: true, trial: false, idps: [], guest: false, tells: { email: false, push: false } } as unknown as Parameters<typeof consolePage>[1]);
  return runPage(html, `({view:view(),to:(h)=>{location.hash=h;route()},${expose}})`, {
    origin: ORIGIN, meta: "purser-cloud", ...more,
    stored: { "purser.cloud.language": lang, "purser.cloud.session": JSON.stringify({ token: "test", exp: Date.now() + 3_600_000, slug: "acme" }) },
    answer: (m: string, path: string) => answer(m, path) ?? (path === "/v1/me" ? ok(ME) : path === "/v1/engine" ? ok({ passkey: null }) : path === "/v1/engine/airwallex" ? ok({ airwallex: { on: false }, invoices: [], deposits: [], notes: [] })
      : path === "/v1/books/bookings" ? ok({ bookings: {} }) : ok({ items: [], next: 0, next_cursor: null })),
  } as PageRun);
}

describe.each(["en", "nl"] as const)("where a payment ran (%s)", (lang) => {
  const tx = (id: string, rail: string, rail_label: string, counterparty = "Supplier") => ({ id, at: "2026-12-01T10:00:00Z", direction: "out", flow: "out", rail, rail_label, description: "Invoice 1", counterparty, amount: "10.00", currency: "EUR", moved: true, status: "PAID", status_words: "paid", reconciliation: "matched", reconciliation_words: "Booked and matched", proof: "x", invoice: null });
  const page = async (items: unknown[]) => {
    const p = portal<object>("", lang, (_m, path) => path === "/v1/transactions/summary" ? ok({ totals: [], check: { unreconciled: 0, without_approval: [] } }) : path === "/v1/transactions" ? ok({ items, next_cursor: null }) : undefined);
    p.to("#/transactions"); await settle();
    return p.view.descendants().filter((e) => e.classList.contains("trow") && !e.classList.contains("th")).map(textOf);
  };

  it("names Purser's test bank, Airwallex, or no bank, as each payment's own record does", async () => {
    const rows = await page([tx("a", "airwallex_transfer", "Purser's test bank"), tx("b", "airwallex_fx", "Purser's test bank", "Purser's test bank"), tx("c", "airwallex_transfer", "Airwallex transfer"), tx("d", "airwallex_transfer", "Bank transfer")]);
    expect(rows).toHaveLength(4);
    for (const i of [0, 1]) { expect(rows[i]).toContain(M[lang]["rail.test_bank"]); expect(rows[i]).not.toContain("Airwallex"); }
    expect(rows[2]).toContain(M[lang]["rail.airwallex_transfer"]);
    expect(rows[3]).toContain(M[lang]["rail.bank_transfer"]);
    expect(rows[3]).not.toMatch(/Airwallex|test ?bank/i);
  });

  it("a sum over payments names no bank in a company whose engine can pay at two", () => {
    const p = portal<{ sum(on: boolean, r: string): string }>("sum:(on,r)=>{ENG_ON=on;return railWords(r)}", lang);
    expect(p.sum(true, "airwallex_transfer")).toBe(M[lang]["rail.bank_transfer"]);
    expect(p.sum(false, "airwallex_transfer")).toBe(M[lang]["cs.rail.airwallex_transfer"]);
  });
});

describe.each(["en", "nl"] as const)("when two people sign, as Settings says it (%s)", (lang) => {
  const area = (value: string) => ({ groups: [{ id: "four_eyes", settings: [{ key: "approval.four_eyes_eur", value }] }] });
  const said = (a: unknown) => portal<{ said(x: unknown): string | null }>("said:fourEyesSaid", lang).said(a);
  it("the CFO's own amount, a changed one, none, and nothing when the policy did not answer", () => {
    expect(said(area("10000.00"))).toMatch(lang === "en" ? /above €10,000\.00/ : /[Bb]oven €\s?10\.000,00/);
    expect(said(area("2500.00"))).toMatch(lang === "en" ? /above €2,500\.00/ : /[Bb]oven €\s?2\.500,00/);
    expect(said(area("2500.00"))).not.toMatch(/10[.,]000/);
    expect(said(area(""))).toBe(M[lang]["cs.sec.four_eyes_off"]);
    expect(said(null)).toBeNull();
  });
  it("Settings asks the policy for it and prints no fixed amount", () => {
    const html = consolePage("n", { origin: ORIGIN, rpId: RPID, mailDomain: "", engine: true, trial: false, idps: [], guest: false } as unknown as Parameters<typeof consolePage>[1]);
    expect(html).toContain("fourEyesSaid(area)");
    for (const k of ["cs.sec.four_eyes_on", "cs.sec.four_eyes_off"]) expect(M[lang][k]).not.toMatch(/\d/);
  });
});

/** The buttons, boxes and texts of a drawn page. */
const press = async (p: { view: FakeElement }, name: string | RegExp) => {
  const b = p.view.descendants().find((e) => e.tagName.toLowerCase() === "button" && (typeof name === "string" ? textOf(e).trim() === name : name.test(textOf(e))));
  expect(b, String(name)).toBeDefined();
  await (b as unknown as { onclick(): unknown }).onclick(); await settle();
};
const ticks = (p: { view: FakeElement }) => p.view.descendants().filter((e) => (e as unknown as { type?: string }).type === "checkbox") as unknown as { checked: boolean; onchange(): void }[];

describe.each(["en", "nl"] as const)("several bills at once, from the list (%s)", (lang) => {
  const list = (n: number, me: object = ME): Answer => (_m, path) => path === "/v1/me" ? ok(me) : path === "/v1/invoices" ? ok({ items: Array.from({ length: n }, (_, i) => bill(`B${i}`)), next_cursor: null }) : undefined;
  const open = async (a: Answer) => { const p = portal<object>("", lang, a); p.to("#/invoices"); await settle(); return p; };

  it("says it can be done above the list, and the button counts what is ticked", async () => {
    const p = await open(list(3));
    expect(textOf(p.view)).toContain(M[lang]["cs.sel.hint"]);
    for (const b of ticks(p).slice(1)) { b.checked = true; b.onchange(); }
    expect(textOf(p.view)).toContain(M[lang]["cs.sel.pay"]!.replace("{n}", "3"));
    expect(textOf(p.view)).not.toContain(M[lang]["cs.sel.hint"]);
    for (const b of ticks(p).slice(2)) { b.checked = false; b.onchange(); }
    expect(textOf(p.view)).toContain(M[lang]["cs.sel.pay1"]);
  });
  it("one bill needs no such line, and an owner who does not sign is not told they do", async () => {
    expect(textOf((await open(list(1))).view)).not.toContain(M[lang]["cs.sel.hint"]);
    const p = await open(list(2, { ...ME, scopes: ["read", "admin"], approves: false }));
    for (const b of ticks(p).slice(1)) { b.checked = true; b.onchange(); }
    expect(textOf(p.view)).toContain(M[lang]["cs.sel.send"]!.replace("{n}", "2"));
    expect(textOf(p.view)).not.toContain(M[lang]["cs.sel.pay"]!.replace("{n}", "2"));
  });
});

describe.each(["en", "nl"] as const)("one name for a bill that is ready (%s)", (lang) => {
  const T = TODAY_WORDS[lang], within = { currency: "EUR", amount: "500.00", within: true };
  const items = [bill("A"), bill("B"), bill("C", { status: "needs_review" })];
  const engine = (limit: unknown): Answer => (_m, path) => path === "/v1/invoices" ? ok({ items, next_cursor: null })
    : path === "/v1/engine/invoices" ? ok({ items: [{ ...items[0], payable: true, alone_limit: null }, { ...items[1], payable: true, alone_limit: limit }, items[2]] }) : undefined;
  const rows = async (answer: Answer) => { const p = portal<object>("", lang, answer); p.to("#/invoices"); await settle(); const out = p.view.descendants().filter((e) => e.classList.contains("s-ready")).map(textOf); expect(out).toHaveLength(2); return out; };

  it("the list says ready to sign, and in your limit only where the engine says the limit covers it", async () => {
    const [b, a] = await rows(engine(within));
    expect(a).toContain(T.f_ready); expect(a).toContain(T.n_sign);
    expect(b).toContain(T.f_in_limit); expect(b).toContain(T.n_pay); expect(b).not.toContain(T.f_ready);
    for (const r of await rows(engine({ ...within, within: false }))) expect(r).toContain(T.f_ready);
    for (const r of await rows((m, path) => path === "/v1/engine/invoices" ? no(503, "down") : engine(within)(m, path))) expect(r).toContain(T.f_ready);
  });

  it("a check that always asks a person is ready to sign, whatever the limit", async () => {
    const flagged = { ...items[1], payable: true, alone_limit: within, findings: [{ code: "unusual_amount", level: "warn" }] };
    const r = await rows((m, path) => path === "/v1/engine/invoices" ? ok({ items: [flagged] }) : engine(within)(m, path));
    for (const x of r) expect(x).toContain(T.f_ready);
  });

  it("Home counts and groups them apart, and no older name for the step is left in the portal", () => {
    const p = portal<{ count(xs: unknown[], e: unknown[]): { k: string; n: number } }>("count:(xs,e)=>{setLimit(e,null);return homeCount({scopes:['admin'],approves:true},xs,{})}", lang);
    const two = items.slice(0, 2), covered = { ...items[1], payable: true, alone_limit: within };
    expect(p.count(two, [covered])).toMatchObject({ k: "ready", n: 1 });
    expect(p.count([items[1]!], [covered])).toMatchObject({ k: "lim", n: 1 });
    expect(p.count(two, [])).toMatchObject({ k: "ready", n: 2 });
    const words = JSON.stringify([T, PAYMENT_WORDS[lang]]) + Object.entries(M[lang]).filter(([k]) => k.startsWith("cs.")).map((x) => x[1]).join("\n");
    expect(words).not.toMatch(/Ready to send|Ready to pay|ready to sign off|Read and sign|Klaar om te (sturen|betalen|laten)|Betaalklaar|Lees en teken/);
  });
});
