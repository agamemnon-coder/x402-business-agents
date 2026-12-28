// The full demo's own path at /try/full (24 Dec 2026, cloud/src/try/oneSlip.ts): one invoice read, signed, refused with one
// cent more, paid once. What it may say, and when: never signed before the approval route said approved, never refused
// before the pay route said refused, a changed cent that is accepted stops the page, nothing is sent twice after an
// answer that never came, two passkey prompts and no third, and no sentence on the receipt without its source.
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { ONE_SLIP_CSS, SLIP_KIT_JS, oneSlipScript } from "../cloud/src/try/oneSlip.js";
import { SLIP_COPY, START_SAID } from "../cloud/src/try/oneSlipCopy.js";
import { slipExample, tryPage } from "../cloud/src/tryPage.js";
import { TRY_ALONE_LIMIT } from "../src/config/policy.js";
import { textOf } from "./support/fakeDom.js";
import { invoice, openSlip, proposal, SENT, SHA, terms, type SlipRun } from "./support/slipPage.js";

interface Kit {
  money(c: string, a: string, nl?: boolean): string; centMore(a: string): string | null; moved(j: object): number | null;
  cent(s: number, j: object): string; paid(s: number, j: object): string; held(j: object): string[]; why(s: number, m: string, said: object): string;
  signatures(n: unknown): string | null; own(alg: number): boolean;
}
const kit = runInNewContext(`${SLIP_KIT_JS};slipKit`) as Kit;
const K = SLIP_COPY.en, CFG = { origin: "https://try.example.invalid", rpId: "try.example.invalid" };
const page = (lang: "en" | "nl") => tryPage("n", CFG, undefined, undefined, lang);
const refused = { outcome: "refused", changed: ["amount"], signed_sha256: SHA, sent_sha256: SENT, transfers_before: 0, transfers_after: 0 };
const ok = (json: unknown) => ({ status: 200, json });
/** The usual run, with the pay route's answers in order. */
const pays = (...answers: (object | null)[]): SlipRun["answer"] => (m, path, _b, n) => (m === "POST" && path.endsWith("/P-1/pay") ? (answers[n - 1] === null ? null : ok(answers[Math.min(n, answers.length) - 1])) : undefined);
const toCent = async (o: SlipRun = {}) => { const s = await openSlip(o); await s.press(K.startGo); await s.press(K.make); await s.press(/^Sign €1,850\.00 with /); return s; };

describe("the rules, without a page", () => {
  it("one cent more is exact, in integer cents", () => {
    for (const [a, b] of [["1850.00", "1850.01"], ["0.99", "1.00"], ["1849.99", "1850.00"], ["100000.09", "100000.10"]]) expect(kit.centMore(a!)).toBe(b);
    for (const a of ["1850", "1,850.00", "", "1850.001", "-1.00"]) expect(kit.centMore(a)).toBeNull();
    expect([kit.money("EUR", "1850.00"), kit.money("EUR", "1850.00", true), kit.money("CHF", "12.50")]).toEqual(["€1,850.00", "€\u00a01.850,00", "CHF\u00a012.50"]);
  });
  it("after one cent more: refused only on the engine's word with nothing moved, stop when it was accepted, and unknown for the rest", () => {
    expect(kit.cent(200, refused)).toBe("refused");
    expect(kit.cent(200, { outcome: "refused", transfers_before: 0, transfers_after: 1 })).toBe("stop");
    expect(kit.cent(200, { outcome: "paid" })).toBe("stop");
    for (const o of ["paid_once", "expired", "not_signed"]) expect(kit.cent(200, { outcome: o })).toBe(o);
    for (const [s, j] of [[0, {}], [500, refused], [409, { outcome: "refused" }], [200, {}], [200, { outcome: "in_progress" }], [200, { outcome: "failed" }]] as [number, object][]) expect(kit.cent(s, j)).toBe("unknown");
  });
  it("after the signed terms: paid only on the engine's word", () => {
    for (const o of ["paid", "paid_once", "expired", "not_signed", "refused", "failed"]) expect(kit.paid(200, { outcome: o })).toBe(o);
    for (const [s, j] of [[0, {}], [502, { outcome: "paid" }], [200, {}], [200, { outcome: "in_progress" }]] as [number, object][]) expect(kit.paid(s, j)).toBe("unknown");
  });
  it("held in the engine's own words; a warning alone, or a payment that waits for the signature, is not held", () => {
    expect(kit.held({ invoice: invoice() })).toEqual([]);
    expect(kit.held({ invoice: invoice({ findings: [{ level: "warn", message: "w" }] }) })).toEqual([]);
    expect(kit.held({ invoice: invoice({ status: "blocked", payable: false, findings: [{ level: "warn", message: "w" }, { level: "block", message: "The bank details changed." }] }) })).toEqual(["The bank details changed."]);
    expect(kit.held({ invoice: invoice(), cash: { outcome: "hold", why: "Below the floor." } })).toEqual(["Below the floor."]);
    expect(kit.held({ invoice: invoice({ status: "waiting_cfo", payable: false, proposal: proposal() }) })).toEqual([]);
    expect(kit.held({ invoice: invoice({ status: "waiting_cfo", payable: false, status_words: "Waits", proposal: proposal({ status: "REJECTED" }) }) })).toEqual(["Waits"]);
  });
  it("the start route's three refusals are said in this page's words; they are the route's own sentences", () => {
    const start = readFileSync(new URL("../cloud/src/try/start.ts", import.meta.url), "utf8") + readFileSync(new URL("../cloud/src/try/gate.ts", import.meta.url), "utf8");
    for (const [k, said] of Object.entries(START_SAID)) { expect(start, said).toContain(said); expect(kit.why(429, said, START_SAID)).toBe(k); }
    expect(kit.why(0, "", START_SAID)).toBe("noStart"); expect(kit.why(500, "Something else", START_SAID)).toBe("");
  });
  it("a passkey that is post-quantum by itself gets no second key", () => {
    expect([-50, -49, -48, -7, -257].map((a) => kit.own(a))).toEqual([true, true, true, false, false]);
  });
  it("an answer to the approval is a no only when it clearly is one", () => {
    const k = kit as unknown as { approval(s: number, j: object): string; open(i: object): boolean; begun(i: object): boolean };
    expect([k.approval(200, { status: "approved" }), k.approval(200, { status: "expired" }), k.approval(200, { status: "refused" }), k.approval(409, {}), k.approval(403, { status: "refused" })]).toEqual(["approved", "expired", "refused", "refused", "refused"]);
    for (const [s, j] of [[0, {}], [500, {}], [502, { status: "refused" }], [504, {}], [429, {}], [408, {}], [401, {}], [200, { status: "already" }], [200, {}]] as [number, object][]) expect(k.approval(s, j), `${s} ${JSON.stringify(j)}`).toBe("unknown");
    const at = (st: string, status = "waiting_cfo") => invoice({ status, proposal: proposal({ status: st }) });
    expect(["PENDING_APPROVAL", "APPROVED", "EXECUTING", "FAILED", "EXECUTED"].map((x) => [k.open(at(x)), k.begun(at(x))])).toEqual([[false, false], [true, false], [true, true], [true, true], [true, true]]);
    expect([k.open(at("FAILED", "ready")), k.open(invoice()), k.open(at("EXECUTED", "paid"))]).toEqual([false, false, false]);
  });
  it("a note is drawn only for a payment a passkey signed", () => {
    expect([kit.signatures({ signatures: ["passkey"] }), kit.signatures({ signatures: ["passkey", "post_quantum"] }), kit.signatures({ signatures: [] }), kit.signatures({ signatures: ["post_quantum"] }), kit.signatures(null)]).toEqual(["passkey", "passkey,pq", null, null, null]);
  });
});

describe("the page itself", () => {
  it.each(["en", "nl"] as const)("%s: opens with one solid button, test money said, and nothing started", async (lang) => {
    const s = await openSlip({ lang }), W = SLIP_COPY[lang];
    expect(s.label()).toBe(W.startGo); expect(s.text()).toContain(W.testMoney); expect(s.text()).toContain(W.startFine);
    expect(s.calls.filter((c) => c.method === "POST")).toEqual([]); expect(s.prompts).toEqual([]);
  });
  it("starts a company in one place, builds no HTML from text, sets no style attribute and turns no function into text", () => {
    const src = ["oneSlip.ts", "oneSlipCopy.ts", "scene.ts"].map((f) => readFileSync(new URL(`../cloud/src/try/${f}`, import.meta.url), "utf8")).join("\n");
    expect(src).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\.toString\(\)|setAttribute\('style'|style="|\beval\(/);
    for (const lang of ["en", "nl"] as const) {
      const html = page(lang);
      expect(html.match(/fetch\(|['"]\/v1\/try\/start['"]/g)!.filter((x) => x.includes("start"))).toHaveLength(1);
      expect(html).not.toContain("document.body.classList.add('present');"); expect(html).not.toMatch(/__[A-Z]+__/);
      expect(oneSlipScript(lang, slipExample(lang === "nl"), "https://purseragent.com/pilot", (v) => JSON.stringify(v))).not.toMatch(/https:\/\/[a-z0-9.-]*workers\.dev/);
    }
    expect(ONE_SLIP_CSS).not.toMatch(/border-radius:\s*(999|9999)px/);
  });
  it("claims no minutes and no hours: a time on this page is one it measured, or the day a test company lives", () => {
    for (const lang of ["en", "nl"] as const) expect(JSON.stringify({ ...SLIP_COPY[lang], limitNetwork: "" })).not.toMatch(/\b(?!24\b)\d+ ?(minutes?|minuten|uur|hours?)\b/i);
  });
  it("the older pages keep the script they had: no slip in the release's page", () => {
    const old = tryPage("n", CFG); for (const x of ["slipKit", "PurserSeal", ".sl-paper"]) expect(old).not.toContain(x);
  });
});

describe("reading and signing", () => {
  it("reads the sample and goes on to sign, with the seal open and no prompt before a press", async () => {
    const s = await openSlip(); await s.press(K.startGo);
    expect(s.at()).toBe("sign"); expect(s.seal().state).toBe("waiting"); expect(s.prompts).toEqual([]);
    expect(s.text()).toContain("€1,850.00"); expect(s.label()).toBe(K.make);
  });
  it("making a passkey is one prompt and signs nothing; the second prompt signs", async () => {
    const s = await openSlip(); await s.press(K.startGo); await s.press(K.make);
    expect(s.prompts).toEqual(["make"]); expect(s.seal().state).toBe("waiting"); expect(s.calls.some((c) => c.path.endsWith("/approve"))).toBe(false);
    await s.press(/^Sign €1,850\.00 with /);
    expect(s.prompts).toEqual(["make", "sign"]); expect(s.at()).toBe("cent"); expect([s.seal().state, s.seal().sha]).toEqual(["signed", SHA]);
    expect(s.calls.some((c) => c.method === "POST" && c.path.includes("/passkey/pq/"))).toBe(false);
  });
  it.each([["turned down", { status: 409, json: { error: "no" } }], ["another status", ok({ status: "waiting" })], ["no answer", null]] as const)("an approval that is %s is never drawn as signed", async (_w, a) => {
    const s = await toCent({ answer: (_m, path) => (path.endsWith("/approve") ? a as never : path === "/v1/engine/proposals/P-1" ? ok({ proposal: proposal() }) : undefined) });
    expect(s.at()).toBe("sign"); expect(s.seal().state).toBe("waiting"); expect(s.paySent()).toEqual([]);
  });
  it("your own details start on the sample's amount; a second invoice in the same company on another one, or it would be held as a duplicate", async () => {
    const amount = (s: Awaited<ReturnType<typeof openSlip>>) => s.all().find((e) => e.id === "o-amt")!.value;
    const first = await openSlip(); await first.press(K.startOwn); expect(first.at()).toBe("own"); expect(amount(first)).toBe("1,850.00");
    const next = await openSlip({ answer: (_m, path) => (path === "/v1/engine/samples/clean" ? ok({ invoice: invoice({ status: "blocked", payable: false, findings: [{ level: "block", message: "The bank details changed." }] }) }) : undefined) });
    await next.press(K.startGo); expect(next.at()).toBe("held"); await next.press(K.startOwn); expect(next.at()).toBe("own");
    expect(amount(next)).toMatch(/^(9\d0|1,[0-4]\d0)\.00$/);
  });
  it("a held invoice stops there, in the engine's words", async () => {
    const s = await openSlip({ answer: (_m, path) => (path.endsWith("/samples/clean") ? ok({ kind: "invoice", invoice: invoice({ status: "blocked", payable: false, findings: [{ level: "block", message: "The bank details changed." }] }) }) : undefined) });
    await s.press(K.startGo);
    expect(s.at()).toBe("held"); expect(s.text()).toContain("The bank details changed."); expect(s.text()).toContain(K.nothingPaid); expect(s.seal().state).toBe("waiting");
    expect(s.calls.some((c) => c.path.endsWith("/AP-2/pay"))).toBe(false);
  });
});

describe("one cent, and the payment", () => {
  it("one cent more is refused on the two real hashes, then exactly the signed amount is paid", async () => {
    const s = await toCent({ answer: pays(refused, { outcome: "paid", transfers_before: 0, transfers_after: 1, settled: {} }) });
    await s.press(K.centGo);
    expect(s.at()).toBe("refused"); expect([s.seal().state, s.seal().sha, s.seal().asked]).toEqual(["refused", SHA, SENT]);
    expect(s.text()).toContain("You signed €1,850.00. Someone asked for €1,850.01.");
    await s.press(K.pay);
    expect(s.at()).toBe("paid"); expect(s.paySent()).toEqual(["1850.01", "1850.00"]); expect(s.prompts).toEqual(["make", "sign"]);
    for (const w of ["You signed €1,850.00", K.factCent, "€1,850.00 was paid once, with test money"]) expect(s.text()).toContain(w);
  });
  it("a changed cent that is accepted stops the page: no button that pays", async () => {
    const s = await toCent({ answer: pays({ outcome: "paid", transfers_before: 0, transfers_after: 1 }) }); await s.press(K.centGo);
    expect(s.at()).toBe("stop"); expect(s.text()).toContain(K.stop); expect(s.buttons()).toEqual([]);
  });
  it.each([["no answer", null], ["an unclear answer", { outcome: "in_progress" }]] as const)("%s to the cent: not called refused, and offered again", async (_w, a) => {
    const s = await toCent({ answer: pays(a, refused) }); await s.press(K.centGo);
    expect(s.at()).toBe("cent"); expect(s.text()).not.toContain(K.refusedHead); expect(s.text()).toContain(K.centAgain); expect(s.text()).toContain("€1,850.00");
    await s.press(K.centGo); expect(s.at()).toBe("refused");
  });
  it("expired is said as expired, with the signed amount back on the slip, and never as refused", async () => {
    const s = await toCent({ answer: pays({ outcome: "expired" }) }); await s.press(K.centGo);
    expect(s.at()).toBe("expired"); expect(s.text()).toContain(K.expired); expect(s.text()).not.toContain(K.refusedHead); expect(s.text()).toContain("€1,850.00");
  });
  it("not signed goes back to signing; paid already goes to the receipt", async () => {
    const a = await toCent({ answer: pays({ outcome: "not_signed" }) }); await a.press(K.centGo); expect(a.at()).toBe("sign");
    const b = await toCent({ answer: pays({ outcome: "paid_once" }) }); await b.press(K.centGo); expect(b.at()).toBe("paid"); expect(b.text()).not.toContain(K.factCent);
  });
  it("no answer to the payment: only the state is read; nothing is sent again until the visitor presses", async () => {
    const state = (st: string, status: string) => (m: string, path: string, _b: unknown, n: number) => path.endsWith("/P-1/pay") ? null : path === "/v1/engine/invoices" ? ok({ items: [invoice({ status, proposal: proposal({ status: st }) })] }) : path === "/v1/engine/proposals/P-1" ? ok({ proposal: proposal({ status: st }) }) : (void m, void n, undefined);
    const open = await toCent({ answer: state("APPROVED", "waiting_cfo") }); await open.press(/^Skip this/);
    expect(open.paySent()).toEqual(["1850.00"]); expect(open.at()).not.toBe("paid"); expect(open.text()).toContain(K.notPaidYet); expect(open.label()).toBe(K.pay);
    const done = await toCent({ answer: state("EXECUTED", "paid") }); await done.press(/^Skip this/);
    expect(done.paySent()).toEqual(["1850.00"]); expect(done.at()).toBe("paid"); expect(done.text()).not.toContain("paid once"); expect(done.text()).not.toContain(K.factCent);
  });
  it("skipping the cent never says one was refused, and without the engine's two counts it does not say once", async () => {
    const s = await toCent({ answer: pays({ outcome: "paid", settled: {} }) }); await s.press(/^Skip this/);
    expect(s.at()).toBe("paid"); expect(s.text()).not.toContain(K.factCent); expect(s.text()).not.toContain("paid once"); expect(s.text()).not.toContain(K.factBooked);
  });
  it("a payment the agent made alone claims no signature and draws no note", async () => {
    const alone = { amount: "500.00", currency: "EUR", within: true };
    const s = await openSlip({ answer: (_m, path) => (path.endsWith("/samples/clean") ? ok({ kind: "invoice", invoice: invoice({ total: "120.00", alone_limit: alone }) }) : path.endsWith("/AP-2/pay") ? ok({ proposal: proposal({ status: "EXECUTED" }), alone: alone, settled: { invoice_status: "paid", transfer_status: "PAID", error: null } }) : undefined) });
    await s.press(K.startGo);
    expect(s.at()).toBe("paid"); expect(s.text()).toContain(K.aloneHead); expect(s.text()).not.toMatch(/\bsign(ed)?\b.*€|You signed|signed by/i); expect(s.one("sl-note")).toBeUndefined(); expect(s.prompts).toEqual([]);
  });
});

// 24 Dec 2026, the review of this page: what a visitor met after something went wrong.
describe("a way on, and the button does what it says", () => {
  const state = { tenant: "t", session: "s1", expires_at: "2099-01-01T00:00:00Z", screen: "slip", proposal: { id: "P-1", challenge: "AAAA", terms_sha256: SHA, invoice: "AP-2", facts: [["Amount", "EUR 1,850.00"], ["Payee", "Bergtex Textil GmbH"]], kind: "invoice_payment" } };
  const inv = { id: "AP-2", vendor: terms.beneficiary_name, no: "BTX-2026-21", due: "2027-01-08", cur: "EUR", total: "1850.00" };
  it("after the cent was skipped and the payment was not made, 'Pay what I signed' sends the signed amount, never the cent", async () => {
    const s = await toCent({ answer: pays(refused, { outcome: "paid", transfers_before: 0, transfers_after: 1, settled: {} }) });
    await s.press(/^Skip this/); expect(s.at()).not.toBe("paid"); expect(s.label()).toBe(K.pay);
    await s.press(K.pay); expect(s.paySent()).toEqual(["1850.00", "1850.00"]); expect(s.at()).toBe("paid");
  });
  it("signed, and the page left before the answer came: it goes on from the signature it kept, with no new prompt", async () => {
    const approved = (_m: string, path: string) => (path === "/v1/engine/invoices" ? ok({ items: [invoice({ status: "waiting_cfo", payable: false, status_words: "Waiting for the CFO", proposal: proposal({ status: "APPROVED" }) })] }) : undefined);
    const s = await openSlip({ passkey: true, answer: approved, state: { ...state, cred: { id: "AAAA" }, slip: { at: "sign", inv } } });
    expect(s.at()).toBe("cent"); expect(s.prompts).toEqual([]); expect(s.seal().state).toBe("signed");
  });
  it("a signature the engine did not take is not kept", async () => {
    const s = await toCent({ answer: (_m, path) => (path.endsWith("/approve") ? { status: 409, json: { error: "no" } } : undefined) });
    expect(s.at()).toBe("sign"); expect(s.S.cred).toBeNull();
  });
  it("where the sample itself is held, 'Pay the sample invoice' opens a new test company and does not come back to the same hold", async () => {
    let companies = 0;
    const s = await openSlip({ answer: (_m, path) => { if (path === "/v1/try/start") { companies++; return undefined; } return path.endsWith("/samples/clean") && companies < 2 ? ok({ invoice: invoice({ status: "blocked", payable: false, findings: [{ level: "block", message: "Not enough cash." }] }) }) : undefined; } });
    await s.press(K.startGo); expect(s.at()).toBe("held"); await s.press(K.paySample); expect(companies).toBe(2); expect(s.at()).toBe("sign");
  });
  it("a hold that was cleared since is not called held any more", async () => {
    const s = await openSlip({ passkey: true, state: { ...state, proposal: null, slip: { at: "held", why: ["The bank details changed."], inv } }, answer: (_m, path) => (path === "/v1/engine/invoices" ? ok({ items: [invoice()] }) : undefined) });
    expect(s.text()).not.toContain("The bank details changed."); expect(s.at()).toBe("sign");
  });
  it("a payment picked up later says no reading time: the time away is not Purser's", async () => {
    const s = await openSlip({ answer: (m, path, b, n) => (path.endsWith("/P-1/terms") && n === 1 ? { status: 503, json: {} } : pays({ outcome: "paid", settled: {} })!(m, path, b, n)) });
    await s.press(K.startGo); (s.S.slip as { ms?: number }).ms = undefined; await s.press(K.dont); await s.press(K.startGo);
    expect((s.S.slip as { ms?: number }).ms).toBeUndefined();
  });
  it("no connection while the visit is renewed: the start, never an empty page", async () => {
    const s = await openSlip({ state: { ...state, visitor_token: "v", expires_at: "2020-01-01T00:00:00Z", slip: { at: "sign", inv } }, answer: (_m, path) => (path === "/v1/try/session" ? null : undefined) });
    expect(s.text()).not.toBe(""); expect(s.buttons().length).toBe(1);
  });
});

describe("the second key", () => {
  const prf = { id: "AAAA", prf: true };
  it("is a choice at the end where the passkey can hold one, and is never asked for unpressed", async () => {
    const s = await toCent({ answer: pays({ outcome: "paid", settled: {} }) }); s.S.akey = prf; await s.press(/^Skip this/);
    expect(s.text()).toContain(K.second); expect(s.calls.some((c) => c.method === "POST" && c.path.includes("/passkey/pq/"))).toBe(false); expect(s.prompts).toEqual(["make", "sign"]);
    await s.press(K.second); expect(s.calls.filter((c) => c.path.endsWith("/passkey/pq/start"))).toHaveLength(1); expect(s.text()).toContain(K.secondNo);
  });
  it.each([["cannot hold one", { ...prf, prf: false }], ["is post-quantum by itself", { ...prf, own: true }], ["has one", { ...prf, pq: true }]])("is not offered where the passkey %s", async (_w, akey) => {
    const s = await toCent({ answer: pays({ outcome: "paid", settled: {} }) }); s.S.akey = akey; await s.press(/^Skip this/); expect(s.text()).not.toContain(K.second);
  });
});

describe("a reload", () => {
  const state = { tenant: "t", session: "s1", expires_at: "2099-01-01T00:00:00Z", screen: "slip", proposal: { id: "P-1", challenge: "AAAA", terms_sha256: SHA, invoice: "AP-2", facts: [["Amount", "EUR 1,850.00"], ["Payee", "Bergtex Textil GmbH"]], kind: "invoice_payment" } };
  const waiting = (_m: string, path: string) => (path === "/v1/engine/invoices" ? ok({ items: [invoice({ status: "waiting_cfo", payable: false, proposal: proposal() })] }) : undefined);
  it("before signing shows the same payment to sign; with a kept signature the cent, without a new prompt", async () => {
    const inv = { id: "AP-2", vendor: terms.beneficiary_name, no: "BTX-2026-21", due: "2027-01-08", cur: "EUR", total: "1850.00" };
    const a = await openSlip({ passkey: true, answer: waiting, state: { ...state, slip: { at: "sign", inv } } }); expect(a.at()).toBe("sign"); expect(a.seal().state).toBe("waiting");
    const b = await openSlip({ passkey: true, answer: waiting, state: { ...state, cred: { id: "AAAA" }, slip: { at: "cent", inv } } }); expect(b.at()).toBe("cent"); expect(b.prompts).toEqual([]);
    const c = await openSlip({ passkey: true, answer: waiting, state: { ...state, slip: { at: "cent", inv } } }); expect(c.at(), "without the signature there is nothing to send").toBe("sign");
  });
});

// 24 Dec 2026, the money-path review of this page: an answer that is lost or half is never a "no", an alarm stays an alarm,
// and everything the passkey signs can be read before the button is pressed.
describe("an unclear answer is not a no", () => {
  const session = { tenant: "t", session: "s1", expires_at: "2099-01-01T00:00:00Z", screen: "slip" };
  const inv = { id: "AP-2", vendor: terms.beneficiary_name, no: "BTX-2026-21", due: "2027-01-08", cur: "EUR", total: "1850.00" };
  const kept = { ...session, proposal: { id: "P-1", challenge: "AAAA", terms_sha256: SHA, invoice: "AP-2", facts: [["Amount", "EUR 1,850.00"], ["Payee", "Bergtex Textil GmbH"]], kind: "invoice_payment" }, cred: { id: "AAAA" } };
  const small = { amount: "500.00", currency: "EUR", within: true };
  /** The invoice as the engine has it, in every read of it; the pay route never answers. */
  const stands = (status: string, st: string, over: object = {}): SlipRun["answer"] => (_m, path) => {
    const p = proposal({ status: st });
    return path.endsWith("/P-1/pay") ? null : path === "/v1/engine/invoices" ? ok({ items: [invoice({ status, payable: status === "ready", status_words: "Waiting for the CFO", proposal: p, ...over })] }) : path === "/v1/engine/proposals/P-1" ? ok({ proposal: p }) : undefined;
  };
  const refusal = [K.nothingPaid, K.refusedHead, "Nothing was paid", K.heldHead];
  const saysNoNo = (s: Awaited<ReturnType<typeof openSlip>>) => { for (const w of refusal) expect(s.text()).not.toContain(w); };

  /** Paid by the agent alone, and something after the money failed. */
  const after = (status: string, st: string): SlipRun["answer"] => (_m, path) => (path.endsWith("/samples/clean") ? ok({ kind: "invoice", invoice: invoice({ total: "120.00", alone_limit: small }) })
    : path.endsWith("/AP-2/pay") ? ok({ proposal: proposal({ status: st }), alone: small, settled: { invoice_status: status, error: "the archive: no answer" } })
      : path === "/v1/engine/invoices" ? ok({ items: [invoice({ status, payable: false, total: "120.00", alone_limit: small, proposal: proposal({ status: st }) })] }) : undefined);
  it("the agent paid and a later step failed: the receipt, never 'held' and never 'nothing was paid'", async () => {
    const s = await openSlip({ answer: after("paid", "EXECUTED") }); await s.press(K.startGo);
    expect(s.at()).toBe("paid"); expect(s.text()).toContain(K.aloneHead); saysNoNo(s);
  });
  it.each(["EXECUTING", "FAILED", "EXECUTED"])("the agent's payment is %s and the invoice is not paid: not known yet, with a way to ask again", async (st) => {
    const s = await openSlip({ answer: after("waiting_cfo", st) }); await s.press(K.startGo);
    expect(s.at()).toBe("paying"); expect(s.text()).toContain("We don't know yet if this was paid."); saysNoNo(s); expect(s.buttons()).toHaveLength(1);
    expect(s.calls.filter((c) => c.method === "POST" && /\/(pay|retry)$/.test(c.path)), "nothing is sent again unpressed").toHaveLength(1);
  });
  it("an answer that says alone and not what came of it is read as open, and nothing is offered to sign", async () => {
    const s = await openSlip({ answer: (m, path, b, n) => (path.endsWith("/AP-2/pay") ? ok({ proposal: proposal({ status: "EXECUTING" }), alone: small, settled: null }) : after("waiting_cfo", "EXECUTING")!(m, path, b, n)) });
    await s.press(K.startGo); expect(s.at()).toBe("paying"); saysNoNo(s);
  });
  it("a payment that was called held and is paid by now shows its receipt after a reload", async () => {
    const s = await openSlip({ state: { ...kept, cred: null, proposal: { ...kept.proposal, alone: true }, slip: { at: "held", why: ["x"], inv: { ...inv, total: "120.00" } } }, answer: after("paid", "EXECUTED") });
    expect(s.at()).toBe("paid"); expect(s.text()).toContain(K.aloneHead); saysNoNo(s);
  });
  it("left while the agent was paying your own small invoice: the receipt, not 'this file came in before'", async () => {
    const s = await openSlip({ state: { ...session, proposal: null, slip: { at: "read", src: { kind: "compose", body: { invoice_no: "INV-1" } }, inv: { ...inv, total: "120.00" }, limit: small } }, answer: after("paid", "EXECUTED") });
    expect(s.at()).toBe("paid"); expect(s.text()).not.toContain(K.sameFile); saysNoNo(s);
  });
  it("the refusal of a payment that may be under way is not a hold", async () => {
    const s = await openSlip({ answer: (m, path, b, n) => (path.endsWith("/AP-2/pay") ? { status: 409, json: { error: "it waits" } } : path === "/v1/engine/samples/clean" ? undefined : stands("waiting_cfo", "EXECUTING", { alone_limit: small })!(m, path, b, n)) });
    await s.press(K.startGo); expect(s.at()).toBe("paying"); saysNoNo(s);
  });

  it("while the payment is sent, the page keeps that it was sent, and no longer says refused", async () => {
    let free: (() => void) | undefined; const wait = new Promise<void>((r) => { free = r; });
    const s = await toCent({ answer: (m, path, _b, n) => (m === "POST" && path.endsWith("/P-1/pay") ? (n === 1 ? ok(refused) : (wait.then(() => ok({ outcome: "paid", transfers_before: 0, transfers_after: 1, settled: {} })))) : undefined) });
    await s.press(K.centGo); expect(s.text()).toContain(K.refusedHead); await s.press(K.pay);
    expect((s.S.slip as { at: string }).at).toBe("paying"); saysNoNo(s); free!(); await s.settle(); expect(s.at()).toBe("paid");
  });
  it.each(["EXECUTING", "FAILED"])("a reload after a payment that got no answer, its proposal %s: not known yet, never refused, and nothing is sent", async (st) => {
    const s = await openSlip({ passkey: true, state: { ...kept, slip: { at: "paying", cent: "refused", asked: SENT, more: "1850.01", signed: true, inv } }, answer: stands("waiting_cfo", st) });
    expect(s.at()).toBe("paying"); expect(s.text()).toContain("We don't know yet if this was paid."); saysNoNo(s); expect(s.paySent()).toEqual([]); expect(s.calls.some((c) => c.path.endsWith("/retry"))).toBe(false); expect(s.prompts).toEqual([]);
  });
  it.each(["refused", "cent"])("and where an older visit saved '%s' while the payment was sent, the engine's state decides", async (at) => {
    const s = await openSlip({ passkey: true, state: { ...kept, slip: { at, asked: SENT, more: "1850.01", inv } }, answer: stands("waiting_cfo", "EXECUTING") });
    expect(s.at()).toBe("paying"); saysNoNo(s); expect(s.paySent()).toEqual([]);
  });
  it("in the page itself: no answer to the payment after the refusal, and the heading is no longer the refusal's", async () => {
    let sent = 0;
    const s = await toCent({ answer: (m, path, b, n) => (path.endsWith("/P-1/pay") ? (sent++ ? null : ok(refused)) : sent > 1 ? stands("waiting_cfo", "FAILED")!(m, path, b, n) : undefined) });
    await s.press(K.centGo); await s.press(K.pay); expect(s.at()).toBe("paying"); saysNoNo(s); expect(s.text()).toContain(K.bankOpen); expect(s.paySent()).toEqual(["1850.01", "1850.00"]);
  });
  it("a reload where the payment never reached Purser: not paid, and 'Pay what I signed' sends the signed amount, once, with no new prompt", async () => {
    let sent = false;
    const s = await openSlip({ passkey: true, state: { ...kept, slip: { at: "paying", signed: true, inv } }, answer: (m, path, b, n) => { if (path.endsWith("/P-1/pay")) { sent = true; return ok({ outcome: "paid", transfers_before: 0, transfers_after: 1, settled: {} }); } return sent ? undefined : stands("waiting_cfo", "APPROVED")!(m, path, b, n); } });
    expect(s.text()).toContain(K.notPaidYet); expect(s.paySent()).toEqual([]); await s.press(K.pay); expect(s.paySent()).toEqual(["1850.00"]); expect(s.at()).toBe("paid"); expect(s.prompts).toEqual([]);
  });
  it("a 'refused' to the signed amount is read against the payment's own state: one under way is not called unpaid", async () => {
    let begun = false;
    const s = await toCent({ answer: (m, path, b, n) => (path.endsWith("/P-1/pay") ? ok({ ...refused, changed: [] }) : path === "/v1/engine/invoices" && begun ? stands("waiting_cfo", "EXECUTING")!(m, path, b, n) : undefined) });
    begun = true; await s.press(/^Skip this/); expect(s.at()).toBe("paying"); saysNoNo(s);
  });
  it("approved, and the signature is gone from this tab: not paid, and no button that would send nothing", async () => {
    const s = await openSlip({ passkey: true, state: { ...kept, cred: null, slip: { at: "sign", inv } }, answer: stands("waiting_cfo", "APPROVED") });
    expect(s.at()).toBe("paying"); expect(s.text()).not.toContain(K.heldHead); expect(s.label()).toBe(K.restart);
  });

  it("an accepted cent stays an alarm: after a reload, with the invoice paid, the stop screen and no receipt", async () => {
    const s = await openSlip({ passkey: true, state: { ...kept, slip: { at: "stop", signed: true, inv } }, answer: stands("paid", "EXECUTED") });
    expect(s.at()).toBe("stop"); expect(s.text()).toContain(K.stop); expect(s.text()).not.toContain(K.paidHead); expect(s.buttons()).toEqual([]);
  });
  it("a cent that got no answer, then the signed amount paid: no false alarm on the receipt's reload", async () => {
    let sent = 0;
    const s = await toCent({ answer: (_m, path) => (path.endsWith("/P-1/pay") ? (sent++ ? ok({ outcome: "paid", transfers_before: 0, transfers_after: 1, settled: {} }) : null) : path === "/v1/engine/invoices" && sent === 1 ? null : undefined) });
    await s.press(K.centGo); await s.press(/^Skip this/); expect(s.at()).toBe("paid");
    const t = await openSlip({ passkey: true, state: { ...kept, slip: s.S.slip }, answer: stands("paid", "EXECUTED") }); expect(t.at()).toBe("paid"); expect(t.text()).not.toContain(K.stop);
  });

  it("every field that is signed can be read before the sign button is pressed", async () => {
    const all = { ...terms, beneficiary_id: "ben_77", transfer_request_id: "req-88", method: "LOCAL", fee_max: "1.50", balances_before: { eur_available: "2000.00" }, floors: { eur_floor: "150.00", eur_obligations: "0.00" } };
    const s = await openSlip({ passkey: true, answer: (_m, path) => (path.endsWith("/P-1/terms") ? ok({ proposal_id: "P-1", terms_sha256: SHA, terms: all }) : undefined) });
    await s.press(K.startGo); expect(s.label()).toMatch(/^Sign /);
    const shown = textOf(s.one("sl-more"));
    for (const [k, v] of Object.entries(all)) { expect(shown, k).toContain(`"${k}"`); if (typeof v === "string") expect(shown, k).toContain(v); }
    expect(shown).toContain("eur_obligations"); expect(textOf(s.one("sl-rows"))).toContain("Due, on the invoice");
  });
  it("a due date that is in the signed terms is the one shown", async () => {
    const s = await openSlip({ passkey: true, answer: (_m, path) => (path.endsWith("/P-1/terms") ? ok({ proposal_id: "P-1", terms_sha256: SHA, terms: { ...terms, due_date: "2027-02-03" } }) : undefined) });
    await s.press(K.startGo); expect(textOf(s.one("sl-rows"))).toContain("Due3 February 2027"); expect(textOf(s.one("sl-rows"))).not.toContain("on the invoice");
  });

  it("a 502 to the approval that was stored goes on to the cent, on the same signature", async () => {
    const s = await toCent({ answer: (_m, path) => (path.endsWith("/approve") ? { status: 502, json: {} } : path === "/v1/engine/proposals/P-1" ? ok({ proposal: proposal({ status: "APPROVED" }) }) : undefined) });
    expect(s.at()).toBe("cent"); expect(s.seal().state).toBe("signed"); expect(s.S.cred).toBeTruthy(); expect(s.prompts).toEqual(["make", "sign"]);
  });
  it("signed again after an approval that was stored already: it goes on, and is not called refused", async () => {
    const s = await toCent({ answer: (_m, path) => (path.endsWith("/approve") ? ok({ status: "already", message: "P-1 is already APPROVED" }) : path === "/v1/engine/proposals/P-1" ? ok({ proposal: proposal({ status: "APPROVED" }) }) : undefined) });
    expect(s.at()).toBe("cent");
  });
  it("a 502, and the state cannot be read either: the signature stays, nothing is called refused, and the next press only reads", async () => {
    let back = false;
    const s = await toCent({ answer: (_m, path) => (path.endsWith("/approve") ? { status: 502, json: {} } : path === "/v1/engine/proposals/P-1" ? (back ? ok({ proposal: proposal({ status: "APPROVED" }) }) : null) : undefined) });
    expect(s.at()).toBe("sign"); expect(s.S.cred).toBeTruthy(); expect(s.text()).not.toContain("didn't accept"); expect(s.text()).not.toContain("Nothing was paid"); expect(s.label()).toBe(K.checkAgain); expect(s.seal().state).toBe("waiting");
    back = true; await s.press(K.checkAgain); expect(s.at()).toBe("cent"); expect(s.prompts).toEqual(["make", "sign"]); expect(s.calls.filter((c) => c.path.endsWith("/approve"))).toHaveLength(1);
  });
});

describe("your own invoice", () => {
  const small = { amount: "500.00", currency: "EUR", within: true };
  const suppliers = { items: [{ key: "a", name: "Alpha BV", iban: "NL91ABNA0417164300" }, { key: "b", name: "Beta BV", iban: "NL69INGB0123456789" }] };
  it.each([["en", "€500"], ["nl", "€ 500"]] as const)("%s: says before the button up to which amount nobody signs", async (lang, limit) => {
    const s = await openSlip({ lang, answer: (_m, path) => (path === "/v1/engine/suppliers" ? ok(suppliers) : undefined) }); const W = SLIP_COPY[lang];
    expect(s.text()).not.toMatch(/Nothing is paid until you sign|Zonder jouw handtekening wordt niets betaald/);
    await s.press(W.startOwn); expect(s.at()).toBe("own"); expect(s.text()).toContain(W.ownLimit.replace("{limit}", limit)); expect(limit).toContain(String(Number(TRY_ALONE_LIMIT.amount)));
  });
  it("no answer to the filing: another supplier's invoice with the same number is not taken for it, and nothing is paid", async () => {
    const other = invoice({ id: "AP-9", vendor: "Alpha BV", invoice_no: "INV-1", total: "300.00", alone_limit: small }), mine = invoice({ id: "AP-10", vendor: "Beta BV", invoice_no: "INV-1", total: "300.00", alone_limit: small });
    let items = [other];
    const s = await openSlip({ answer: (_m, path) => (path === "/v1/engine/suppliers" ? ok(suppliers) : path === "/v1/engine/compose" ? null : path === "/v1/engine/invoices" ? ok({ items }) : undefined) });
    await s.press(K.startOwn); const f = (id: string) => s.all().find((e) => e.id === id)!; f("o-sup").value = "b"; f("o-no").value = "INV-1"; f("o-amt").value = "300.00";
    f("o-form").dispatch("submit"); await s.settle(); expect(s.calls.some((c) => c.path.endsWith("/AP-9/pay"))).toBe(false); expect(s.text()).toContain(K.noAnswer); expect(s.label()).toBe(K.again);
    items = [other, mine]; await s.press(K.again); expect(s.calls.some((c) => c.path.endsWith("/AP-9/pay"))).toBe(false); expect(s.calls.some((c) => c.path.endsWith("/AP-10/pay"))).toBe(true);
  });
});

describe("the second key says what is true", () => {
  const prf = { id: "AAAA", prf: true }, leg = { credential_id: "L", partner_credential_id: "AAAA" };
  const paidWith = async (wraps: () => { status: number; json: unknown } | null) => { const s = await toCent({ answer: (m, path, b, n) => (path === "/v1/engine/passkey/pq/wraps" ? wraps() : pays({ outcome: "paid", settled: {} })!(m, path, b, n)) }); s.S.akey = prf; await s.press(/^Skip this/); return s; };
  it("stands in plain sight on the receipt, outside 'More', with its own sentence", async () => {
    const s = await paidWith(() => ok({ company_id: "t", legs: [] })); const box = s.one("sl-second")!;
    expect(textOf(box)).toContain("Add a post-quantum key"); expect(textOf(box)).toContain(K.secondLine); expect(textOf(s.one("sl-morelist"))).not.toContain(K.second); expect(s.buttons()).toHaveLength(1);
    for (const lang of ["en", "nl"] as const) expect(JSON.stringify(SLIP_COPY[lang])).not.toMatch(/quantum-?(proof|safe|veilig|bestendig)|end-to-end/i);
  });
  it("the answer was lost and the key is there: it says added, and remembers it", async () => {
    let bound = false; const s = await paidWith(() => ok({ company_id: "t", legs: bound ? [leg] : [] })); bound = true;
    await s.press(K.second); expect(s.text()).toContain(K.secondDone); expect(s.text()).not.toContain(K.secondNo); expect((s.S.akey as { pq?: boolean }).pq).toBe(true);
    await s.press(K.signNext); expect(s.at()).toBe("own");
  });
  it("not added is said only when a read shows so; else that it is not known, and the next press only asks", async () => {
    let lost = false, bound = false; const s = await paidWith(() => (lost ? null : ok({ company_id: "t", legs: bound ? [leg] : [] }))); lost = true;
    await s.press(K.second); expect(s.text()).toContain(K.secondUnknown); expect(s.text()).not.toContain(K.secondNo); expect((s.S.akey as { pq?: boolean }).pq).toBeUndefined();
    const starts = () => s.calls.filter((c) => c.path.endsWith("/passkey/pq/start")).length, was = starts(); lost = false; bound = true;
    await s.press(K.checkAgain); expect(starts()).toBe(was); expect(s.text()).toContain(K.secondDone);
  });
  it("a next payment asks the engine again which keys sign, so a list read before the key was added is not used", async () => {
    let reads = 0; const s = await toCent({ answer: (_m, path) => { if (path === "/v1/engine/passkey/pq/wraps") reads++; return path.endsWith("/approve") && reads < 2 ? { status: 409, json: { error: "no" } } : undefined; } });
    expect(s.at()).toBe("sign"); expect(reads).toBe(1); await s.press(/^Sign /); expect(reads).toBe(2); expect(s.at()).toBe("cent");
  });
});
