// The portal as a bookkeeper with ten bills and twenty minutes meets it (24 Dec 2026): what a page says is what its
// record holds, one step has one name, and one signature for several bills is easy to find. Each case runs the page's
// own script (./support/pageScript.ts).
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { CONSOLE_LOOK } from "../cloud/src/consoleLook.js";
import { PAYMENT_WORDS } from "../cloud/src/consolePayment.js";
import { REGISTER_WORDS } from "../cloud/src/consoleRegister.js";
import { TODAY_WORDS } from "../cloud/src/consoleToday.js";
import { WAYS_WORDS } from "../cloud/src/consoleWays.js";
import { WELCOME_WORDS } from "../cloud/src/consoleWelcome.js";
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

/** A filed batch of n bills, as POST /v1/engine/batch answers it. */
const filed = (n: number, not_planned: unknown[] = []) => {
  const lines = Array.from({ length: n }, (_, i) => ({ id: `P-${i}`, payee: `Payee ${i}`, amount: "EUR 478.57", account: `NL.. …0${i}42`, invoice_no: `N-${i}`, warnings: [] }));
  return { proposal: { id: "P-9", kind: "payment_batch", status: "PENDING_APPROVAL", terms_sha256: "a".repeat(64), facts: [], warnings: [], batch_card: { count: n, totals: ["EUR 1,914.27"], lines } }, planned: lines.map((l, i) => ({ id: `B${i}`, proposal_id: l.id })), not_planned };
};
interface Batch { made(r: object, ids: string[]): Promise<FakeElement>; moved: number }
/** The batch's card, with a signature the engine answers `signed` to, and each invoice's status after it. */
const batchPage = (lang: Lang, status: (i: number) => string | null, signed: object = { status: "approved", message: "Approved." }, me: object = ME, now: object = filed(4).proposal, eng = "") =>
  portal<Batch>(`moved:0,made:(r,ids)=>{awxSign=async()=>(${JSON.stringify(signed)});decidedBox=async()=>null;${eng}return batchPanel(r,ids,new Map(),async()=>{})}`, lang, (_m, path) => path === "/v1/me" ? ok(me)
    : path === "/v1/engine/invoices" ? status(0) === null ? no(503, "down") : ok({ items: Array.from({ length: 5 }, (_, i) => bill(`B${i}`, { status: status(i) })) })
      : path === "/v1/engine/proposals/P-9" ? ok({ proposal: now }) : path.startsWith("/v1/engine/proposals/") ? ok({ proposal: { status: "FAILED" } }) : undefined);

describe.each(["en", "nl"] as const)("the card above one signature for several bills (%s)", (lang) => {
  const W = M[lang];
  it("one sentence, then every payee, account and amount, the count and the total in sight; only the hash is folded", async () => {
    const r = filed(4), box = await batchPage(lang, () => "ready").made(r, r.planned.map((x) => x.id)), all = box.descendants();
    const under = new Set(all.filter((e) => e.tagName.toLowerCase() === "details").flatMap((e) => e.descendants())), folded = (e: FakeElement) => under.has(e), leaves = all.filter((e) => !e.children.length);
    const seen = leaves.filter((e) => !folded(e)).map(textOf).join("\n");
    expect(seen).toContain(W["cs.sel.one"]!.replace("{n}", "4"));
    const c = r.proposal.batch_card;
    for (const x of [c.totals[0]!, lang === "en" ? "4 payments" : "4 betalingen", ...c.lines.flatMap((l) => [l.payee, l.account])]) expect(seen).toContain(x);
    expect(seen.split("EUR 478.57")).toHaveLength(5);
    expect(box.descendants().some((e) => e.tagName.toLowerCase() === "button" && !folded(e) && textOf(e) === W["cs.sel.sign"])).toBe(true);
    expect(seen).not.toContain(r.proposal.terms_sha256);
    expect(textOf(box)).toContain(r.proposal.terms_sha256);
  });
  it("a batch that cannot be shown whole has no such sentence and no button", async () => {
    const r = filed(4); (r.proposal.batch_card.lines[2] as { account: string }).account = "";
    const said = textOf(await batchPage(lang, () => "ready").made(r, r.planned.map((x) => x.id)));
    expect(said).not.toContain(W["cs.sel.one"]!.replace("{n}", "4")); expect(said).not.toContain(W["cs.sel.sign"]);
  });
});

describe.each(["en", "nl"] as const)("after one signature for several bills (%s)", (lang) => {
  const W = M[lang], ids = (n: number) => Array.from({ length: n }, (_, i) => `B${i}`);
  const after = async (status: (i: number) => string | null, r = filed(4), asked = ids(4), signed?: object) => { const box = await batchPage(lang, status, signed).made(r, asked); await press({ view: box }, W["cs.sel.sign"]!); return textOf(box); };

  it("says how many are paid and how much, only when the engine says every one is paid", async () => {
    const all = await after(() => "paid");
    expect(all).toMatch(lang === "en" ? /Signed\. 4 bills paid, €\s?1,914\.27\./ : /Getekend\. 4 facturen betaald, €\s?1,914\.27\./);
    const some = await after((i) => (i < 3 ? "paid" : "waiting_cfo"));
    expect(some).toContain(W["cs.sel.paid_some"]!.replace("{n}", "3").replace("{of}", "4"));
    expect(some).toContain(W["cs.sel.st.FAILED"]);
    expect(some).not.toMatch(/4 (bills paid|facturen betaald)/);
  });
  it("counts the bills in the batch, not those asked for, and names the one that was left out", async () => {
    const said = await after(() => "paid", filed(4, [{ id: "B4", reason: "B4 is held" }]), ids(5));
    expect(said).toMatch(/4 (bills paid|facturen betaald)/); expect(said).toContain("B4 is held"); expect(said).not.toMatch(/5 (bills|facturen)/);
  });
  it("says nothing of paid when the engine did not answer, or when the signature was not enough", async () => {
    expect(await after(() => null)).toContain("Approved.");
    for (const x of [await after(() => null), await after(() => "waiting_cfo", filed(4), ids(4), { status: "cosigned", message: "One more person signs." })]) expect(x).not.toMatch(/ (paid|betaald)[,.]/);
    expect(await after(() => "waiting_cfo", filed(4), ids(4), { status: "cosigned", message: "One more person signs." })).toContain("One more person signs.");
  });
});

describe.each(["en", "nl"] as const)("several bills, when one press is not the end of it (%s)", (lang) => {
  const W = M[lang], ids = ["B0", "B1", "B2", "B3"], buttons = (b: FakeElement) => b.descendants().filter((e) => e.tagName.toLowerCase() === "button").map((e) => textOf(e).trim());
  it("in the cancel window: when it goes out, and the button that cancels it", async () => {
    const box = await batchPage(lang, () => "waiting_cfo", { status: "approved", message: "Approved.", cooldown_until: "2026-12-24T18:15:00Z" }).made(filed(4), ids);
    await press({ view: box }, W["cs.sel.sign"]!);
    expect(textOf(box)).toContain(W["cs.eng.waits_until"]!.split("{when}")[0]!); expect(buttons(box)).toContain(W["cs.eng.cancel_pay"]);
    expect(textOf(box)).not.toMatch(/ (paid|betaald), /);
  });
  it("decided elsewhere while the card stood open: no signature is asked for", async () => {
    const box = await batchPage(lang, () => "paid", undefined, ME, { ...filed(4).proposal, status: "EXECUTED" }, "awxSign=async()=>{throw new Error('asked')};").made(filed(4), ids);
    await press({ view: box }, W["cs.sel.sign"]!);
    expect(textOf(box)).toContain(W["cs.eng.changed_open"]); expect(textOf(box)).not.toContain("asked"); expect(buttons(box)).not.toContain(W["cs.sel.sign"]);
  });
  it("signed by this person already, or collected by the supplier: no button and no promise of one signature", async () => {
    for (const [more, says] of [[{ cosigned_by: ["k1"] }, PAYMENT_WORDS[lang].seal_cosigned], [{ supplier_collects: true }, PAYMENT_WORDS[lang].debit]] as const) {
      const r = filed(4), box = await batchPage(lang, () => "ready", undefined, ME, undefined, "engineStatus=async()=>({my_passkeys:[{credential_id:'k1'}]});").made({ ...r, proposal: { ...r.proposal, ...more } }, ids);
      expect(textOf(box)).toContain(says); expect(buttons(box)).not.toContain(W["cs.sel.sign"]); expect(textOf(box)).not.toContain(W["cs.sel.one"]!.replace("{n}", "4"));
    }
  });
  it("a bill of the batch the list does not show is counted all the same", () => {
    const p = portal<{ said(p: object, planned: object[], st: object): string }>("said:batchSaid", lang), r = filed(3);
    expect(p.said(r.proposal, r.planned.slice(0, 2), { B0: "PAID", B1: "PAID" })).toBe(W["cs.sel.paid_some"]!.replace("{n}", "2").replace("{of}", "3"));
  });
});

describe.each(["en", "nl"] as const)("the first signature (%s)", (lang) => {
  it("several bills and no key yet: the card offers to add Face ID, signs nothing, and then asks for the signature again", async () => {
    const asked: string[] = [], r = filed(3);
    const p = portal<{ made(r: object, ids: string[]): Promise<FakeElement> }>("made:(r,ids)=>{approvalPasskey=async()=>({});return batchPanel(r,ids,new Map(),async()=>{})}", lang, (m, path) => { if (m !== "GET") asked.push(path); return path === "/v1/engine/proposals/P-9" ? ok({ proposal: r.proposal }) : undefined; });
    const box = await p.made(r, r.planned.map((x) => x.id));
    await press({ view: box }, M[lang]["cs.sel.sign"]!);
    expect(textOf(box)).toContain(M[lang]["cs.eng.setup"]); expect(textOf(box)).not.toContain(M[lang]["cs.sel.sign"]);
    await press({ view: box }, M[lang]["cs.eng.setup"]!);
    expect(textOf(box)).toContain(M[lang]["cs.sel.sign"]); expect(textOf(box)).toContain("Payee 2");
    expect(asked).toEqual([]);
  });
});

describe.each(["en", "nl"] as const)("a bill that is held (%s)", (lang) => {
  const W = WAYS_WORDS[lang], T = TODAY_WORDS[lang];
  const card = (hold: object) => portal<{ card(v: object): FakeElement; row(i: object): string[] }>("card:(v)=>waysCard(v,{may:true,owner:true}),row:(i)=>[heldWhy(i),heldNext(i)]", lang).card({ id: "AP-1", status: "needs_review", hold });
  const outside = (n: FakeElement) => n.descendants().filter((e) => e.tagName.toLowerCase() === "details").reduce((all, d) => all.replace(textOf(d), ""), textOf(n));

  it("a changed account: one line, one step; the engine's full reasons one tap away", () => {
    const why = "Possible invoice fraud: the invoice asks for IBAN ...4931 (DE); on file: IBAN ...2051", box = card({ clear: false, next: "callback", because: "possible_fraud", filed: false, reasons: [{ code: "possible_fraud", detail: why, of: null }] });
    expect(outside(box)).toContain(W.callback); expect(outside(box)).not.toContain("4931"); expect(textOf(box)).toContain("4931");
    const p = portal<{ row(i: object): string[] }>("row:(i)=>[heldWhy(i),heldNext(i)]", lang);
    expect(p.row({ status: "blocked", findings: [{ code: "possible_fraud", signals: [{ code: "bank_details_changed" }] }] })).toEqual([T.w_bank, T.n_call]);
    expect(p.row({ status: "blocked", findings: [{ code: "possible_fraud", signals: [{ code: "lookalike_name" }] }] })).toEqual([T.w_fraud, T.n_call]);
    expect(p.row({ status: "needs_review", findings: [{ code: "bank_change_language" }] })).toEqual([T.w_bank_says, T.n_call]);
  });
  it("a reason a person may carry on over stays in sight, without the note in code words; before a signature it is whole", () => {
    const detail = "AP-0004 from the same supplier has the same total EUR 419.45 within 45 days; a person checks it is not the same invoice under another number (once cleared, this pair is not asked again)";
    const seen = outside(card({ clear: true, next: null, because: null, filed: false, reasons: [{ code: "possible_duplicate", detail, of: "AP-0004" }] }));
    expect(seen).toMatch(lang === "en" ? /AP-0004 from the same supplier/ : /[Ll]ijkt op/); expect(seen).not.toContain("not asked again"); expect(seen).toContain(W.clear);
    const whole = portal<{ whole(r: object): string }>("whole:(r)=>el('div','',wyReason(r)).textContent", lang).whole({ code: "possible_duplicate", detail, of: "AP-0004" });
    expect(whole).toContain(detail);
  });
});

describe.each(["en", "nl"] as const)("a new supplier (%s)", (lang) => {
  it("three steps, in the order they are done, above the fields", () => {
    const box = portal<{ form(): FakeElement }>("form:()=>awxSupplier({id:'AP-1'},()=>{})", lang).form();
    const steps = box.descendants().filter((e) => e.tagName.toLowerCase() === "li").map(textOf);
    expect(steps).toEqual(lang === "en" ? ["Call them on a number you already had.", "Fill in who you spoke to.", "The CFO signs."] : ["Bel ze op een nummer dat je al had.", "Vul in wie je sprak.", "De CFO tekent."]);
  });
});

describe.each(["en", "nl"] as const)("Home, the work first (%s)", (lang) => {
  it("to sign, then held, then ready, then the figures, in a sandbox company too", () => {
    const p = portal<{ top(m: object, xs: object[], o: object): FakeElement[] }>("top:(m,xs,o)=>todayTop(m,xs,null,o)", lang);
    const out = p.top({ ...ME, sandbox: { pilot: null } }, [bill("A", { status: "waiting_cfo" }), bill("B", { status: "needs_review" }), bill("C")], { now: Date.parse("2026-12-24T10:00:00Z"), box: { time: null, claude: { on: true, calls: 0, recent: [], read: {}, decide: {} } } });
    const at = (f: (e: FakeElement) => boolean) => out.findIndex(f), id = (x: string) => at((e) => e.id === x), fig = at((e) => e.classList.contains("td-fig"));
    expect(id("td-need")).toBeGreaterThan(-1);
    expect(id("td-held")).toBeGreaterThan(id("td-need")); expect(id("td-ready")).toBeGreaterThan(id("td-held")); expect(fig).toBeGreaterThan(id("td-ready"));
  });
  it("Claude is not said to be on where it read none of the bills there are", () => {
    const W = WELCOME_WORDS[lang], p = portal<{ work(c: object, had: boolean): FakeElement }>("work:(c,had)=>{const w=claudeWork();w.set(c,had);return w.el}", lang);
    const none = { on: true, calls: 0, recent: [], read: {}, decide: {} }, pill = (e: FakeElement) => e.descendants().find((x) => x.classList.contains("wl-on"))!, shown = (e: FakeElement) => (pill(e).style as { display?: string }).display !== "none";
    const miss = p.work(none, true); expect(textOf(miss)).toContain(W.c_miss); expect(shown(miss)).toBe(false);
    const fresh = p.work(none, false); expect(textOf(fresh)).toContain(W.c_none); expect(shown(fresh)).toBe(true); expect(textOf(pill(fresh))).toBe(W.c_on);
    expect(textOf(pill(p.work({ ...none, on: false }, true)))).toBe(W.c_off);
  });
});

describe.each(["en", "nl"] as const)("several bills, signed from Home (%s)", (lang) => {
  const T = TODAY_WORDS[lang], all = (n: number) => T.all_b.replace("{n}", String(n));
  type Home = { top(m: object, xs: object[], waiting: object[]): FakeElement[] };
  const EXPOSE = "top:(m,xs,w)=>{setBatches(w);const o=todayTop(m,xs,null,{now:Date.now()});view().replaceChildren(...o);return o}";
  const names = (p: { view: FakeElement }) => p.view.descendants().filter((e) => e.tagName.toLowerCase() === "button").map((e) => textOf(e).trim());

  it("ready bills: one press files one batch and shows its card, and no signature is asked for yet", async () => {
    const sent: string[] = [], r = filed(3);
    const p = portal<Home>(EXPOSE, lang, (m, path) => { if (m !== "GET") sent.push(`${m} ${path}`); return path === "/v1/engine/batch" ? { status: 201, json: r } : undefined; });
    p.top(ME, r.planned.map((x) => bill(x.id)), []);
    await press(p, all(3)); await settle();
    expect(sent).toEqual(["POST /v1/engine/batch", "POST /v1/engine/sync"]);
    for (const n of [0, 1, 2]) expect(textOf(p.view)).toContain(`Payee ${n}`);
    expect(names(p)).toContain(M[lang]["cs.sel.sign"]); expect(names(p)).not.toContain(all(3));
  });
  it("bills in a batch that waits: that same batch opens and nothing is filed", async () => {
    const sent: string[] = [], r = filed(3), wait = r.planned.map((x) => bill(x.id, { status: "waiting_cfo", proposal: { id: x.proposal_id, status: "PENDING_APPROVAL", in_batch: r.proposal.id } }));
    const p = portal<Home>(EXPOSE, lang, (m, path) => { if (m !== "GET") sent.push(path); return path === `/v1/engine/proposals/${r.proposal.id}` ? ok({ proposal: r.proposal }) : path === "/v1/engine/invoices" ? ok({ items: wait }) : undefined; });
    p.top(ME, wait, wait);
    await press(p, all(3)); await settle();
    expect(sent).toEqual([]); expect(textOf(p.view)).toContain("Payee 2"); expect(names(p)).toContain(M[lang]["cs.sel.sign"]);
  });
  it("not offered for bills sent one by one, for one bill, or to who may not sign or file", () => {
    const three = ["A", "B", "C"].map((x) => bill(x)), sent = three.map((x) => ({ ...x, status: "waiting_cfo" })), p = portal<Home>(EXPOSE, lang);
    for (const [m, xs] of [[ME, sent], [ME, three.slice(0, 1)], [{ ...ME, scopes: ["read", "admin"] }, three], [{ ...ME, scopes: ["read", "approve"] }, three]] as const) {
      p.top(m, [...xs], [...xs]); expect(names(p).filter((n) => /^(Sign|Teken) /.test(n))).toEqual([]);
    }
  });
  it("more than twenty: the button names the number that goes in one batch, never all", () => {
    const p = portal<Home>(EXPOSE, lang); p.top(ME, Array.from({ length: 23 }, (_, n) => bill(`B${n}`)), []);
    expect(names(p)).toContain(T.most_b.replace("{n}", "20")); expect(names(p)).not.toContain(all(23));
  });
});

describe.each(["en", "nl"] as const)("nothing signed yet (%s)", (lang) => {
  it("Approvals says so and leads to Home, by the name the menu gives it", async () => {
    const p = portal<object>("", lang); p.to("#/register"); await settle();
    const W = REGISTER_WORDS[lang], a = p.view.descendants().find((e) => e.tagName.toLowerCase() === "a" && textOf(e) === W.none_b)!;
    expect(textOf(p.view)).toContain(W.none_h); expect(a.href).toBe("#/overview");
    for (const w of [W.none, W.none_b]) expect(w).toContain(M[lang]["cs.nav.overview"]);
  });
});

describe.each(["en", "nl"] as const)("At work (%s)", (lang) => {
  it("folded under the invoices, open on the page of one invoice", () => {
    const p = portal<{ work(only?: string): FakeElement }>("work:(only)=>workPanel(only)", lang);
    const kinds = (n: FakeElement) => n.children.map((e) => e.tagName.toLowerCase());
    const all = p.work(); expect(kinds(all)).toEqual(["details"]); expect(textOf(all.children[0]!.children[0]!)).toBe(M[lang]["cs.eng.work"]);
    expect(kinds(p.work("AP-1"))[0]).toBe("h2");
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

describe("the invoices' list on a small laptop", () => {
  it("below 1200 the number stands under the name, without initials, and the filters wrap", () => {
    const at = CONSOLE_LOOK.split("@media").filter((x) => /\(min-width: (861|761)px\) and \(max-width: 1199px\)/.test(x)).join("\n");
    expect(at).toContain(".row .av2 { display: none; }"); expect(at).toMatch(/\.row > \.no \{ grid-area: 2 \/ 1;/);
    expect(at).toContain(".ilist-tools > input[type=search]");
    expect(CONSOLE_LOOK).not.toMatch(/min-width: 900px\) \{ \.ilist-tools \{ flex-wrap: nowrap/);
  });
});
