// What the full demo's page may say about a payment (24 Dec 2026, cloud/src/try/oneSlip.ts slipKit.say): one function, from
// the engine's own answers only. "Paid" only when the engine's invoice is paid; "nothing was paid" only when the engine
// refused before anything ran, gave the invoice back, or says the payout failed for good; else "we don't know yet", with a
// button that only reads. The table below walks every combination; the page tests hold the screens and the reloads to it.
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { SLIP_KIT_JS } from "../cloud/src/try/oneSlip.js";
import { V2_COPY } from "../cloud/src/try/presentMode.js";
import { SLIP_COPY, type SlipCopy } from "../cloud/src/try/oneSlipCopy.js";
import { textOf } from "./support/fakeDom.js";
import { invoice, openSlip, proposal, SHA, terms, type SlipRun } from "./support/slipPage.js";

type Said = { is: "paid" | "nothing" | "unknown"; why: string; head: keyof SlipCopy; line: keyof SlipCopy | "" };
const kit = runInNewContext(`${SLIP_KIT_JS};slipKit`) as { say(i: object | null, o?: object): Said };
const DONE = V2_COPY.books.heading, K = SLIP_COPY.en, ok = (json: unknown) => ({ status: 200, json });

const PROPOSAL = ["PENDING_APPROVAL", "APPROVED", "EXECUTING", "EXECUTED", "FAILED", "EXPIRED", "REJECTED", "NEEDS_REAPPROVAL", "SUPERSEDED", null];
const TRANSFER = [null, "SUBMITTING", "IN_APPROVAL", "SCHEDULED", "PROCESSING", "SENT", "PAID", "FAILED", "CANCELLED", "UNHEARD_OF"];
const INVOICE = ["paid", "waiting_cfo", "ready", "needs_review", "needs_vendor", "blocked", "rejected", "unheard_of", null];
const BY = ["alone", "signed", "unsigned"] as const;
const PAID = { en: /^Paid|was paid(?! twice)|\bpaid by itself/i, nl: /^Betaald|^Zelf betaald|is betaald/i };
const NOTHING = { en: /nothing was paid|not paid|without paying/i, nl: /niets betaald|niet betaald|nog niet betaald|zonder te betalen/i };
/** What an open outcome may not say: that the bank or the engine did not pay it, did not finish it, or refused it. The bank may have. */
const DENIED = { en: /didn't|did not|not finish|failed|refused|came back/i, nl: /niet afgemaakt|niet gedaan|mislukt|geweigerd|teruggekomen/i };
const OPEN = { en: "We don't know yet if this was paid.", nl: "We weten nog niet of dit betaald is." };

describe("the one function that says what became of a payment", () => {
  it("over every proposal, transfer and invoice status, with and without an error, alone and signed, in both languages", () => {
    const seen = { paid: 0, nothing: 0, unknown: 0 };
    for (const st of PROPOSAL) for (const tr of TRANSFER) for (const at of INVOICE) for (const by of BY) {
      const p = st && proposal({ status: st, ...(by === "signed" ? { signed_note: { signatures: ["passkey"] } } : {}) });
      const inv = at ? invoice({ status: at, payable: at === "ready", proposal: p }) : null;
      const ask = (error: string | null) => kit.say(inv, { id: "P-1", alone: by === "alone", settled: { invoice_status: null, transfer_status: tr, error } });
      const said = ask(null), name = `${st} / ${tr} / ${at} / ${by}: ${JSON.stringify(said)}`;
      expect(ask("the archive: no answer"), `an error alone changes nothing: ${name}`).toEqual(said);
      seen[said.is]++;

      expect(said.is === "paid", name).toBe(at === "paid");
      // The engine refused before anything ran, gave the invoice back with nothing under way, or its payout failed for good.
      const dead = tr === "FAILED" || tr === "CANCELLED", noPayout = tr === null || dead;
      const back = ["ready", "needs_review", "needs_vendor", "blocked", "rejected"].includes(at ?? "");
      const nothing = at === "waiting_cfo"
        ? (noPayout && (st === "PENDING_APPROVAL" || st === "APPROVED" || ((st === "EXPIRED" || st === "REJECTED") && by === "unsigned"))) || (dead && (st === "FAILED" || st === "EXECUTED"))
        : back && st !== "EXECUTING" && (st !== "EXECUTED" || at === "needs_review") && (st !== "FAILED" || at === "ready" || at === "needs_review");
      expect(said.is === "nothing", name).toBe(nothing);

      for (const lang of ["en", "nl"] as const) {
        const W = SLIP_COPY[lang], head = W[said.head] as string, line = said.line ? W[said.line] as string : "", words = `${name} ${lang}: ${head} ${line}`;
        expect(typeof head, words).toBe("string"); expect(typeof line, words).toBe("string");
        if (said.is === "paid") { expect(head, words).toMatch(PAID[lang]); expect(head, words).toBe(by === "alone" ? W.aloneHead : W.paidHead); expect(`${head} ${line}`, words).not.toMatch(NOTHING[lang]); }
        if (said.is === "nothing") { expect(head, words).toMatch(NOTHING[lang]); expect(head, words).not.toMatch(PAID[lang]); }
        if (said.is === "unknown") { expect(head, words).toBe(OPEN[lang]); expect(line, words).not.toMatch(NOTHING[lang]); expect(line, words).not.toMatch(PAID[lang]); expect(line, words).not.toMatch(DENIED[lang]); }
      }
    }
    expect(seen.paid).toBeGreaterThan(0); expect(seen.nothing).toBeGreaterThan(0); expect(seen.unknown).toBeGreaterThan(0);
  });
  it("with no invoice read, only the engine's own answer that the invoice is paid is one", () => {
    expect(kit.say(null, { settled: { invoice_status: "paid", transfer_status: "PAID", error: "x" } }).is).toBe("paid");
    for (const s of [null, undefined, {}, { invoice_status: "waiting_cfo", transfer_status: "PAID" }, { invoice_status: "ready" }, { invoice_status: null, transfer_status: "FAILED" }]) expect(kit.say(null, { settled: s }), JSON.stringify(s)).toMatchObject({ is: "unknown", why: "unread" });
    expect(kit.say(null).is).toBe("unknown");
  });
  it("another payment's transfer says nothing about this one, and a payment a person signed was not made alone", () => {
    const other = invoice({ status: "waiting_cfo", proposal: proposal({ id: "P-9", status: "FAILED" }) });
    expect(kit.say(other, { id: "P-1", settled: { transfer_status: "FAILED" } }).is).toBe("unknown");
    expect(kit.say(invoice({ status: "paid", proposal: proposal({ status: "EXECUTED", signed_note: { signatures: ["passkey"] } }) }), { id: "P-1", alone: true }).head).toBe("paidHead");
  });
});

// --- The page's screens and reloads ---
const small = { amount: "500.00", currency: "EUR", within: true };
const inv = { id: "AP-2", vendor: terms.beneficiary_name, no: "BTX-2026-21", due: "2027-01-08", cur: "EUR", total: "1850.00" };
const kept = { tenant: "t", session: "s1", expires_at: "2099-01-01T00:00:00Z", screen: "slip", cred: { id: "AAAA" }, proposal: { id: "P-1", challenge: "AAAA", terms_sha256: SHA, invoice: "AP-2", facts: [["Amount", "EUR 1,850.00"], ["Payee", "Bergtex Textil GmbH"]], kind: "invoice_payment" } };
type Page = Awaited<ReturnType<typeof openSlip>>;
const saysOpen = (s: Page, W: SlipCopy = K) => {
  expect(s.at()).toBe("paying"); expect(s.text()).toContain(W.unsureHead); expect(s.label()).toBe(W.checkAgain);
  for (const w of [W.nothingPaid, W.expired, W.aloneHead, W.paidHead, W.refusedHead, W.heldHead, W.factPaidPlain.replace("{money}", ""), W.factPaid.replace("{money}", "")]) expect(s.text()).not.toContain(w);
};
const listed = (status: string, st: string | null, over: object = {}) => ok({ items: [invoice({ status, payable: status === "ready", proposal: st && proposal({ status: st }), ...over })] });
/** The agent's own payment, with what the engine settled and how the invoice stands after it. */
const agent = (settled: object, status: string, st: string | null): SlipRun["answer"] => (_m, path) => (path.endsWith("/samples/clean") ? ok({ kind: "invoice", invoice: invoice({ total: "120.00", alone_limit: small }) })
  : path.endsWith("/AP-2/pay") ? ok({ proposal: proposal({ status: st ?? "FAILED" }), alone: small, settled }) : path === "/v1/engine/invoices" ? listed(status, st, { total: "120.00", alone_limit: small }) : undefined);
const toCent = async (o: SlipRun) => { const s = await openSlip(o); await s.press(K.startGo); await s.press(K.make); await s.press(/^Sign €1,850\.00 with /); return s; };
const sends = (s: Page) => s.calls.filter((c) => c.method === "POST" && /\/(pay|retry)$/.test(c.path)).length;

describe("the agent paid alone, and the engine's answer has no error", () => {
  it.each(["en", "nl"] as const)("%s: sent and not paid yet is not called paid; the button only reads, and says paid once the engine does", async (lang) => {
    const W = SLIP_COPY[lang]; let paid = false;
    const s = await openSlip({ lang, answer: (m, path, b, n) => (paid && path === "/v1/engine/invoices" ? listed("paid", "EXECUTED", { total: "120.00", alone_limit: small }) : agent({ invoice_status: "waiting_cfo", transfer_status: "SENT", error: null }, "waiting_cfo", "EXECUTED")!(m, path, b, n)) });
    await s.press(W.startGo); saysOpen(s, W);
    const sent = sends(s); await s.press(W.checkAgain); saysOpen(s, W); expect(sends(s)).toBe(sent);
    paid = true; await s.press(W.checkAgain); expect(s.at()).toBe("paid"); expect(s.text()).toContain(W.aloneHead); expect(sends(s)).toBe(sent);
  });
  it("its payout failed for good: nothing was paid, never 'Paid by itself'", async () => {
    const s = await openSlip({ answer: agent({ invoice_status: "waiting_cfo", transfer_status: "FAILED", error: null }, "waiting_cfo", "FAILED") }); await s.press(K.startGo);
    expect(s.text()).toContain(K.failedForGood); expect(s.text()).toContain(K.notYetHead); expect(s.text()).not.toContain(K.aloneHead); expect(s.text()).not.toMatch(/€120\.00 was paid/); expect(sends(s)).toBe(1);
  });
  it("the engine gave the invoice back: not paid, and it can be made again", async () => {
    const s = await openSlip({ answer: agent({ invoice_status: "ready", transfer_status: null, error: "the stop is on" }, "ready", null) }); await s.press(K.startGo);
    expect(s.text()).toContain(K.freed); expect(s.label()).toBe(K.makeAgain); expect(s.text()).not.toContain(K.aloneHead);
  });
  it("a receipt whose invoice the engine has given back since: said so on a reload, and nothing is paid before a press", async () => {
    const s = await openSlip({ state: { ...kept, cred: null, proposal: { ...kept.proposal, alone: true }, slip: { at: "paid", inv } }, answer: (_m, path) => (path === "/v1/engine/invoices" ? listed("ready", null, { total: "120.00", alone_limit: small }) : undefined) });
    expect(s.text()).toContain(K.freed); expect(s.text()).not.toContain(K.aloneHead); expect(s.label()).toBe(K.makeAgain); expect(sends(s)).toBe(0);
  });
  it("sent, then failed at the bank or returned: a person looks first, and no button makes it again", async () => {
    const s = await openSlip({ state: { ...kept, cred: null, proposal: { ...kept.proposal, alone: true }, slip: { at: "paid", inv } }, answer: (_m, path) => (path === "/v1/engine/invoices" ? listed("needs_review", "EXECUTED") : undefined) });
    expect(s.text()).toContain(K.bankBack); expect(s.text()).not.toContain(K.aloneHead); expect(s.text()).not.toContain(K.makeAgain); expect(sends(s)).toBe(0);
  });
});

describe("the signed payment", () => {
  const pay = (answer: object, status: string, st: string | null): SlipRun["answer"] => { let sent = false; return (_m, path) => { if (path.endsWith("/P-1/pay")) { sent = true; return ok(answer); } return sent && path === "/v1/engine/invoices" ? listed(status, st) : undefined; }; };
  it.each([["paid", { invoice_status: "waiting_cfo", transfer_status: "SENT", error: null }], ["paid_once", null], ["failed", { invoice_status: "waiting_cfo", transfer_status: "SUBMITTING", error: "no answer" }]] as const)("the pay route says %s and the invoice is not paid: not known yet", async (outcome, settled) => {
    const s = await toCent({ answer: pay({ outcome, transfers_before: 0, transfers_after: 1, settled }, "waiting_cfo", outcome === "failed" ? "FAILED" : "EXECUTED") }); await s.press(/^Skip this/); saysOpen(s);
  });
  it.each(["FAILED", "EXECUTING", "EXECUTED"])("'expired' while its payment is %s: never 'nothing was paid', in the page and after a reload", async (st) => {
    const answer = pay({ outcome: "expired" }, "waiting_cfo", st);
    const s = await toCent({ answer }); await s.press(/^Skip this/); saysOpen(s);
    const t = await toCent({ answer: pay({ outcome: "expired" }, "waiting_cfo", st) }); await t.press(K.centGo); saysOpen(t);
    const r = await openSlip({ passkey: true, state: { ...kept, slip: { at: "expired", inv } }, answer: (_m, path) => (path === "/v1/engine/invoices" ? listed("waiting_cfo", st) : undefined) }); saysOpen(r);
  });
  it("'expired' and the invoice cannot be read: not known yet", async () => {
    let sent = false; const s = await toCent({ answer: (_m, path) => { if (path.endsWith("/P-1/pay")) { sent = true; return ok({ outcome: "expired" }); } return sent && path === "/v1/engine/invoices" ? null : undefined; } });
    await s.press(/^Skip this/); saysOpen(s); expect(s.text()).toContain(K.noAnswer);
  });
  it("'expired' before anything ran is still said so, with a way to make it again", async () => {
    const s = await toCent({ answer: pay({ outcome: "expired" }, "waiting_cfo", "APPROVED") }); await s.press(/^Skip this/);
    expect(s.at()).toBe("expired"); expect(s.text()).toContain(K.expired); expect(s.label()).toBe(K.makeAgain);
  });
  it("the changed cent is refused while the payment itself is under way, or paid: never 'nothing was paid'", async () => {
    const refused = { outcome: "refused", signed_sha256: SHA, sent_sha256: "b4".repeat(32), transfers_before: 1, transfers_after: 1 };
    const s = await toCent({ answer: pay(refused, "waiting_cfo", "EXECUTING") }); await s.press(K.centGo); saysOpen(s);
    const t = await toCent({ answer: pay(refused, "paid", "EXECUTED") }); await t.press(K.centGo); expect(t.at()).toBe("paid"); expect(t.text()).toContain(K.factCent); expect(t.text()).not.toContain("Nothing was paid");
  });
  it("a try again that gets no answer forgets the failure before it", async () => {
    const s = await openSlip({ passkey: true, state: { ...kept, settled: { invoice_status: "waiting_cfo", transfer_status: null, error: "x" }, slip: { at: "paying", inv } }, answer: (_m, path) => (path.endsWith("/retry") ? null : path === "/v1/engine/invoices" ? listed("waiting_cfo", "FAILED") : undefined) });
    saysOpen(s); expect(sends(s)).toBe(0); await s.press(K.askBank); expect(sends(s)).toBe(1); expect(s.S.settled).toBeNull(); saysOpen(s);
  });
  it("the books open only for a paid invoice", async () => {
    const state = { ...kept, screen: "books", settled: { invoice_status: "waiting_cfo", transfer_status: "SENT", error: null }, slip: { at: "paid", inv } };
    const s = await openSlip({ passkey: true, state, answer: (_m, path) => (path === "/v1/engine/invoices" ? listed("waiting_cfo", "EXECUTED") : undefined) });
    saysOpen(s); expect(s.text()).not.toContain(DONE);
    const t = await openSlip({ passkey: true, state: { ...state, settled: { invoice_status: "paid", transfer_status: "PAID", fed: true, error: null } }, answer: (_m, path) => (path === "/v1/engine/invoices" ? listed("paid", "EXECUTED") : undefined) }); expect(t.text()).toContain(DONE);
  });
});

describe.each(["en", "nl"] as const)("%s: the books behind the receipt", (lang) => {
  const W = SLIP_COPY[lang], late = { invoice_status: "paid", transfer_status: "PAID", fed: true, error: "the archive: no answer" };
  const FALSE = ["Not everything went through", "Try the payment again", "othing was paid", "No payment for this invoice", W.nothingPaid];
  const saysPaid = (s: Page) => { expect(s.S.screen).toBe("books"); expect(s.text()).toMatch(/^.*Paid\./s); expect(s.text(), "a step after the payment failed").not.toContain(DONE); for (const w of FALSE) expect(s.text()).not.toContain(w); };
  const engine = (status: string, st: string): SlipRun["answer"] => (_m, path) => (path === "/v1/engine/invoices" ? listed(status, st) : path.endsWith("/retry") ? { status: 409, json: { error: "P-1 is EXECUTED: there is nothing to try again; nothing was paid" } } : /^\/v1\/(payments|transactions|ledger\/entries)/.test(path) ? ok({ items: [] }) : path.endsWith("/vault") ? ok({ files: [] }) : undefined);
  it("paid, and a later step failed: 'See the books' says paid, offers no second payment and sends nothing", async () => {
    const s = await openSlip({ lang, passkey: true, state: { ...kept, settled: late, slip: { at: "paid", inv } }, answer: engine("paid", "EXECUTED") });
    expect(s.at()).toBe("paid"); await s.press(W.books); saysPaid(s); expect(sends(s)).toBe(0); expect(s.one("paidstamp")!.classList.contains("partly"), "the strip does not tick Booked").toBe(true);
  });
  it.each([["this page's visit", { slip: { at: "paid", inv } }], ["a visit of the page before it", {}]] as const)("and after a reload on the books, %s", async (_w, over) => {
    const s = await openSlip({ lang, passkey: true, state: { ...kept, screen: "books", settled: late, ...over }, answer: engine("paid", "EXECUTED") }); saysPaid(s); expect(sends(s)).toBe(0);
    const t = await openSlip({ lang, passkey: true, state: { ...kept, screen: "books", settled: { ...late, invoice_status: "waiting_cfo" }, ...over }, answer: engine("waiting_cfo", "FAILED") }); saysOpen(t, W); expect(sends(t)).toBe(0);
  });
});

describe.each(["en", "nl"] as const)("%s: the answer to the extra cent was lost, and the payment was made elsewhere", (lang) => {
  const W = SLIP_COPY[lang], sign = lang === "en" ? /^Sign / : /^Teken /;
  const after = (status: string, st: string, wait = false): SlipRun["answer"] => { let sent = false; return (_m, path) => { if (path.endsWith("/P-1/pay")) { sent = true; return wait ? new Promise(() => undefined) : null; } return sent && path === "/v1/engine/invoices" ? listed(status, st) : undefined; }; };
  const signed = async (answer: SlipRun["answer"]) => { const s = await openSlip({ lang, answer }); await s.press(W.startGo); await s.press(W.make); await s.press(sign); await s.press(W.centGo); return s; };
  const noVerdict = (s: Page) => { expect(s.text()).toContain(W.centLost); for (const w of [W.stop, W.factCent, W.refusedHead]) expect(s.text()).not.toContain(w); };
  const reload = (s: Page, status: string, st: string) => openSlip({ lang, passkey: true, state: { ...kept, slip: s.S.slip }, answer: (_m, path) => (path === "/v1/engine/invoices" ? listed(status, st) : undefined) });
  it("paid since: the receipt, that the cent's answer is not known, and no alarm, also after two reloads", async () => {
    const s = await signed(after("paid", "EXECUTED")); expect(s.at()).toBe("paid"); expect(s.text()).toContain(W.paidHead); noVerdict(s); expect(sends(s)).toBe(2);
    const t = await reload(s, "paid", "EXECUTED"); expect(t.at()).toBe("paid"); noVerdict(t); const u = await reload(t, "paid", "EXECUTED"); expect(u.at()).toBe("paid"); noVerdict(u);
  });
  it("reloaded before the answer: the same", async () => {
    const s = await signed(after("paid", "EXECUTED", true)), t = await reload(s, "paid", "EXECUTED"); expect(t.at()).toBe("paid"); noVerdict(t);
    const o = await reload(s, "waiting_cfo", "EXECUTING"); saysOpen(o, W); noVerdict(o);
  });
  it("under way: not known yet, for the payment and for the cent", async () => { const s = await signed(after("waiting_cfo", "EXECUTING")); saysOpen(s, W); noVerdict(s); });
});

describe("the two keys", () => {
  const paid = (signatures: string[]): SlipRun["answer"] => (_m, path) => (path.endsWith("/P-1/pay") ? ok({ outcome: "paid", transfers_before: 0, transfers_after: 1, settled: { invoice_status: "paid", transfer_status: "PAID", error: null } })
    : path === "/v1/engine/proposals/P-1" ? ok({ proposal: proposal({ status: "EXECUTED", signed_note: { signatures, currency: "EUR", amount: "1850.00", payee: "Bergtex Textil GmbH", invoice_no: "BTX-2026-21", signed_at: "2026-12-24T10:00:00Z" } }) }) : undefined);
  it.each(["en", "nl"] as const)("%s: the list says both keys signed, only when the payment's record names both", async (lang) => {
    const W = SLIP_COPY[lang], run = async (signatures: string[]) => { const s = await openSlip({ lang, passkey: true, answer: paid(signatures) }); await s.press(W.startGo); await s.press(lang === "en" ? /^Sign / : /^Teken /); await s.press(lang === "en" ? /^Skip this/ : /^Sla dit over/); expect(s.at()).toBe("paid"); return textOf(s.one("sl-facts")); };
    expect(await run(["passkey", "post_quantum"])).toContain(W.factBoth); expect(await run(["passkey"])).not.toContain(W.factBoth);
  });
  it("after the key was added, only invoice payments are said to need both", () => {
    expect(SLIP_COPY.en.secondDone).toBe("Added (ML-DSA-87). Invoice payments you sign in this test company now need both keys.");
    expect(SLIP_COPY.nl.secondDone).toBe("Toegevoegd (ML-DSA-87). Voor factuurbetalingen die je in dit testbedrijf tekent, zijn nu beide sleutels nodig.");
    expect(SLIP_COPY.en.secondLine).toContain("invoice payments"); expect(SLIP_COPY.nl.secondLine).toContain("factuurbetalingen");
  });
});

describe("the button that signs says what it signs, to who cannot see the slip", () => {
  const at = async (lang: "en" | "nl", items: object[]) => {
    const s = await openSlip({ lang, passkey: true, answer: (_m, path) => (path === "/v1/engine/suppliers" ? ok({ items }) : undefined) });
    await s.press(SLIP_COPY[lang].startGo); expect(s.at()).toBe("sign");
    const p = s.all().find((e) => e.id === "sl-says")!;
    expect(s.buttons()[0]!.getAttribute("aria-describedby")).toBe("sl-says"); expect(p.hidden).toBe(true);
    return textOf(p);
  };
  const file = (iban: string) => ({ key: "k", name: "Bergtex Textil GmbH", iban });
  it("the payee, the amount in words, the account on file whole, and that it is test money", async () => {
    const en = await at("en", [file("DE89 3704 0044 0532 0130 00")]);
    for (const part of ["You pay 1,850 euros.", "To Bergtex Textil GmbH.", "The account ends in 3 0 0 0.", "D E 8 9, 3 7 0 4, 0 0 4 4, 0 5 3 2, 0 1 3 0, 0 0.", "This is test money. No real money moves."]) expect(en).toContain(part);
    const nl = await at("nl", [file("DE89 3704 0044 0532 0130 00")]);
    for (const part of ["Je betaalt 1850 euro.", "Aan Bergtex Textil GmbH.", "De rekening eindigt op 3 0 0 0.", "Dit is testgeld."]) expect(nl).toContain(part);
  });
  it("never an account on file that is not the signed one, nor one that could not be read", async () => {
    for (const items of [[file("DE02 1203 0000 0000 2020 51")], []]) {
      const said = await at("en", items);
      expect(said).toContain("The account ends in 3 0 0 0."); expect(said).not.toMatch(/On file|2 0 5 1|2 0 2 0/);
    }
  });
});
