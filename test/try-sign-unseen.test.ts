// Nobody signs what a page does not show (22 Dec 2026), on the two demos of the public try-out that sign: /try/full's
// approval and the negotiation. Each page's own script runs over the engine's answer: the amount and the payee in view,
// then the button; without one of them, or without the terms, nothing asks for a passkey.
import { describe, expect, it } from "vitest";
import { negotiatePage } from "../cloud/src/try/negotiatePage.js";
import { APPROVE } from "../cloud/src/tryCopy.js";
import { tryPage } from "../cloud/src/tryPage.js";
import { textOf, type FakeElement } from "./support/fakeDom.js";
import { runPage } from "./support/pageScript.js";

const ORIGIN = "https://try.example.invalid", RPID = "try.example.invalid", UNSEEN = "This page cannot show the amount and who is paid, so there is no button to sign. Nothing is paid.";
const terms = { kind: "invoice_payment", proposal_id: "P-1", amount: "1850.00", currency: "EUR", beneficiary_name: "Bergtex GmbH", iban_last4: "3000", bic: "COBADEFFXXX", invoice_no: "BTX-1 · Bergtex GmbH", expires_at: "2099-01-01T00:00:00Z" };
const facts = [["Amount", "EUR 1,850.00"], ["Payee", "Bergtex GmbH, IBAN …3000"], ["Invoice", "BTX-1"]];
const proposal = (over: object = {}) => ({ id: "P-1", kind: "invoice_payment", status: "PENDING_APPROVAL", terms_sha256: "a3".repeat(32), challenge: "AAAA", facts, warnings: [], ...over });
/** An answer without the amount, the payee, or both. */
const BLANK: [string, unknown][] = [["no facts", []], ["facts absent", undefined], ["no payee", facts.slice(0, 1)], ["an empty payee", [facts[0], ["Payee", " "]]], ["no amount", [["Amount", ""], facts[1]]]];
const settle = async () => { for (let n = 0; n < 40; n++) await new Promise((r) => setTimeout(r, 0)); };
const session = JSON.stringify({ tenant: "t", session: "test", expires_at: "2099-01-01T00:00:00Z" });

describe("/try/full: the approval", () => {
  const draw = async (p: object, o: { terms?: number } = {}) => {
    const asked: string[] = [], ask = (what: string) => () => { asked.push(what); return new Promise(() => undefined); }, read = { status: o.terms ?? 200 };
    const page = runPage<{ draw(box: FakeElement, arg: object): void; box: FakeElement }>(tryPage("n", { origin: ORIGIN, rpId: RPID }), "(S.session='test',S.expires_at='2099-01-01T00:00:00Z',S.screen='approve',{draw:(b,a)=>SCREENS.approve.draw(b,a),box:el('div','')})", {
      origin: ORIGIN, meta: "purser-try", credentials: { get: ask("get"), create: ask("create") },
      answer: (_m, path) => (path === "/v1/engine" ? { status: 200, json: { passkey: { credential_id: "AAAA" } } } : path.endsWith("/terms") ? { status: read.status, json: read.status === 200 ? { terms } : { error: "no" } } : path === "/v1/engine/suppliers" ? { status: 200, json: { items: [] } } : undefined),
    });
    page.draw(page.box, { invoice: { id: "AP-1", status: "waiting_cfo", proposal: p } });
    await settle();
    const main = () => page.box.descendants().find((e) => e.tagName === "button" && e.classList.contains("big"))!;
    return { text: () => textOf(page.box), main, asked, read };
  };

  it("shows the amount and the payee, and then the button that signs", async () => {
    const s = await draw(proposal());
    for (const x of ["EUR 1,850.00", "Bergtex GmbH"]) expect(s.text()).toContain(x);
    expect(s.main()).toMatchObject({ hidden: false, disabled: false });
    expect(textOf(s.main())).toMatch(/^Approve EUR 1,850\.00 with /);
    void s.main().click();
    await settle();
    expect(s.asked).toEqual(["get"]);
  });

  it.each(BLANK)("%s: no button, the sentence, and a press asks for no passkey", async (_what, f) => {
    const s = await draw(proposal({ facts: f }));
    expect(s.main().hidden).toBe(true);
    expect(s.text()).toContain(UNSEEN);
    await s.main().click();
    expect(s.asked).toEqual([]);
  });

  it("the terms not read: nothing to sign; Try again reads them, and then the button is there", async () => {
    const s = await draw(proposal(), { terms: 503 });
    expect(s.text()).toContain(APPROVE.noTerms);
    expect(textOf(s.main())).toBe(APPROVE.again);
    await s.main().click();
    await settle();
    expect(s.asked).toEqual([]);
    expect(s.text()).toContain(APPROVE.noTerms);
    s.read.status = 200;
    await s.main().click();
    await settle();
    expect(s.text()).not.toContain(APPROVE.noTerms);
    expect(textOf(s.main())).toMatch(/^Approve EUR 1,850\.00 with /);
    expect(s.asked).toEqual([]);
  });
});

describe("the negotiation: the agreed deal", () => {
  const press = async (p: object) => {
    const asked: string[] = [], ask = (what: string) => () => { asked.push(what); return new Promise(() => undefined); };
    const page = runPage<{ sign(go: FakeElement): Promise<void>; go: FakeElement; out: FakeElement }>(negotiatePage("n", { rpId: RPID, verify: "/verify" }), "(S={session:'test',expires_at:'2099-01-01T00:00:00Z'},N={sha256:'x',compose:{invoice_no:'N-1'},turns:[]},{sign,go:el('button',''),out:$('out')})", {
      origin: ORIGIN, stored: { "purser.negotiate": session }, credentials: { get: ask("get"), create: ask("create") },
      answer: (_m, path) => (path === "/v1/try/negotiate/agreed" ? { status: 200, json: { invoice: { id: "AP-1" } } } : path.endsWith("/pay") ? { status: 200, json: { proposal: p } } : path === "/v1/engine" ? { status: 200, json: { passkey: { credential_id: "AAAA" } } } : undefined),
    });
    await page.sign(page.go);
    return { page, asked };
  };

  it("shows what it pays first; only the next press asks for the passkey", async () => {
    const { page, asked } = await press(proposal());
    expect(page.go).toMatchObject({ hidden: false, disabled: false });
    expect(asked).toEqual([]);
    void page.sign(page.go);
    await settle();
    expect(asked).toEqual(["get"]);
  });

  it.each(BLANK)("%s: no button, the sentence, and no passkey is asked for", async (_what, f) => {
    const { page, asked } = await press(proposal({ facts: f }));
    expect(page.go.hidden).toBe(true);
    expect(textOf(page.out)).toBe(UNSEEN);
    expect(asked).toEqual([]);
  });
});
