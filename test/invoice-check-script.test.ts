// The free invoice check's page script (src/redesign/invoiceCheckJs.ts), run against a small stand-in for the page: what a
// visitor is told when the quiet warm-up fails, when a second file is refused, and when almost nothing was read; and how
// the pages and the worker are served (24 Dec 2026, after two readers). No network, no browser.
import { CALL, verdictOf } from "../src/check/check.js";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { startJudge } from "../src/cli/judge.js";
import { CHECK_WORKER_PATH, CHECK_XML_PATH, PDFJS_PATH } from "../src/check/bundlePaths.js";
import { homeAddress, isHomeQuery, isIndexable } from "../src/lib/siteIndex.js";
import { INVOICE_CHECK_JS } from "../src/redesign/invoiceCheckJs.js";
import { CHECK_TEXT } from "../src/redesign/invoiceCheckText.js";
import { buildPages } from "../src/relay/assets.js";
import { pageResponse } from "../worker/src/core.js";

const pages = buildPages(), get = (path: string) => pageResponse(new Request(`https://relay.example.test${path}`), pages)!;
const T = CHECK_TEXT.en;

interface El { id: string; textContent: string; className: string; hidden: boolean; children: El[]; elements: Record<string, El>; on: Record<string, (e: unknown) => void>; scrolled: number; [k: string]: unknown }
function el(id = "", form = false): El {
  const e: El = { id, textContent: "", className: "", hidden: true, children: [], elements: {}, on: {}, scrolled: 0, files: [], childNodes: [], value: "" };
  // A form's fields come into being when they are asked for, as the page has them all.
  if (form) e.elements = new Proxy({} as Record<string, El>, { get: (o, k: string) => (k === "length" || typeof k !== "string" || /^\d+$/.test(k) ? undefined : (o[k] ??= Object.assign(el(), { name: k }))) });
  const put = (...x: El[]) => { e.children.push(...x); };
  return Object.assign(e, { classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, removeAttribute() {}, appendChild: put, append: put, remove() {}, replaceChildren: (...x: El[]) => { e.children = x; }, cloneNode: () => el(), focus() {}, click() {}, reset() {}, scrollIntoView: () => { e.scrolled++; }, addEventListener: (k: string, f: (x: unknown) => void) => { e.on[k] = f; } });
}
const said = (e: El): string => [e.textContent, ...e.children.map(said)].join(" ");
/** The page with its script running: `sent` is what the worker got, `reply` answers it. */
async function visit() {
  const data = /<script type="application\/json" id="run-data">([\s\S]*?)<\/script>/.exec(pages.check!.en.page)?.[1] ?? /id="run-data"[^>]*>([\s\S]*?)<\/script>/.exec(pages.check!.en.page)![1]!;
  const byId = new Map<string, El>(), $ = (id: string) => { if (!byId.has(id)) byId.set(id, el(id, ["ic-form", "ic-ask", "ic-was"].includes(id))); return byId.get(id)!; };
  $("run-data").textContent = data;
  const printed: string[] = [], body = Object.assign(el(), { setAttribute: (_k: string, v: string) => { printed.push(v); } });
  const sent: { id: number; [k: string]: unknown }[] = []; const workers: { onmessage?: (e: unknown) => void }[] = [], load: (() => void)[] = [], made: string[] = [];
  // The page's whole script, with the policy it makes: a worker's address the policy refuses never starts (as in Chrome).
  const js = [...pages.check!.en.page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!).find((x) => x.includes("ic-sheet"))!; let allow = (u: string): string | null => u;
  const trustedTypes = { createPolicy: (_n: string, r: { createScriptURL: (u: string) => string | null }) => { allow = r.createScriptURL; } };
  class Worker { onmessage?: (e: unknown) => void; constructor(url: string) { if (allow(url) === null) throw new TypeError("blocked"); made.push(url); workers.push(this); } postMessage(m: { id: number }) { sent.push(m); } terminate() {} }
  runInNewContext(js.slice(0, js.indexOf("\n") + 1) + INVOICE_CHECK_JS, { trustedTypes, document: { getElementById: $, createElement: () => el(), documentElement: el(), body, addEventListener() {} }, window: { trustedTypes, matchMedia: () => ({ matches: true }), addEventListener: (_k: string, f: () => void) => load.push(f), requestIdleCallback: (f: () => void) => f() }, navigator: {}, Worker, setTimeout: () => 0, clearTimeout() {}, Intl, Date, JSON, String, Array, Object, Number });
  load.forEach((f) => f());
  const reply = (m: object) => workers.at(-1)!.onmessage!({ data: m }), choose = async (input: string, size = 10) => { $(input).files = [{ size, arrayBuffer: () => Promise.resolve(new ArrayBuffer(1)) }]; $(input).on.change!({}); await new Promise((r) => setTimeout(r, 0)); };
  // A file, what was read of it, and the question skipped: the answer that comes is `o`.
  const judged = async (o: Parameters<typeof answer>[1] = {}, input = "ic-file") => { await choose(input); if (input === "ic-file") { reply(read(sent.at(-1)!.id)); $("ic-skip").on.click!({}); } else { reply(read(sent.at(-1)!.id)); $("ic-was-skip").on.click!({}); } reply(answer(sent.at(-1)!.id, o)); };
  return { $, printed, sent, made, reply, choose, judged };
}
const paper = (kind = "pdf") => ({ kind, lines: ["A"], layered: false, facts: { currency: "EUR" } });
const ACC = (no: string, line = 1) => ({ no, line, words: `words ${no}` });
const read = (id: number, accounts = [ACC("NL91ABNA0417164300")]) => ({ id, ok: true, paper: paper(), rows: [], question: { supplier: "Voorbeeld B.V.", total: "605.00", subtotal: "500.00", tax: "105.00", rate: "21", accounts, at: { supplier: 0, total: 3, subtotal: 1, tax: 2 } } });
const answer = (id: number, o: { findings?: object[]; little?: boolean; [k: string]: unknown } = {}) => ({ id, ok: true, paper: paper(), findings: [], verdict: verdictOf((o.findings ?? []) as Parameters<typeof verdictOf>[0], !!o.little), counted: ["iban", "dates"], summed: false, rated: false, rows: [], call: {}, little: false, ...o });

describe("what the page tells a visitor", () => {
  it("nothing, when the warm-up fails and no file was chosen (9)", async () => {
    const p = await visit();
    expect(p.sent).toHaveLength(1);
    p.reply({ id: p.sent[0]!.id, ok: false, why: "no_reader" });
    expect(p.$("ic-say").textContent).toBe(""); expect(p.$("ic-say").scrolled).toBe(0);
  });
  it("that a reader which did not load is our fault, not the file's (9)", async () => {
    const p = await visit(); await p.choose("ic-file"); p.reply({ id: p.sent.at(-1)!.id, ok: false, why: "no_reader" });
    expect(p.$("ic-say").textContent).toBe(T.refusals.no_reader); expect(T.refusals.no_reader).toContain("not your file's fault");
  });
  it("on paper what is on the screen: the result once there is one, the call-back form before and after", async () => {
    const p = await visit(); expect(p.printed.at(-1) ?? "call").toBe("call");
    await p.judged(); expect(p.printed.at(-1)).toBe("result");
    await p.choose("ic-file"); p.reply({ id: p.sent.at(-1)!.id, ok: false, why: "scan" }); expect(p.printed.at(-1)).toBe("call");
  });
  it("each finding by its title, what to do in the open, and a Why that opens the rest; a stop stands open", async () => {
    const p = await visit(); await p.judged({ findings: [{ code: "speed", ask: false, line: 0, title: "It presses you", why: "Because of this", now: "Do that" }] });
    const all = (e: El): El[] => [e, ...e.children.flatMap(all)], els = all(p.$("ic-out")), open = els.find((e) => e.className === "ic-open")!;
    expect(said(open)).toBe("Why : It presses you"); expect(said(els.find((e) => e.className === "ic-full")!)).toContain("Because of this"); expect(said(els.find((e) => e.className === "ic-full")!)).not.toContain("Do that"); expect(said(els.find((e) => e.className === "ic-do")!)).toContain("Do that");
    await p.judged({ findings: [{ code: "account_changed", ask: true, line: 0, title: "Another number", why: "First A, now B", now: "Do that" }] }); expect(all(p.$("ic-out")).some((e) => e.className === "ic-open")).toBe(false);
    expect(pages.check!.en.page).toMatch(/@media screen and \(max-width: 599px\)[\s\S]*\.ic-f:not\(\.open\) > \.ic-full \{ display: none; \}/);
  });
  it("only about the second file, when that one is refused (13)", async () => {
    const p = await visit(); await p.judged();
    expect(said(p.$("ic-head"))).toContain(T.nothing);
    await p.choose("ic-file"); p.reply({ id: p.sent.at(-1)!.id, ok: false, why: "scan" });
    expect(said(p.$("ic-head")).trim()).toBe(""); expect(p.$("ic-more").hidden).toBe(true); expect(p.$("ic-say").textContent).toBe(T.refusals.scan);
    p.$("ic-form").elements = [{ name: "iban", value: "NL91 ABNA 0417 1643 00" }] as never; p.$("ic-form").on.submit!({ preventDefault() {} });
    expect(p.sent.at(-1)).toHaveProperty("fields"); expect(p.sent.at(-1)!.earlier).toBeUndefined();
  });
  it("only about the file chosen last: the question before it is let go, however slow or large", async () => {
    const p = await visit(), slow: (() => void)[] = [], wait = () => new Promise((r) => setTimeout(r, 0));
    p.$("ic-file").files = [{ size: 10, arrayBuffer: () => new Promise((r) => slow.push(() => r(new ArrayBuffer(1)))) }]; p.$("ic-file").on.change!({});
    await p.choose("ic-file"); const last = p.sent.at(-1)!.id, n = p.sent.length;
    slow[0]!(); await wait(); expect(p.sent).toHaveLength(n); p.reply(read(last)); p.$("ic-skip").on.click!({}); p.reply(answer(p.sent.at(-1)!.id)); expect(said(p.$("ic-head"))).toContain(T.nothing);
    // A question still running, then a file that is too large: its answer comes too late.
    await p.choose("ic-file"); const running = p.sent.at(-1)!.id; await p.choose("ic-file", 1e9);
    expect(p.$("ic-say").textContent).toBe(T.refusals.too_large); p.reply(read(running)); expect(said(p.$("ic-head")).trim()).toBe(""); expect(p.$("ic-say").textContent).toBe(T.refusals.too_large);
  });
  it("at most three things; the rest stands folded under one line, and a number on the paper opens it", async () => {
    const p = await visit(); const f = (code: string, ask: boolean) => ({ code, ask, line: -1, title: code, why: "w", now: "" });
    await p.judged({ findings: [f("a", true), f("b", true), f("c", false), f("d", false), f("e", false)] });
    const all = (e: El): El[] => [e, ...e.children.flatMap(all)], out = p.$("ic-out"), at = out.children.findIndex((e) => e.id === "ic-unfold");
    expect(said(p.$("ic-head"))).toContain("Do not pay yet. Sort out these 2 things first."); expect(out.children[at]!.textContent).toBe("Show the rest");
    expect(out.children.slice(0, at).flatMap(all).filter((e) => e.className === "ic-f")).toHaveLength(3); expect(all(out.children[at + 1]!).filter((e) => e.className === "ic-f")).toHaveLength(2);
    expect(pages.check!.en.page).toMatch(/#ic-fold:not\(\.open\) \{ display: none; \}/); expect(pages.check!.en.page).toMatch(/@media print[\s\S]*#ic-fold \{ display: block !important; \}/);
  });
  it("the advice to call stands in the result itself when a changed account, haste or not calling is quoted", async () => {
    const p = await visit(), said1 = async (code: string) => { await p.judged({ phone: CALL.has(code as never), findings: [{ code, ask: false, line: -1, title: "t", why: "w", now: "" }] }); return said(p.$("ic-out")); };
    for (const c of ["bank_change", "speed", "bypass", "account_changed", "account_unseen"]) expect(await said1(c), c).toContain("Call your supplier on a number you already have.");
    expect(await said1("offer")).not.toContain("Call your supplier");
    await said1("date_future"); expect(said(p.$("ic-head"))).toContain("Check this yourself."); expect(said(p.$("ic-head"))).not.toContain("nothing odd");
  });
  it("what was counted under the all-clear, and a credit note as the heading", async () => {
    const p = await visit(); await p.judged();
    expect(said(p.$("ic-head"))).toContain("We saw nothing odd. That is no proof that it is real. We can miss a new account number. An earlier invoice shows it."); expect(said(p.$("ic-out"))).toContain("Checked: account number and dates.");
    await p.judged({ little: true, findings: [{ code: "credit_note", ask: false, line: 0, title: "This is a credit note", why: "There is nothing to pay.", now: "" }] });
    expect(said(p.$("ic-head"))).toContain("This is a credit note. There is nothing to pay."); expect(said(p.$("ic-out"))).not.toContain("credit note");
  });
  it("that the earlier invoice was not laid beside it, and keeps the first one's result", async () => {
    const p = await visit(); await p.judged();
    await p.choose("ic-older"); expect(p.sent.at(-1)).not.toHaveProperty("judge"); p.reply({ id: p.sent.at(-1)!.id, ok: false, why: "photo" });
    expect(p.$("ic-say").textContent).toBe(`${T.older} ${T.refusals.photo}`); expect(said(p.$("ic-head"))).toContain(T.nothing);
  });
  it("that almost nothing was read, never that nothing was found (7)", async () => {
    const p = await visit(); await p.judged({ little: true, findings: [{ code: "no_account", line: -1, ask: false, title: "t", why: "w", now: "n" }] });
    expect(said(p.$("ic-head"))).toContain("We could not read this as an invoice, so we checked almost nothing."); expect(said(p.$("ic-head"))).not.toContain("nothing odd");
    expect(CHECK_TEXT.nl.little).toBe("We konden dit niet als factuur lezen, dus we keken bijna niets na.");
    for (const l of ["nl", "en"] as const) expect(CHECK_TEXT[l].blind.items.join(" ")).toMatch(/Tekst in een plaatje|Text inside a picture/);
  });
  it("asks first: nothing is judged before Yes or Skip, and Yes sends the values as they stand in the fields", async () => {
    const p = await visit(); await p.choose("ic-file"); const n = p.sent.length; p.reply(read(p.sent.at(-1)!.id));
    expect(p.sent).toHaveLength(n); expect(p.$("ic-ask").hidden).toBe(false); expect(said(p.$("ic-head")).trim()).toBe(""); expect(p.$("ic-sums").hidden).toBe(true);
    const put = p.$("ic-ask").elements; expect([put.supplier!.value, put.iban!.value, put.total!.value]).toEqual(["Voorbeeld B.V.", "NL91 ABNA 0417 1643 00", "€605.00"]);
    put.total!.value = "705"; p.$("ic-ask").on.submit!({ preventDefault() {} }); expect(p.sent.at(-1)).toMatchObject({ said: { supplier: "Voorbeeld B.V.", iban: "NL91 ABNA 0417 1643 00", total: "705" } }); expect((p.sent.at(-1)!.said as object)).not.toHaveProperty("sum");
    p.$("ic-sum").on.click!({}); p.$("ic-ask").on.submit!({ preventDefault() {} }); expect(p.sent.at(-1)).toMatchObject({ said: { sum: { subtotal: "€500.00", tax: "€105.00", rate: "21" } } });
    p.$("ic-skip").on.click!({}); expect(p.sent.at(-1)!.said).toBeUndefined();
  });
  it("two accounts: each with its words, and none chosen is not a yes", async () => {
    const p = await visit(); await p.choose("ic-file"); p.reply(read(p.sent.at(-1)!.id, [ACC("NL91ABNA0417164300"), ACC("NL20INGB0001234567")])); const n = p.sent.length;
    expect(p.$("ic-many").hidden).toBe(false); expect(p.$("ic-one").hidden).toBe(true); expect(said(p.$("ic-list"))).toContain("NL20 INGB 0001 2345 67 words NL20INGB0001234567"); expect(said(p.$("ic-list"))).toContain("Another number");
    p.$("ic-ask").on.submit!({ preventDefault() {} }); expect(p.sent).toHaveLength(n); expect(p.$("ic-choose").textContent).toBe(T.ask.choose);
  });
  it("a sum that was not checked is said once, never passed over; and one checked without a rate too", async () => {
    const p = await visit(); await p.judged(); expect(said(p.$("ic-out"))).toContain("We did not add up the amounts. "); expect(said(p.$("ic-out"))).toContain("Add up the amounts too");
    await p.judged({ findings: [{ code: "sum_read", title: "t", why: "w", now: "n", line: -1, ask: false }] }); expect(said(p.$("ic-out"))).not.toContain("We did not add up"); expect(said(p.$("ic-out"))).toContain("Add up the amounts too");
    await p.judged({ findings: [{ code: "sum", title: "t", why: "w", now: "n", line: -1, ask: false }] }); expect(said(p.$("ic-out"))).toContain("We did not add up the amounts. ");
    await p.judged({ summed: true, rated: false, said: {}, counted: ["iban", "sum", "vat", "dates"] }); expect(said(p.$("ic-out"))).not.toContain("did not add up"); expect(said(p.$("ic-out"))).toContain(T.unrated);
    expect(said(p.$("ic-out"))).toContain(`Checked: ${T.counts.iban}, ${T.counts.sum}, ${T.counts.vat} and ${T.counts.dates}.`);
    await p.judged({ summed: true, rated: true, said: {} }); expect(said(p.$("ic-out")) + said(p.$("ic-head"))).not.toContain("did not check");
  });
  it("the account of the earlier invoice is asked too, and only that; what was named goes with the comparison", async () => {
    const p = await visit(), f = p.$("ic-was").elements, go = () => p.$("ic-was").on.submit!({ preventDefault() {} }); await p.judged();
    await p.choose("ic-older"); p.reply(read(p.sent.at(-1)!.id)); expect(p.$("ic-was").hidden).toBe(false); expect(p.$("ic-ask").hidden).toBe(true); expect(p.$("ic-was-h").textContent).toBe("Your earlier invoice has this account. Is that right?"); expect(f.was!.value).toBe("NL91 ABNA 0417 1643 00");
    f.was!.value = "NL20 INGB 0001 2345 67"; go(); expect(p.sent.at(-1)).toMatchObject({ judge: paper(), earlier: { currency: "EUR" }, paid: "NL20 INGB 0001 2345 67" }); p.reply(answer(p.sent.at(-1)!.id)); expect(p.$("ic-was").hidden).toBe(true);
    // None read, or two: nothing chosen is not a yes, and Skip compares what we read.
    for (const on of [[], [ACC("NL91ABNA0417164300"), ACC("NL20INGB0001234567")]]) { await p.choose("ic-older"); p.reply(read(p.sent.at(-1)!.id, on)); const n = p.sent.length; expect(p.$("ic-was-h").textContent).toBe(T.ask.wasWhich); f.was!.value = ""; go(); expect(p.sent).toHaveLength(n); expect(p.$("ic-was-choose").textContent).toBe(T.ask.wasChoose); p.$("ic-was-skip").on.click!({}); expect(p.sent.at(-1)).not.toHaveProperty("paid"); p.reply(answer(p.sent.at(-1)!.id)); }
  });
  it("the print names the account that was chosen, and the list comes before what was counted", async () => {
    const p = await visit(), f = { code: "bypass", title: "“Do not call us.”", why: "w", now: "", line: -1, ask: false }; await p.judged({ said: { iban: "NL91ABNA0417164300" }, phone: true, findings: [f] });
    const out = said(p.$("ic-out")); expect(out).toContain("You are going to pay to NL91 ABNA 0417 1643 00."); expect(out.indexOf(T.phone)).toBeLessThan(out.indexOf(f.title)); expect(out.indexOf(f.title)).toBeLessThan(out.indexOf(T.unsummed)); expect(out).not.toContain(T.also);
    await p.judged(); expect(said(p.$("ic-out"))).not.toContain("You are going to pay"); expect(pages.check!.en.page).toMatch(/\.ic-onpaper \{ display: none; \}\s*@media print \{ \.ic-onpaper \{ display: block; \}/);
  });
  it("nothing odd without an earlier invoice: comparing is the one big button; after comparing it is not asked again", async () => {
    const p = await visit(), all = (e: El): El[] => [e, ...e.children.flatMap(all)], big = () => all(p.$("ic-head")).filter((e) => String(e.className).includes("primary"));
    await p.judged(); expect(big().map((e) => e.textContent)).toEqual(["Compare it with an earlier invoice"]); let asked = 0; p.$("ic-older").click = () => { asked++; }; big()[0]!.on.click!({}); expect(asked).toBe(1); expect(p.$("ic-cmp").hidden).toBe(true);
    expect(pages.check!.en.page).toMatch(/<button class="ic-link" type="button" id="ic-print">Print</); expect(pages.check!.nl.page).toMatch(/id="ic-print">Afdrukken</);
    await p.judged({ earlier: { supplier: "x" } }, "ic-older"); expect(big()).toEqual([]); expect(said(p.$("ic-head"))).toContain(T.seen); expect(said(p.$("ic-head"))).not.toContain("earlier invoice"); expect(p.$("ic-cmp").hidden).toBe(true);
    await p.judged({ findings: [{ code: "date_future", ask: false, line: -1, title: "t", why: "w", now: "n" }] }); expect(big()).toEqual([]); expect(p.$("ic-cmp").hidden).toBe(false);
  });
  it("two accounts: the one paid before is named with a button, and goes with every question about this paper only", async () => {
    const p = await visit(), all = (e: El): El[] => [e, ...e.children.flatMap(all)];
    await p.judged({ findings: [{ code: "several_accounts", ask: false, line: -1, title: "t", why: "w", now: "Which one did you pay before?", choices: ["NL91ABNA0417164300", "NL20INGB0001234567"] }] });
    const b = all(p.$("ic-out")).filter((e) => /^NL/.test(e.textContent)); expect(b.map((e) => e.textContent)).toEqual(["NL91 ABNA 0417 1643 00", "NL20 INGB 0001 2345 67"]);
    b[1]!.on.click!({}); expect(p.sent.at(-1)).toMatchObject({ judge: paper(), before: "NL20INGB0001234567" }); p.reply(answer(p.sent.at(-1)!.id));
    await p.choose("ic-file"); p.reply(read(p.sent.at(-1)!.id)); p.$("ic-skip").on.click!({}); expect(p.sent.at(-1)!.before).toBe("");
  });
  it("an account we could not read is asked for", async () => {
    const p = await visit(); await p.choose("ic-file"); const r = read(p.sent.at(-1)!.id, []); p.reply({ ...r, question: { ...r.question, unread: true } }); expect(p.$("ic-q-iban").textContent).toBe(T.ask.unread);
    await p.choose("ic-file"); p.reply(read(p.sent.at(-1)!.id)); expect(p.$("ic-q-iban").textContent).toBe(T.ask.iban);
  });
  it("the earlier invoice stays beside it when the answers are changed", async () => { const p = await visit(); await p.judged(); await p.judged({ earlier: { supplier: "x" } }, "ic-older"); p.$("ic-back").on.click!({}); p.$("ic-skip").on.click!({}); expect(p.sent.at(-1)!.earlier).toEqual({ supplier: "x" }); });
});

describe("how it is served", () => {
  it("the page asks for exactly its own worker, which then keeps for a year; without the version it is asked for each time (17)", async () => {
    const p = await visit(), address = p.made[0]!;
    expect(address).toMatch(/^\/assets\/invoice-check\.mjs\?v=[0-9a-f]{12}$/);
    expect(get(address).headers.get("cache-control")).toContain("immutable");
    const xml = /\/assets\/invoice-xml\.mjs\?v=[0-9a-f]{12}/.exec((await get(CHECK_WORKER_PATH).text()).replace(/\$\{"([0-9a-f]{12})"\}/, "$1"))![0];
    expect(get(xml).headers.get("cache-control")).toContain("immutable"); expect(await get(xml).text()).toContain("receiveStructured"); expect(get(CHECK_WORKER_PATH).headers.get("cache-control")).toBe("no-cache"); expect(get(`${CHECK_WORKER_PATH}?v=000000000000`).headers.get("cache-control")).toBe("no-cache");
  });
  it("any key but the dashboard's own is a visitor's, and gets Home (15)", async () => {
    for (const q of ["?mc_cid=1", "?hsa_acc=2&x", "?lang=nl", "?utm_id=3", "?_gl=1", "?foo"]) { expect(isHomeQuery(q), q).toBe(true); expect(isIndexable("/", q), q).toBe(true); expect(await get(`/${q}`).text(), q).toBe(await get("/").text()); }
    for (const q of ["recorded", "autonomy", "signin", "dashboard", "books", "agents", "disputes", "present"]) { expect(isHomeQuery(`?utm_id=1&${q}`), q).toBe(false); expect(get(`/?${q}`).headers.get("x-robots-tag"), q).toContain("noindex"); }
    expect(homeAddress("?dashboard&ref=x")).toBe("/?ref=x");
  });
  it("the offline copy has the check too (16)", async () => {
    const judge = await startJudge(0), base = judge.url;
    try {
      for (const path of ["/check", "/nl/factuur-check"]) { const r = await fetch(new URL(path, base)); expect(r.status, path).toBe(200); expect(await r.text()).toContain('id="ic-sheet"'); expect(r.headers.get("content-security-policy")).toContain("connect-src 'none'"); }
      for (const path of [CHECK_WORKER_PATH, CHECK_XML_PATH, PDFJS_PATH]) { const r = await fetch(new URL(path, base)); expect(r.status, path).toBe(200); expect(r.headers.get("content-type")).toContain("javascript"); await r.arrayBuffer(); }
    } finally { judge.server.closeAllConnections(); await new Promise((r) => judge.server.close(r)); }
  });
});
