// The full demo's page has no screen but its own (24 Dec 2026, cloud/src/try/oneSlip.ts WAYS): three reviews each found
// another older screen of the page saying something about money that the slip would not. So every screen name there is, by a
// call, by the browser's Back or Forward and by a reload, is walked here for a paid, an open and a refused payment, in both
// languages: it lands on the slip (or the start, own details, or the books of a paid invoice), sends nothing, and every
// sentence about money on it is one that slipKit.say allows for what the engine answers.
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { SLIP_KIT_JS } from "../cloud/src/try/oneSlip.js";
import { SLIP_COPY, type SlipCopy } from "../cloud/src/try/oneSlipCopy.js";
import { V2_COPY } from "../cloud/src/try/presentMode.js";
import { BOOKS, CHOOSE } from "../cloud/src/tryCopy.js";
import { tryPage } from "../cloud/src/tryPage.js";
import { A2A_DEMO_HREF } from "../src/redesign/agentToAgent.js";
import { type FakeElement, FakeText, textOf } from "./support/fakeDom.js";
import { runPage } from "./support/pageScript.js";
import { invoice, openSlip, proposal, SENT, SHA, terms, type SlipRun } from "./support/slipPage.js";

type Is = "paid" | "nothing" | "unknown";
const kit = runInNewContext(`${SLIP_KIT_JS};slipKit`) as { say(i: object | null, o?: object): { is: Is; head: string; line: string } };
const ok = (json: unknown) => ({ status: 200, json });
type Page = Awaited<ReturnType<typeof openSlip>>;

// Every screen the page's script registers, so that one added later is walked too.
const script = tryPage("n", { origin: "https://try.example.invalid", rpId: "try.example.invalid" }, undefined, undefined, "en");
const NAMES = [...new Set([...[...script.matchAll(/\bscreen\('(\w+)'/g)].map((m) => m[1]!), "gone", "ended", "slip", "own", "toString", "nothing_like_it"])];

const inv = { id: "AP-2", vendor: terms.beneficiary_name, no: "BTX-2026-21", due: "2027-01-08", cur: "EUR", total: "1850.00" };
const visit = { tenant: "t", session: "s1", expires_at: "2099-01-01T00:00:00Z", cred: { id: "AAAA" }, proposal: { id: "P-1", challenge: "AAAA", terms_sha256: SHA, invoice: "AP-2" } };
const facts = { facts: [["Amount", "EUR 1,850.00"], ["Payee", "Bergtex Textil GmbH"]], kind: "invoice_payment" };
interface Case { status: string; st: string; slip: object; settled?: object | null; alone?: boolean; landed: string }
const refusedSlip = { at: "refused", cent: "refused", asked: SENT, more: "1850.01", signed: true, inv };
const CASES: Record<string, Case> = {
  paid: { status: "paid", st: "EXECUTED", slip: { at: "paid", signed: true, inv }, settled: { invoice_status: "paid", transfer_status: "PAID", fed: true, error: null }, landed: "paid" },
  "paid by the agent alone": { status: "paid", st: "EXECUTED", slip: { at: "paid", inv }, settled: { invoice_status: "paid", transfer_status: "PAID", fed: true, error: null }, alone: true, landed: "paid" },
  "paid, and its answer was lost": { status: "paid", st: "EXECUTED", slip: { at: "paying", signed: true, inv }, settled: null, landed: "paid" },
  "under way": { status: "waiting_cfo", st: "EXECUTING", slip: { at: "paying", signed: true, inv }, landed: "paying" },
  "perhaps at the bank, after a refused cent": { status: "waiting_cfo", st: "FAILED", slip: { ...refusedSlip, at: "paying" }, settled: { invoice_status: "waiting_cfo", transfer_status: "SUBMITTING", error: "no answer" }, landed: "paying" },
  "refused, and not paid": { status: "waiting_cfo", st: "APPROVED", slip: refusedSlip, landed: "refused" },
  "failed for good": { status: "waiting_cfo", st: "FAILED", slip: { at: "paying", signed: true, inv }, settled: { invoice_status: "waiting_cfo", transfer_status: "FAILED", error: null }, landed: "paying" },
};

const MONEY = /\bpaid\b|\bpays\b|payment|refused|not finish|went through|transfer|booked|moved|betaald|betaling|geweigerd|geboekt/i;
/** The words that may stand there whatever became of the payment: the steps, the buttons, the start's own and the form's. */
const ANY: (keyof SlipCopy)[] = ["startHead", "startLine", "startGo", "sceneSays", "scenePaid", "ownLine", "ownLimit", "ownStops", "back", "pay", "skip", "paySample", "secondLine", "secondDone", "signHead", "checking", "moreHead", "moment"];
const ALLOWED: Record<Is, (keyof SlipCopy)[]> = {
  paid: ["paidHead", "aloneHead", "factSigned", "factCent", "factPaid", "factPaidPlain", "factBooked"],
  nothing: ["notYetHead", "nothingPaid", "notPaidYet", "refusedHead", "refusedLine", "failedForGood", "freed"],
  unknown: ["unsureHead", "stillOpen", "bankOpen"],
};
const like = (w: string) => new RegExp(`^${w.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{\w+\}/g, ".+")}$`);
/** Each piece of text the page shows, whole; not the signed terms themselves, drawn as they are. */
const pieces = (s: Page) => { const out: string[] = []; for (const e of s.all()) if (!e.hidden && e.tagName !== "pre") for (const n of e.childNodes) if (n instanceof FakeText && n.data.trim()) out.push(n.data.trim()); return out; };

function check(s: Page, name: string, how: string, c: Case, W: SlipCopy) {
  const where = `${name}, ${how}: ${s.text().slice(0, 300)}`;
  const said = kit.say(invoice({ status: c.status, payable: false, proposal: proposal({ status: c.st }) }), { id: "P-1", alone: !!c.alone, settled: c.settled });
  const books = s.S.screen === "books";
  if (books) expect(said.is, where).toBe("paid");
  const old = s.all().filter((e) => e.classList.contains("screen")).map((e) => e.className);
  expect(old, where).toEqual(books ? ["screen books"] : []);
  if (name === "start" || name === "own") expect(s.at(), where).toBe(name);
  else if (!books) { expect(s.S.screen, where).toBe("slip"); expect(s.at(), where).toBe(c.landed); }
  expect(books, where).toBe(name === "books" && said.is === "paid");
  const words = [...[...ANY, ...ALLOWED[said.is]].flatMap((k) => [W[k]].flat() as string[]), ...Object.values(W.row), W.more.sha, ...Object.values(W.stops),
    ...(books ? [...Object.values({ ...BOOKS, ...V2_COPY.books }), "Two locks on this payment"] : [])].filter((w) => typeof w === "string").map(like);
  if (s.at() === "start") words.push(/^/); // the start's drawn example; its words are held by test/one-slip.test.ts
  for (const t of pieces(s)) if (MONEY.test(t)) expect(words.some((w) => w.test(t)), `"${t}" on ${where}`).toBe(true);
  expect(s.calls.filter((x) => x.method === "POST"), where).toEqual([]);
}

describe.each(["en", "nl"] as const)("%s: no older screen of the page opens in the one-slip demo", (lang) => {
  const W = SLIP_COPY[lang];
  const engine = (c: Case): SlipRun["answer"] => (_m, path) => (path === "/v1/engine/invoices" ? ok({ items: [invoice({ status: c.status, payable: false, proposal: proposal({ status: c.st }) })] })
    : /^\/v1\/(payments|transactions|ledger\/entries)/.test(path) ? ok({ items: [] }) : path.endsWith("/vault") ? ok({ files: [] }) : undefined);
  const state = (c: Case, over: object = {}) => ({ ...visit, proposal: { ...visit.proposal, ...facts, alone: !!c.alone }, screen: "slip", settled: c.settled ?? null, slip: c.slip, ...over });
  const open = (c: Case, st: object) => openSlip({ lang, passkey: true, state: st, answer: engine(c) });

  it.each(Object.keys(CASES))("%s: every name by a call, and by Back or Forward", async (k) => {
    const c = CASES[k]!, s = await open(c, state(c)); check(s, "slip", "opened", c, W);
    for (const name of NAMES) {
      await s.show(name, name === "work" ? { kind: "sample", key: "clean" } : { settled: { error: null, fed: true }, invoice: { id: "AP-2" } }); check(s, name, "called", c, W);
      await s.pop(name, { invoice: { id: "AP-2", status: "paid" } }); check(s, name, "Back", c, W);
    }
  });
  it.each(Object.keys(CASES))("%s: every name after a reload, also of a visit of the page before this one", async (k) => {
    const c = CASES[k]!;
    for (const name of NAMES) {
      check(await open(c, state(c, { screen: name })), name, "reload", c, W);
      // It kept a payment and no slip: the same payment, from the engine. (Without the slip, the refused cent is not known.)
      check(await open(c, { ...visit, screen: name, settled: c.settled ?? null }), name, "an old visit", { ...c, alone: false, landed: c.landed === "refused" ? "paying" : c.landed }, W);
    }
  });
  it("an old visit with no payment lands on the start", async () => {
    for (const name of ["work", "company", "agents"]) { const s = await openSlip({ lang, state: { ...visit, proposal: null, cred: null, screen: name } }); expect(s.at()).toBe("start"); expect(s.calls.filter((x) => x.method === "POST")).toEqual([]); }
  });
  it("the receipt has the note, the proof and the pilot, and no button to another screen than the books", async () => {
    const s = await open(CASES.paid!, state(CASES.paid!, { proof: { format: "x" } })), links = s.all().filter((e) => e.classList.contains("sl-a") || e.classList.contains("sl-go")).map((e) => textOf(e));
    for (const w of [W.save, W.books, W.proofFile, W.proofPage, W.pilot, W.own]) expect(links).toContain(w);
    await s.press(W.books); expect(s.S.screen).toBe("books");
    const ways = s.all().filter((e) => e.tagName === "button" && !e.hidden).map((e) => textOf(e)); for (const w of [BOOKS.cheat, BOOKS.another, BOOKS.anotherAbove, BOOKS.what]) expect(ways).not.toContain(w);
    await s.press(W.back); expect(s.at()).toBe("paid");
  });
});

describe("the books say booked only on the engine's word", () => {
  const paid = CASES.paid!, clean = paid.settled!, books = (settled: object | null, over: object = {}) => openSlip({ passkey: true, state: { ...visit, proposal: { ...visit.proposal, ...facts }, screen: "books", settled, slip: { at: "paid", inv }, ...over }, answer: (_m, path) => (path === "/v1/engine/invoices" ? ok({ items: [invoice({ status: "paid", payable: false, proposal: proposal({ status: "EXECUTED" }) })] }) : /^\/v1\/(payments|transactions|ledger)/.test(path) ? ok({ items: [] }) : undefined) });
  const partly = (s: Page) => s.one("paidstamp")!.classList.contains("partly");
  it("its answer says all steps went through: ticked", async () => { const s = await books(clean); expect(s.text()).toContain(V2_COPY.books.heading); expect(partly(s)).toBe(false); });
  it.each([["lost", null], ["empty, as the receipt keeps it after a lost one", {}], ["silent about the books", { invoice_status: "paid", error: null }], ["fed false", { ...clean, fed: false }], ["an error", { ...clean, error: "the archive: no answer" }]] as const)("the answer was %s: paid, and 'Booked' is not ticked", async (_w, settled) => {
    const s = await books(settled); expect(s.S.screen).toBe("books"); expect(s.text()).toContain(BOOKS.headingPaid); expect(s.text()).not.toContain(V2_COPY.books.heading); expect(partly(s)).toBe(true);
  });
  it("from the page itself: the answer to the payment never came, then the receipt, then the books", async () => {
    const K = SLIP_COPY.en; let sent = false;
    const s = await openSlip({ passkey: true, answer: (_m, path) => { if (path.endsWith("/P-1/pay")) { sent = true; return null; } return sent && path === "/v1/engine/invoices" ? ok({ items: [invoice({ status: "paid", payable: false, proposal: proposal({ status: "EXECUTED" }) })] }) : undefined; } });
    await s.press(K.startGo); await s.press(/^Sign /); await s.press(/^Skip this/); expect(s.at()).toBe("paid"); await s.press(K.books); expect(partly(s)).toBe(true);
  });
  it("where the agent paid alone, the books speak of no signature", async () => {
    const s = await books(clean, { proposal: { ...visit.proposal, ...facts, alone: true } }); expect(s.S.screen).toBe("books"); expect(s.text()).not.toMatch(/passkey|Face ID|sign/i); expect(s.all().find((e) => e.className === "screen books")!.dataset.flow).toBe("off");
  });
});

describe.each(["en", "nl"] as const)("%s: the answer about the extra cent arrives after Back", (lang) => {
  const K = SLIP_COPY[lang], refused = { outcome: "refused", signed_sha256: SHA, sent_sha256: SENT, transfers_before: 0, transfers_after: 0 };
  const run = async (answer: object) => {
    let free = () => undefined as void, paid = false; const wait = new Promise<void>((r) => { free = r; });
    const s = await openSlip({ lang, passkey: true, answer: (_m, path) => (path === "/v1/engine/suppliers" ? ok({ items: [{ key: "a", name: "Alpha BV", iban: "NL91ABNA0417164300" }] }) : path.endsWith("/P-1/pay") ? wait.then(() => ok(answer)) : paid && path === "/v1/engine/invoices" ? ok({ items: [invoice({ status: "paid", payable: false, proposal: proposal({ status: "EXECUTED" }) })] }) : path === "/v1/engine/invoices" && s0.sent ? ok({ items: [invoice({ status: "waiting_cfo", payable: false, proposal: proposal({ status: "APPROVED" }) })] }) : undefined) });
    await s.press(K.startGo); await s.press(lang === "en" ? /^Sign / : /^Teken /); s0.sent = true; await s.press(K.centGo);
    return { s, free: async () => { free(); await s.settle(); }, pay: () => { paid = true; } };
  };
  const s0 = { sent: false };
  it("accepted: the page stops once the slip is there again, whatever the invoice says", async () => {
    s0.sent = false; const { s, free, pay } = await run({ outcome: "paid", transfers_before: 0, transfers_after: 1 });
    await s.pop("start"); expect(s.at()).toBe("start"); await free(); expect(s.at(), "only the drawing is left out").toBe("start");
    pay(); for (const name of ["slip", "books", "pay"]) { await s.pop(name); expect(s.at()).toBe("stop"); expect(s.text()).toContain(K.stop); expect(s.text()).not.toContain(K.paidHead); }
  });
  it("accepted, with the slip on the screen again before it came: it stops there", async () => {
    s0.sent = false; const { s, free } = await run({ outcome: "refused", transfers_before: 0, transfers_after: 1 });
    await s.pop("start"); await s.pop("slip"); expect(s.at()).toBe("cent"); await free(); expect(s.at()).toBe("stop"); expect(s.buttons()).toEqual([]);
  });
  it.each(["start", "own"])("accepted, and seen first on '%s': its button leads to the stop, and no second company is started", async (name) => {
    s0.sent = false; const { s, free, pay } = await run({ outcome: "paid", transfers_before: 0, transfers_after: 1 });
    await s.pop(name); await free(); expect(s.at()).toBe(name); pay();
    if (name === "start") await s.press(K.startGo); else { const f = (id: string) => s.all().find((e) => e.id === id)!; f("o-sup").value = "a"; f("o-no").value = "INV-7"; f("o-amt").value = "950"; f("o-form").dispatch("submit"); await s.settle(); }
    expect(s.at()).toBe("stop"); expect(s.text()).toContain(K.stop); expect(s.calls.filter((c) => c.path === "/v1/try/start")).toHaveLength(1); expect(s.calls.some((c) => c.path.endsWith("/compose"))).toBe(false);
  });
  it("accepted, and the start's button is pressed before that answer came: the slip is not forgotten, and stops when it comes", async () => {
    s0.sent = false; const { s, free, pay } = await run({ outcome: "paid", transfers_before: 0, transfers_after: 1 });
    await s.pop("start"); pay(); await s.press(K.startGo); expect(s.calls.filter((c) => c.path === "/v1/try/start")).toHaveLength(1); expect(s.at()).toBe("paid");
    await free(); expect(s.at()).toBe("stop");
  });
  it("refused: kept, and shown on Forward and on the receipt, never 'we got no answer'", async () => {
    s0.sent = false; const { s, free, pay } = await run(refused);
    await s.pop("start"); await free(); expect(s.at()).toBe("start"); await s.pop("slip"); expect(s.at()).toBe("refused"); expect(s.text()).toContain(K.refusedHead);
    pay(); await s.pop("slip"); expect(s.at()).toBe("paid"); expect(s.text()).toContain(K.factCent); expect(s.text()).not.toContain(K.centLost);
  });
  it("another payment by then: the old answer changes nothing", async () => {
    s0.sent = false; const { s, free } = await run({ outcome: "paid", transfers_before: 0, transfers_after: 1 });
    await s.pop("start"); s.S.proposal = { ...(s.S.proposal as object), id: "P-9" }; const was = JSON.stringify(s.S.slip); await free(); expect(JSON.stringify(s.S.slip)).toBe(was);
  });
});

describe("agent to agent has its own address, on the release's page", () => {
  // The page takes the fragment out of its address before the start is drawn: read after that, #agents was never seen.
  const open = async (hash: string, state?: object) => {
    const page = runPage<{ main: FakeElement; S: Record<string, unknown>; saved: () => Record<string, unknown> }>(tryPage("n", { origin: "https://try.example.invalid", rpId: "try.example.invalid" }), "({main:document.querySelector('#main'),S,saved:()=>{const o={};for(const k of KEEP)o[k]=S[k];return o}})", { origin: "https://try.example.invalid", meta: "purser-try", hash, stored: state ? { "purser.try": JSON.stringify(state) } : {}, answer: (_m, path) => (path === "/v1/engine/invoices" ? ok({ items: [invoice({ status: "paid", payable: false, proposal: proposal({ status: "EXECUTED" }) })] }) : undefined) });
    for (let n = 0; n < 5; n++) await new Promise((r) => setTimeout(r, 0));
    return page;
  };
  const first = async (hash: string) => textOf((await open(hash)).main.descendants().find((e) => e.classList.contains("row"))!);
  it("the button on /for-agents leads there, and agent to agent comes first", async () => {
    const to = new URL(A2A_DEMO_HREF, "https://try.example.invalid"); expect(to.search).toBe("?v=1");
    expect(await first(to.hash)).toContain(CHOOSE.agents.title); expect(await first("")).toContain(CHOOSE.cfo.title);
  });
  it("it opens agent to agent for a visitor whose demo already runs in this tab, and what the slip knew is kept", async () => {
    const hash = new URL(A2A_DEMO_HREF, "https://try.example.invalid").hash, slip = { at: "paid", signed: true, cent: "refused", asked: SENT, more: "1850.01", ms: 4000, inv };
    const stored = { ...visit, proposal: { ...visit.proposal, ...facts }, screen: "slip", slip }, page = await open(hash, stored);
    expect(page.S.screen).toBe("agents"); expect(page.main.descendants().some((e) => e.className.includes("screen agents"))).toBe(true);
    const back = await openSlip({ passkey: true, state: JSON.parse(JSON.stringify(page.saved())) as object, answer: (_m, path) => (path === "/v1/engine/invoices" ? ok({ items: [invoice({ status: "paid", payable: false, proposal: proposal({ status: "EXECUTED" }) })] }) : undefined) });
    expect(back.at()).toBe("paid"); expect(back.text()).toContain(SLIP_COPY.en.factCent);
    // Without the fragment nothing changes: the release's page goes on where it was.
    expect((await open("", stored)).S.screen).not.toBe("agents");
  });
  it("another payment made on the release's page since: the slip is that payment's, never the old one's words", async () => {
    const other = { ...visit.proposal, ...facts, id: "P-7", invoice: "AP-7", terms_sha256: SENT }, seven = invoice({ id: "AP-7", invoice_no: "INV-7", total: "700.00", status: "waiting_cfo", payable: false, proposal: proposal({ id: "P-7", terms_sha256: SENT, status: "APPROVED" }) });
    const s = await openSlip({ passkey: true, state: { ...visit, proposal: other, screen: "agents", slip: { ...refusedSlip, at: "cent" } }, answer: (_m, path) => (path === "/v1/engine/invoices" ? ok({ items: [invoice({ status: "waiting_cfo", payable: false, proposal: proposal() }), seven] }) : path === "/v1/engine/proposals/P-7/terms" ? ok({ proposal_id: "P-7", terms_sha256: SENT, terms: { ...terms, proposal_id: "P-7", amount: "700.00", invoice_no: "INV-7" } }) : undefined) });
    expect((s.S.slip as { inv: { id: string } }).inv.id).toBe("AP-7"); expect((s.S.slip as { cent?: string }).cent).toBeUndefined(); expect(s.text()).toContain("€700.00"); expect(s.text()).not.toContain("1,850.0");
  });
});
