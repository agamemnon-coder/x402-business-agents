// Nobody signs what a page does not show (22 Dec 2026), on the two demos of the public try-out that sign: /try/full's
// approval and the negotiation. Each page's own script runs over the engine's answer: the amount and the payee in view,
// then the button; without one of them, or without the terms, nothing asks for a passkey. And "Try to change it" never
// shows a changed payment while the passkey is asked for the approved one.
import { describe, expect, it } from "vitest";
import { negotiatePage } from "../cloud/src/try/negotiatePage.js";
import { APPROVE, PAY, TAMPER } from "../cloud/src/tryCopy.js";
import { tryPage } from "../cloud/src/tryPage.js";
import { textOf, type FakeElement } from "./support/fakeDom.js";
import { runPage } from "./support/pageScript.js";
import { openSlip, proposal as slipProposal } from "./support/slipPage.js";
import { SLIP_COPY } from "../cloud/src/try/oneSlipCopy.js";

const ORIGIN = "https://try.example.invalid", RPID = "try.example.invalid", UNSEEN = "This page cannot show the amount and who is paid, so there is no button to sign. Nothing is paid.";
const terms = { kind: "invoice_payment", proposal_id: "P-1", amount: "1850.00", currency: "EUR", beneficiary_name: "Bergtex GmbH", iban_last4: "3000", bic: "COBADEFFXXX", invoice_no: "BTX-1 · Bergtex GmbH", expires_at: "2099-01-01T00:00:00Z" };
const facts = [["Amount", "EUR 1,850.00"], ["Payee", "Bergtex GmbH, IBAN …3000"], ["Invoice", "BTX-1"]];
const proposal = (over: object = {}) => ({ id: "P-1", kind: "invoice_payment", status: "PENDING_APPROVAL", terms_sha256: "a3".repeat(32), challenge: "AAAA", facts, warnings: [], ...over });
/** An answer without the amount, the payee, or both. */
const BLANK: [string, unknown][] = [["no facts", []], ["facts absent", undefined], ["no payee", facts.slice(0, 1)], ["an empty payee", [facts[0], ["Payee", " "]]], ["no amount", [["Amount", ""], facts[1]]],
  ["a payee that is null", [facts[0], ["Payee", null]]], ["a payee row without a value", [facts[0], ["Payee"]]], ["an amount that is a number", [["Amount", 1850], facts[1]]], ["a second row that is no row", [facts[0], null]]];
const settle = async () => { for (let n = 0; n < 40; n++) await new Promise((r) => setTimeout(r, 0)); };
const session = JSON.stringify({ tenant: "t", session: "test", expires_at: "2099-01-01T00:00:00Z" });

/** /try/full's approval of this proposal, drawn by the page. */
const draw = async (p: object, o: { terms?: number; body?: object } = {}) => {
  const asked: string[] = [], ask = (what: string) => () => { asked.push(what); return new Promise(() => undefined); }, read = { status: o.terms ?? 200 };
  const page = runPage<{ draw(box: FakeElement, arg: object): void; box: FakeElement }>(tryPage("n", { origin: ORIGIN, rpId: RPID }), "(S.session='test',S.expires_at='2099-01-01T00:00:00Z',S.screen='approve',{draw:(b,a)=>SCREENS.approve.draw(b,a),box:el('div','')})", {
    origin: ORIGIN, meta: "purser-try", credentials: { get: ask("get"), create: ask("create") },
    answer: (_m, path) => (path === "/v1/engine" ? { status: 200, json: { passkey: { credential_id: "AAAA" } } } : path.endsWith("/terms") ? { status: read.status, json: read.status === 200 ? { terms_sha256: "a3".repeat(32), terms, ...o.body } : { error: "no" } } : path === "/v1/engine/suppliers" ? { status: 200, json: { items: [] } } : undefined),
  });
  page.draw(page.box, { invoice: { id: "AP-1", status: "waiting_cfo", proposal: p } });
  await settle();
  const main = () => page.box.descendants().find((e) => e.tagName === "button" && e.classList.contains("big"))!;
  return { text: () => textOf(page.box), main, asked, read };
};

describe("/try/full: the approval", () => {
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

describe("/try/full: the terms that are there but cannot be read", () => {
  it.each([["empty", { terms: {} }], ["without a payee", { terms: { ...terms, beneficiary_name: null } }], ["another payment's", { terms_sha256: "c5".repeat(32) }]])("%s: nothing to sign", async (_what, body) => {
    const s = await draw(proposal(), { body });
    expect(s.text()).toContain(APPROVE.noTerms);
    expect(textOf(s.main())).toBe(APPROVE.again);
    expect(s.asked).toEqual([]);
  });
});

describe("/try/full, the one slip (24 Dec 2026): the same rule on its own sign screen", () => {
  const K = SLIP_COPY.en;
  const open = async (over: { proposal?: object; terms?: { status: number; json: unknown } }) => {
    const s = await openSlip({ passkey: true, answer: (m, path) => (path.endsWith("/AP-2/pay") ? { status: 200, json: { proposal: slipProposal(over.proposal) } } : m === "GET" && path.endsWith("/terms") ? over.terms : undefined) });
    await s.press(K.startGo);
    return s;
  };
  it("shows the amount and the payee, and then the button that signs", async () => {
    const s = await open({});
    for (const x of ["€1,850.00", "Bergtex Textil GmbH"]) expect(s.text()).toContain(x);
    expect(s.label()).toMatch(/^Sign €1,850\.00 with /);
    await s.press(/^Sign /); expect(s.prompts).toEqual(["sign"]);
  });
  it.each(BLANK)("%s: no button, the sentence, and no passkey is asked", async (_what, f) => {
    const s = await open({ proposal: { facts: f } });
    expect(s.at()).toBe("sign"); expect(s.buttons()).toEqual([]); expect(s.text()).toContain(UNSEEN); expect(s.prompts).toEqual([]); expect(s.seal().state).toBe("waiting");
  });
  it.each([["not read", { status: 503, json: { error: "no" } }], ["empty", { status: 200, json: { terms_sha256: "a3".repeat(32), terms: {} } }], ["another payment's", { status: 200, json: { terms_sha256: "c5".repeat(32), terms } }]])("terms %s: nothing to sign, only Try again", async (_what, answer) => {
    const s = await open({ terms: answer });
    expect(s.text()).toContain(K.noTerms); expect(s.label()).toBe(K.again); expect(s.prompts).toEqual([]);
  });
});

describe("/try/full: Try to change it, with no signature kept (a reload, or a payment opened as already paid)", () => {
  const FIELDS = { "p-amt": "1850.00", "p-cur": "EUR", "p-payee": "Bergtex GmbH", "p-acct": "3000", "p-bic": "COBADEFFXXX", "p-no": terms.invoice_no }, SHA = "a3".repeat(32);
  const open = async (o: { cred?: object; answer?: object; sign?: "refuse" } = {}) => {
    const sent: { terms: Record<string, string> }[] = [], prompts: { challenge: string; shown: Record<string, string>; locked: boolean; text: string }[] = [], bytes = new Uint8Array([1]).buffer;
    const page = runPage<{ box: FakeElement; draw(): void }>(tryPage("n", { origin: ORIGIN, rpId: RPID }), `(S.session='test',S.expires_at='2099-01-01T00:00:00Z',S.screen='pay',S.cred=${JSON.stringify(o.cred ?? null)},S.proposal={id:'P-1',challenge:'AAAA',terms_sha256:'${SHA}',invoice:'AP-1'},(()=>{const box=el('div','');return {box,draw:()=>SCREENS.pay.draw(box)}})())`, {
      origin: ORIGIN, meta: "purser-try",
      credentials: { get: (q: { publicKey: { challenge: Uint8Array } }) => {
        prompts.push({ challenge: Buffer.from(q.publicKey.challenge).toString("base64url"), shown: shown(), locked: inputs().every((e) => e.disabled), text: textOf(page.box) });
        return o.sign ? Promise.reject(Object.assign(new Error("no"), { name: "NotAllowedError" })) : Promise.resolve({ id: "AAAA", rawId: bytes, type: "public-key", authenticatorAttachment: null, getClientExtensionResults: () => ({}), response: { clientDataJSON: bytes, authenticatorData: bytes, signature: bytes, userHandle: null } });
      } },
      answer: (m, path, body) => {
        if (path === "/v1/engine") return { status: 200, json: { passkey: { credential_id: "AAAA" } } };
        if (path.endsWith("/terms")) return { status: 200, json: { proposal_id: "P-1", terms_sha256: SHA, terms, ...o.answer } };
        if (m === "POST" && path.endsWith("/pay")) { sent.push(JSON.parse(body!) as (typeof sent)[number]); return { status: 200, json: { outcome: "refused", changed: ["amount"], signed_sha256: SHA, sent_sha256: "b4".repeat(32) } }; }
        return { status: 404, json: { error: "none" } };
      },
    });
    const inputs = () => page.box.descendants().filter((e) => e.id in FIELDS), shown = () => Object.fromEntries(inputs().map((e) => [e.id, e.value]));
    page.draw();
    await settle();
    const press = async () => { await page.box.descendants().find((e) => e.tagName === "button" && e.classList.contains("big"))!.click(); await settle(); };
    return { page, sent, prompts, shown, press, inputs };
  };

  it("while the passkey is asked, the screen shows exactly the terms it signs; then the change comes back, marked, and is what is sent and refused", async () => {
    const s = await open();
    expect(s.shown()).toEqual({ ...FIELDS, "p-amt": "1850.01" });
    await s.press();
    expect(s.prompts).toEqual([{ challenge: "AAAA", shown: FIELDS, locked: true, text: expect.stringContaining(PAY.signFirst) }]);
    expect(s.shown()).toEqual({ ...FIELDS, "p-amt": "1850.01" });
    const amount = s.inputs().find((e) => e.id === "p-amt")!;
    expect(amount.closest(".f")!.classList.contains("changed")).toBe(true);
    expect(s.inputs().some((e) => e.disabled)).toBe(false);
    expect(s.sent.map((b) => b.terms.amount)).toEqual(["1850.01"]);
    expect(textOf(s.page.box)).toContain("EUR 1,850.00");
    expect(textOf(s.page.box)).toContain(TAMPER.refused);
  });

  it("the attack on the bank account asks for the approved payment too, and a second press while the prompt is open does nothing", async () => {
    const s = await open(), bank = s.page.box.descendants().find((e) => e.tagName === "button" && textOf(e) === PAY.bank)!, twice = s.page.box.descendants().find((e) => e.tagName === "button" && textOf(e) === PAY.twice)!;
    void bank.click(); void twice.click(); void bank.click();
    await settle();
    expect(s.prompts.map((p) => [p.shown, p.locked])).toEqual([[FIELDS, true]]);
    expect(s.sent.map((b) => b.terms.iban_last4)).toEqual(["4931"]);
  });

  it("a cancelled prompt: nothing is sent, and the change is back for another try", async () => {
    const s = await open({ sign: "refuse" });
    await s.press();
    expect(s.prompts[0]!.shown).toEqual(FIELDS);
    expect(s.sent).toEqual([]);
    expect(s.shown()).toEqual({ ...FIELDS, "p-amt": "1850.01" });
    expect(textOf(s.page.box)).toContain(APPROVE.cancelled);
  });

  it("with the signature kept, nothing is asked: the change is sent as before", async () => {
    const s = await open({ cred: { id: "AAAA" } });
    await s.press();
    expect(s.prompts).toEqual([]);
    expect(s.sent.map((b) => b.terms.amount)).toEqual(["1850.01"]);
  });

  it.each([["other terms than this tab's challenge is for", { terms_sha256: "c5".repeat(32) }], ["terms without a payee", { terms: { ...terms, beneficiary_name: "" } }], ["terms without an amount", { terms: { ...terms, amount: undefined } }]])("%s: no passkey is asked for and nothing is sent", async (_what, answer) => {
    const s = await open({ answer });
    await s.press();
    expect(s.prompts).toEqual([]);
    expect(s.sent).toEqual([]);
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
