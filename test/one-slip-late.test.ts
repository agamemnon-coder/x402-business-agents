// An answer that comes back after the visitor went on to another invoice (/try/full, cloud/src/try/oneSlip.ts). The slip,
// the payment behind it and what the passkey signs are always one and the same: what stands on the screen. A review found
// (24 Dec 2026) that a slow "make this payment ready" put the older payment behind the newer slip: the button read
// "Sign €950.00" and the passkey signed €1,850.00.
import { describe, expect, it } from "vitest";
import { SLIP_COPY } from "../cloud/src/try/oneSlipCopy.js";
import type { PageAnswer } from "./support/pageScript.js";
import { facts, invoice, openSlip, proposal, SENT, SHA, terms } from "./support/slipPage.js";

const ok = (json: unknown) => ({ status: 200, json }), SHA2 = "c5".repeat(32);
const small = { amount: "500.00", currency: "EUR", within: true };
const suppliers = { items: [{ key: "n", name: "Nordlys AS", iban: "NO9386011117947" }] };
type Page = Awaited<ReturnType<typeof openSlip>>;

/** Two invoices in one company: the sample (AP-2, P-1, €1,850.00) and the visitor's own (AP-3, P-2). The first call to `slow` waits. */
async function company(lang: "en" | "nl", o: { slow: string; own: string; alone?: boolean; lost?: boolean }) {
  const sample = { ...invoice() } as Record<string, unknown>, mine = { ...invoice({ id: "AP-3", vendor: "Nordlys AS", invoice_no: "INV-7", total: o.own, ...(o.alone ? { alone_limit: small } : {}) }) } as Record<string, unknown>;
  const p2 = (over: object = {}) => proposal({ id: "P-2", terms_sha256: SHA2, challenge: "BBBB", facts: [["Amount", `EUR ${o.own}`], ["Payee", "Nordlys AS, IBAN …7947"], ["Invoice", "INV-7"]], ...over });
  const filed = new Set<string>(), signedAs: unknown[] = []; let free = () => undefined as void, held = false; const wait = new Promise<void>((r) => { free = r; });
  const answer = (_m: string, path: string): PageAnswer | undefined => {
    if (path === "/v1/engine/suppliers") return ok(suppliers);
    if (path === "/v1/engine/samples/clean") { filed.add("AP-2"); return ok({ kind: "invoice", invoice: sample }); }
    if (path === "/v1/engine/compose") { filed.add("AP-3"); return ok({ kind: "invoice", invoice: mine }); }
    if (path === "/v1/engine/invoices") return ok({ items: [sample, mine].filter((i) => filed.has(i.id as string)) });
    if (path === "/v1/engine/invoices/AP-2/pay") { Object.assign(sample, { status: "waiting_cfo", payable: false, proposal: proposal({ status: (sample.proposal as { status?: string } | undefined)?.status ?? "PENDING_APPROVAL" }) }); return ok({ proposal: sample.proposal }); }
    if (path === "/v1/engine/invoices/AP-3/pay") {
      if (o.alone) { Object.assign(mine, { status: "paid", payable: false, status_words: "Paid", proposal: p2({ status: "EXECUTED" }) }); return ok({ proposal: mine.proposal, alone: small, settled: { invoice_status: "paid", transfer_status: "PAID", fed: true, error: null } }); }
      Object.assign(mine, { status: "waiting_cfo", payable: false, proposal: p2() }); return ok({ proposal: p2() }); }
    if (path === "/v1/engine/proposals/P-2/terms") return ok({ proposal_id: "P-2", terms_sha256: SHA2, terms: { ...terms, proposal_id: "P-2", amount: o.own, beneficiary_name: "Nordlys AS", iban_last4: "7947", invoice_no: "INV-7 · Nordlys AS" } });
    if (path.endsWith("/P-2/approve")) return o.alone ? { status: 409, json: { error: "it is paid" } } : ok({ status: "approved" });
    if (path.endsWith("/P-1/approve")) { sample.proposal = proposal({ status: "APPROVED" }); return ok({ status: "approved" }); }
    return undefined;
  };
  const s = await openSlip({ lang, passkey: true, answer: (m, path, body) => {
    if (path.endsWith("/approve")) signedAs.push([path.split("/").at(-2), body!.terms_sha256]);
    const a = answer(m, path); // the engine does its work when it is asked; only its answer is slow, or lost
    if (path === o.slow && !held) { held = true; return wait.then((): PageAnswer => (o.lost ? { status: 0, json: null } : a!)).then((x) => { if (o.lost) throw new Error("no connection"); return x; }); }
    return a;
  } });
  return { s, signedAs, sample, mine, late: async () => { free(); await s.settle(); } };
}
/** Own details, filled in and sent. */
async function ownInvoice(s: Page, W: (typeof SLIP_COPY)["en"], amount: string) {
  await s.press(W.startOwn); const f = (id: string) => s.all().find((e) => e.id === id)!; f("o-sup").value = "n"; f("o-no").value = "INV-7"; f("o-amt").value = amount;
  f("o-form").dispatch("submit"); await s.settle();
}
const sign = (lang: "en" | "nl", what: string) => new RegExp(`^${lang === "en" ? "Sign €" : "Teken €\\s"}${what}`);
const PAY1 = "/v1/engine/invoices/AP-2/pay", PAY2 = "/v1/engine/invoices/AP-3/pay";

describe.each(["en", "nl"] as const)("%s: what the passkey signs is what stands on the slip", (lang) => {
  const W = SLIP_COPY[lang], EUR950 = lang === "en" ? "950\\.00" : "950,00", EUR1850 = lang === "en" ? "1,850\\.00" : "1\\.850,00";
  it.each([["slow", false], ["lost", true]] as const)("the older payment's answer is %s: the newer one is signed, with its own hash", async (_w, lost) => {
    const { s, signedAs, late } = await company(lang, { slow: PAY1, own: "950.00", lost });
    await s.press(W.startGo); expect(s.at()).toBe("read");
    await s.pop("start"); await ownInvoice(s, W, "950.00"); expect(s.at()).toBe("sign"); expect(s.label()).toMatch(sign(lang, EUR950));
    await late(); expect(s.at()).toBe("sign"); expect((s.S.proposal as { id: string }).id).toBe("P-2");
    await s.press(sign(lang, EUR950)); expect(s.prompts).toEqual(["sign"]); expect(signedAs).toEqual([["P-2", SHA2]]); expect(s.at()).toBe("cent"); expect(s.seal().sha).toBe(SHA2);
  });
  it("the older one's terms arrive last: the newer slip keeps its own", async () => {
    const { s, signedAs, late } = await company(lang, { slow: "/v1/engine/proposals/P-1/terms", own: "950.00" });
    await s.press(W.startGo); await s.pop("start"); await ownInvoice(s, W, "950.00"); await late();
    await s.press(sign(lang, EUR950)); expect(signedAs).toEqual([["P-2", SHA2]]); expect(s.at()).toBe("cent"); await s.press(W.centGo); expect(s.calls.at(-1)!.path).not.toContain("P-1");
  });
  it("a small invoice the agent paid alone answers late: no 'paid' on the invoice that waits for a signature", async () => {
    const { s, signedAs, late, sample } = await company(lang, { slow: PAY2, own: "120.00", alone: true });
    await ownInvoice(s, W, "120,00"); expect(s.at()).toBe("read"); await s.pop("start"); await s.press(W.startGo); expect(s.at()).toBe("sign");
    await late(); expect(s.at()).toBe("sign"); expect((s.S.proposal as { id: string }).id).toBe("P-1"); expect(s.S.settled).toBeNull();
    await s.press(sign(lang, EUR1850)); expect(signedAs).toEqual([["P-1", SHA]]); expect(s.at()).toBe("cent"); expect(s.text()).not.toContain(W.aloneHead); expect(sample.status).toBe("waiting_cfo");
  });
  it("the same payment answers late: the accepted signature stays, and the cent can still be tried", async () => {
    const { s, late } = await company(lang, { slow: PAY1, own: "950.00" });
    await s.press(W.startGo); await s.pop("start"); await s.press(W.startGo); expect(s.at()).toBe("sign"); await s.press(sign(lang, EUR1850)); expect(s.at()).toBe("cent");
    await late(); expect(s.S.cred).toBeTruthy(); await s.press(W.centGo); expect(s.paySent()).toEqual(["1850.01"]);
  });
});

describe("two locks behind it, whatever writes the wrong payment", () => {
  const K = SLIP_COPY.en, other = { id: "P-9", challenge: "ZZZZ", terms_sha256: SENT, invoice: "AP-9", alone: false, facts, kind: "invoice_payment" };
  it.each([["another payment", other], ["another hash", { terms_sha256: SENT }], ["another challenge", { challenge: "ZZZZ" }], ["no payment", null]] as const)("%s behind the slip: no prompt opens and nothing is approved; the slip is drawn again from the engine", async (_w, over) => {
    const s = await openSlip({ passkey: true }); await s.press(K.startGo); expect(s.at()).toBe("sign");
    s.S.proposal = over && { ...(s.S.proposal as object), ...over }; await s.press(/^Sign €1,850\.00/);
    expect(s.prompts).toEqual([]); expect(s.calls.some((c) => c.path.endsWith("/approve"))).toBe(false); expect(s.at()).toBe("sign"); expect(s.text()).not.toContain("NaN");
    await s.press(/^Sign €1,850\.00/); expect(s.calls.filter((c) => c.path.endsWith("/approve")).map((c) => [c.path, c.body!.terms_sha256])).toEqual([["/v1/engine/proposals/P-1/approve", SHA]]); expect(s.at()).toBe("cent");
  });
  it("the receipt is drawn only for the slip's own invoice: another one that was paid is never written under it", async () => {
    // P-9 paid another invoice, AP-9, and stands behind the slip of AP-2, which is signed and not paid.
    const nine = invoice({ id: "AP-9", total: "120.00", status: "paid", payable: false, proposal: proposal({ id: "P-9", status: "EXECUTED" }) }), waits = invoice({ status: "waiting_cfo", payable: false, proposal: proposal({ status: "APPROVED" }) }); let signed = false;
    const s = await openSlip({ passkey: true, answer: (_m, path) => { if (path.endsWith("/approve")) signed = true; return signed && path === "/v1/engine/invoices" ? ok({ items: [nine, waits] }) : path.endsWith("/P-9/pay") ? ok({ outcome: "refused", signed_sha256: SHA, sent_sha256: SENT, transfers_before: 1, transfers_after: 1 }) : undefined; } });
    await s.press(K.startGo); await s.press(/^Sign /); expect(s.at()).toBe("cent"); s.S.proposal = { ...other }; await s.press(K.centGo);
    expect(s.at()).not.toBe("paid"); expect(s.text()).not.toContain(K.paidHead); expect(s.text()).not.toMatch(/was paid/); expect((s.S.proposal as { id: string }).id).toBe("P-1");
  });
});
