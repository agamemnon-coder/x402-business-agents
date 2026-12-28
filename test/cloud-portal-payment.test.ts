// The payment page of the portal and what goes with it (22 Dec 2026): which keys sign, said from the engine's own list; an
// invoice held as a possible copy, both side by side (the acts on it: ./cloud-hold-actions-page.test.ts); what the seal says after an approval; the admin's
// form for the business identity check; the freeze line. Refusals first: a payment held as a copy is not offered for
// signing, a stored signature is never called missing, nothing is sent unticked, and nobody learns who froze the platform or why.
import { runInNewContext } from "node:vm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { KYB_JS, KYB_WORDS } from "../cloud/src/consoleKyb.js";
import { APPROVAL_ANSWER_JS } from "../cloud/src/approvalAnswer.js";
import { COMPANY_JS } from "../cloud/src/consoleCompany.js";
import { TRACE_JS } from "../cloud/src/consoleTrace.js";
import { PAYMENT_JS, PAYMENT_WORDS } from "../cloud/src/consolePayment.js";
import { OUTSIDE_JS } from "../cloud/src/consolePaidElsewhere.js";
import { OWN_BANK_JS } from "../cloud/src/consoleOwnBank.js";
import { TODAY_JS } from "../cloud/src/consoleToday.js";
import { HELD_JS } from "../cloud/src/consoleHeld.js";
import { KybBody } from "../cloud/src/pilotKyb.js";
import { setFreeze } from "../cloud/src/platformFreeze.js";
import { I18N_JS, MESSAGES } from "../src/ui/i18n.js";
import { pdfOf } from "./fakes/pdf.js";
import { testKyb } from "./support/pilotKyb.js";
import { ORIGIN, signIn, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { portalWhole } from "./support/portalWhole.js";

const en = { L: { lang: "en", m: MESSAGES.en, data: {} }, Intl, Date, setTimeout, el: () => ({}), ic: () => ({}) };

describe("which keys sign, in the engine's own state", () => {
  const { payKeysOf, payState } = runInNewContext(
    `${I18N_JS};const readIsAi=()=>false;const toCents=(v)=>Math.round(Number(v)*100);const snWords=()=>({});const ENG_ON=true,AWX_ON=false,ME=null,S=null;const today='2026-12-22';${OWN_BANK_JS};${TODAY_JS};${HELD_JS};const nx=(s)=>s;${OUTSIDE_JS};${PAYMENT_JS};${TRACE_JS};({payKeysOf,payState})`,
    en) as { payKeysOf(e: object | null, big?: object): { k: string; n?: number; m?: number; off?: boolean } | null; payState(i: object, p: object | null, twin?: boolean): string };
  const key = (kind: string, cooling_until: string | null = null) => ({ kind, cooling_until });
  const keys = (e: object | null, big?: object) => { const r = payKeysOf(e, big); return r && { ...r }; };
  it("says nothing before there is an approval key, and never that the post-quantum key is on when it is not", () => {
    expect(keys(null)).toBeNull();
    expect(keys({ my_passkeys: [] })).toBeNull();
    expect(keys({ my_passkeys: [key("p256")] })).toEqual({ k: "one", off: true });
    expect(keys({ my_passkeys: [key("p256")], require_hybrid: { enforced: true } })).toEqual({ k: "need", off: true });
  });
  it("a large payment offers the second key to who has none, and says so when the company asks for it", () => {
    const one = { my_passkeys: [key("p256")] };
    expect(keys(one, { above: "10000.00", required: false })).toEqual({ k: "large", off: true, above: "10000.00" });
    expect(keys(one, { above: "10000.00", required: true })).toEqual({ k: "need_large", off: true, above: "10000.00" });
    expect(keys({ my_passkeys: [key("hybrid")] }, { above: "10000.00", required: true })).toEqual({ k: "both" });
  });
  it("one of two devices with the key is not both, and a key still cooling off does not count beside one that signs", () => {
    expect(keys({ my_passkeys: [key("hybrid"), key("p256")] })).toEqual({ k: "some", n: 1, m: 2 });
    expect(keys({ my_passkeys: [key("p256"), key("hybrid", "2026-12-23T00:00:00Z")] })).toEqual({ k: "one", off: true });
    expect(keys({ my_passkeys: [key("hybrid")] })).toEqual({ k: "both" });
    // Nor does one of a kind reported unsafe: it signs nothing here.
    expect(keys({ my_passkeys: [{ ...key("hybrid"), model_stopped: { model: "Bad Key 5", status: "REVOKED" } }, key("p256")] })).toEqual({ k: "one", off: true });
  });
  it("an invoice held as a possible copy never reads as one that only waits for a signature", () => {
    const i = { id: "AP-1", status: "waiting_cfo", currency: "EUR", total: "1.00", findings: [], unsettled: [] };
    expect(payState(i, { status: "PENDING_APPROVAL" }, true)).toMatch(/^Stopped until you decide/);
    expect(payState(i, { status: "PENDING_APPROVAL" })).not.toMatch(/^Stopped/);
    // Signed and not gone through (22 Dec 2026): never "waits for a signature".
    for (const [state, w] of [["not_started", /did not leave/], ["expired", /has passed/], ["unknown", /^Unknown\. Look at the bank/]] as const) expect(payState(i, { status: "FAILED", again: { state } })).toMatch(w);
  });
});

describe("what the seal says while a payment is signed (cloud/src/consolePayment.ts sealAfter, over sendApproval's result)", () => {
  const src = `${I18N_JS};const readIsAi=()=>false;const toCents=(v)=>Math.round(Number(v)*100);const snWords=()=>({});const ENG_ON=true,ME=null,S=null;const today='2026-12-22';${APPROVAL_ANSWER_JS};${OWN_BANK_JS};${TODAY_JS};${HELD_JS};const nx=(s)=>s;${OUTSIDE_JS};${PAYMENT_JS}`;
  type P = { status?: string; cosigned_by?: string[]; second_key?: { signed: { passkey: boolean; security_key: boolean }; message?: string; people?: { passkey: string | null; security_key: boolean; passkeys?: string[]; message?: string }[] } };
  const { sealAfter, sealStateOf, sendApproval, keyStep, keyWords, keyIds, signedByMe } = runInNewContext(`${src};({sealAfter,sealStateOf,sendApproval,keyStep,keyWords,keyIds,signedByMe})`, { ...en }) as {
    keyIds(p: object, eng: object | null): string[]; signedByMe(p: P, ids: string[]): boolean;
    sealAfter(x: object, p: P, ids: string[]): string; sealStateOf(p: P, ids: string[]): string; keyStep(p: P, ids: string[]): string; keyWords(p: P, ids: string[]): string; sendApproval(a: object): Promise<object>;
  };
  const waits: P = { status: "PENDING_APPROVAL" }, mine = ["k1", "k2"], factor = (passkey: string | null, security_key: boolean) => ({ second_key: { signed: { passkey: !!passkey, security_key }, ...(passkey || security_key ? { people: [{ passkey, security_key }] } : {}) } });
  const lost = Object.assign(new Error("Failed to fetch"), { name: "TypeError" });
  const said = async (send: () => Promise<object>, read: () => Promise<P>, p: P = waits) => sealAfter(await sendApproval({ send, read, wait: async () => undefined, quiet: () => false, checking: () => undefined }), p, mine);
  const answers = (status: string) => async () => ({ status, message: "" });

  it("asks for this person's own security key only, never a colleague's, and knows who signed already", () => {
    const p = { second_key: { security_keys: ["mine", "a colleague's"] } };
    expect([...keyIds(p, { my_security_keys: [{ credential_id: "mine" }, { credential_id: "not one of this payment's" }] })]).toEqual(["mine"]);
    expect([...keyIds(p, { my_security_keys: [] })]).toEqual([]);
    expect([...keyIds(p, null)]).toEqual([]);
    expect(signedByMe({ ...waits, cosigned_by: ["k2"] }, mine)).toBe(true);
    expect(signedByMe({ ...waits, cosigned_by: ["a colleague's"] }, mine)).toBe(false);
    expect(signedByMe(waits, mine)).toBe(false);
  });

  it("red, 'Not signed', only for a refusal and for a signature that came too late", async () => {
    for (const s of ["refused", "too_late"]) expect(await said(answers(s), async () => waits), s).toBe("refused");
    for (const s of ["approved", "cosigned", "second_key", "something new"]) expect(await said(answers(s), async () => waits), s).not.toBe("refused");
    expect(PAYMENT_WORDS.en.seal_refused).toMatch(/^Not signed/);
    for (const k of ["seal_cosigned", "seal_second", "seal_key", "seal_unknown", "seal_signed"] as const) { expect(PAYMENT_WORDS.en[k], k).not.toMatch(/not signed/i); expect(PAYMENT_WORDS.nl[k], k).not.toMatch(/niet getekend/i); }
  });
  it("the first of two people signed: 'Signed by you. A second person signs next.'", async () => {
    expect(await said(answers("cosigned"), async () => waits)).toBe("cosigned");
    expect(PAYMENT_WORDS.en.seal_cosigned).toBe("Signed by you. A second person signs next.");
    // Also when that person's other key is refused, when the answer said "already", and on the next visit.
    expect(await said(answers("refused"), async () => waits, { ...waits, cosigned_by: ["k2"] })).toBe("cosigned");
    expect(await said(answers("already"), async () => ({ ...waits, cosigned_by: ["k1"] }))).toBe("cosigned");
    expect(sealStateOf({ ...waits, cosigned_by: ["k1"] }, mine)).toBe("cosigned");
    expect(sealStateOf({ ...waits, cosigned_by: ["someone else's"] }, mine)).toBe("second");
  });
  it("one of two signed, by the engine's record: half the seal is drawn, and the words are in the past only for who signed", () => {
    type N = { textContent: string; dataset: Record<string, string>; kids: unknown[]; so(some: boolean, mine: boolean): void; to(state: string, asked?: string | null, signatures?: string): void };
    const node = (_: string, __: string, x?: unknown): object => ({ textContent: typeof x === "string" ? x : "", dataset: {}, kids: [], setAttribute() {}, replaceChildren(this: N, ...k: unknown[]) { this.textContent = k.join(""); }, append() {} });
    const drawn: { state: string; part: boolean }[] = [], PurserSeal = { seal: (_: object, o: { state: string; part: boolean }) => { drawn.push(o); return { set: (n: typeof o) => drawn.push(n), print: (n: typeof o) => drawn.push(n) }; } };
    const { paySeal } = runInNewContext(`${src};({paySeal})`, { ...en, el: node, PurserSeal }) as { paySeal(sha: string, keys: object | null): N };
    const now = () => { const { state, part } = drawn.at(-1)!; return { state, part }; };
    const keys = node("p", "", "You sign with Face ID.") as N, seal = paySeal("a".repeat(64), keys);
    // Nobody signed: blank, however the state is called while the prompt is open.
    seal.so(false, false); expect(now()).toEqual({ state: "waiting", part: false });
    seal.to("signing"); expect(now()).toEqual({ state: "waiting", part: false });
    // A colleague signed: half is drawn, and this person still signs.
    seal.to("second"); seal.so(true, false); expect(now()).toEqual({ state: "waiting", part: true });
    expect(keys.textContent).toBe("You sign with Face ID.");
    seal.to("signing"); expect(now()).toEqual({ state: "waiting", part: true });
    seal.to("refused"); expect(now().state).toBe("waiting"); // the same terms: refused is not drawn as other terms
    // This person signed.
    seal.to("cosigned"); seal.so(true, true);
    expect(keys.textContent).toBe("You signed with Face ID.");
    seal.to("signed"); expect(now().state).toBe("signed");
  });
  it("Face ID is in and the security key signs next", async () => {
    expect(await said(answers("second_key"), async () => waits)).toBe("key");
    expect(sealStateOf({ ...waits, ...factor("k1", false) }, mine)).toBe("key");
    expect(sealStateOf({ ...waits, ...factor(null, false) }, mine)).toBe("ask");
  });
  it("a colleague's Face ID is never called this person's: their own Face ID is asked, and 'your security key' is not said", async () => {
    const theirs = { ...waits, ...factor("someone else's", false) };
    expect(sealStateOf(theirs, mine)).toBe("other_key");
    expect(keyStep(theirs, mine)).toBe("other");
    expect(keyStep({ ...waits, ...factor("k2", false) }, mine)).toBe("mine");
    for (const p of [waits, { ...waits, ...factor("k1", true) }, { ...waits, ...factor(null, true) }]) expect(keyStep(p, mine)).toBe("");
    // Mine is in, and a colleague's too: mine is the one this person goes on with.
    expect(keyStep({ ...waits, second_key: { signed: { passkey: true, security_key: false }, people: [{ passkey: "x", security_key: false }, { passkey: "k1", security_key: false }] } }, mine)).toBe("mine");
    // A colleague has both keys in, this person only Face ID: their own security key is still asked.
    expect(keyStep({ ...waits, second_key: { signed: { passkey: true, security_key: true }, people: [{ passkey: "x", security_key: true }, { passkey: "k1", security_key: false }] } }, mine)).toBe("mine");
    // A lost answer of this person's is not settled by a colleague's key.
    expect(await said(async () => { throw lost; }, async () => theirs)).toBe("unknown");
    expect([PAYMENT_WORDS.en.seal_other_key, PAYMENT_WORDS.nl.seal_other_key].join(" ")).not.toMatch(/your|\bje\b|jouw/i);
    expect(PAYMENT_WORDS.en.seal_key).toMatch(/Your security key/);
    // The line above the button is this person's own: what their keys leave, whoever else's are in.
    const w = { none: "High-risk: a. It needs your Face ID and your security key.", key: "High-risk: a. Touch your security key.", face: "High-risk: a. Approve with Face ID too.", both: "High-risk: a. Your Face ID and your security key are both in." };
    const people = (...x: object[]) => ({ ...waits, second_key: { signed: { passkey: true, security_key: true }, message: w.none, message_new: w.none, people: x } }) as P;
    const one = people({ passkey: "x", security_key: false, passkeys: ["x"], message: w.key });
    expect([keyWords(one, mine), keyWords(one, ["x"])]).toEqual([w.none, w.key]);
    // A colleague has both keys in and this person only Face ID: their own security key is next, in the words too.
    const two = people({ passkey: "x", security_key: true, passkeys: ["x"], message: w.both }, { passkey: "k1", security_key: false, passkeys: ["k1", "k2"], message: w.key });
    expect([keyStep(two, mine), keyWords(two, mine), keyWords(two, ["x"]), keyWords(two, ["new"])]).toEqual(["mine", w.key, w.both, w.none]);
    // Their security key went in first: Face ID is left, by whichever of their passkeys they hold.
    const first = people({ passkey: null, security_key: true, passkeys: ["k1", "k2"], message: w.face });
    expect([keyStep(first, ["k2"]), keyWords(first, ["k2"]), keyWords(first, ["x"])]).toEqual(["", w.face, w.none]);
  });
  it("an answer that was lost: what the engine has now when that settles it, else that we do not know yet", async () => {
    const fails = async () => { throw lost; };
    expect(await said(fails, async () => { throw lost; })).toBe("unknown");
    expect(await said(fails, async () => waits)).toBe("unknown");
    expect(await said(fails, async () => ({ ...waits, cosigned_by: ["k1"] }))).toBe("cosigned");
    expect(await said(fails, async () => ({ ...waits, ...factor("k1", false) }))).toBe("key");
    for (const status of ["APPROVED", "EXECUTING", "EXECUTED", "FAILED"]) expect(await said(fails, async () => ({ status })), status).toBe("signed");
    // Closed since: the card is drawn again with those words and no seal; nothing says this person's signature was refused.
    for (const status of ["EXPIRED", "REJECTED", "CANCELLED"]) expect(await said(fails, async () => ({ status })), status).toBe("unknown");
    expect(PAYMENT_WORDS.en.seal_unknown).toMatch(/^We do not know yet/);
  });
  it("the platform freeze is an answer, not a lost one: nothing is read again and nothing is unknown", async () => {
    let reads = 0;
    const frozen = Object.assign(new Error("frozen by its operator"), { status: 503, code: "platform_frozen" });
    await expect(said(async () => { throw frozen; }, async () => { reads++; return waits; })).rejects.toThrow("frozen by its operator");
    expect(reads).toBe(0);
  });
});

describe("where a payment ran, from its own record", () => {
  const load = (AWX_ON: boolean) => runInNewContext(`${I18N_JS};const readIsAi=()=>false;const toCents=(v)=>Math.round(Number(v)*100);const snWords=()=>({});const ENG_ON=true,ME=null,S=null;const today='2026-12-22';${OWN_BANK_JS};${TODAY_JS};${HELD_JS};const nx=(s)=>s;${OUTSIDE_JS};${PAYMENT_JS};${TRACE_JS};({payState,bankOf})`, { ...en, AWX_ON }) as { payState(i: object, p: null, twin: boolean, bank: string | null): string; bankOf(v: object | null, id: string): string | null };
  const i = { id: "AP-1", status: "paid", currency: "EUR", total: "1.00", findings: [], paid_at: "2026-12-21T10:00:00Z" };
  it("names the bank of that payment whether Airwallex is on now or not, and none when the record has none", () => {
    for (const on of [true, false]) {
      const P = load(on);
      expect(P.payState(i, null, false, "airwallex")).toMatch(/in the Airwallex sandbox\.$/);
      expect(P.payState(i, null, false, "simulated")).toMatch(/on the stand-in bank inside Purser\.$/);
      expect(P.payState(i, null, false, null)).not.toMatch(/Airwallex|stand-in/);
      expect(P.bankOf({ invoices: [{ invoice_id: "AP-2", bank: "airwallex" }] }, "AP-1")).toBeNull();
      expect(P.bankOf(null, "AP-1")).toBeNull();
    }
  });
});

describe("on a phone, the bar at the foot (cloud/src/consolePayment.ts signBar)", () => {
  it("keeps the account's ending in one piece, and changes no word of the line", () => {
    const { whole } = runInNewContext(`${I18N_JS};const readIsAi=()=>false;const toCents=(v)=>Math.round(Number(v)*100);const snWords=()=>({});const ENG_ON=true,ME=null,S=null;const today='2026-12-22';${OWN_BANK_JS};${TODAY_JS};${HELD_JS};const nx=(s)=>s;${OUTSIDE_JS};${PAYMENT_JS};${TRACE_JS};({whole})`, { ...en, el: (_: string, cls: string, x: string) => ({ cls, x }) }) as { whole(s: string): string | (string | { cls: string; x: string })[] };
    const parts = (s: string) => { const r = whole(s); return typeof r === "string" ? { all: r, kept: null } : { all: r.map((x) => (typeof x === "string" ? x : x.x)).join(""), kept: r.filter((x) => typeof x !== "string").map((x) => (x as { x: string }).x) }; };
    for (const [line, kept] of [["Bergtex Textil GmbH, IBAN …3000", "IBAN …3000"], ["Bergtex Textil GmbH, IBAN ...3000", "IBAN ...3000"], ["Bergtex Textil GmbH (…3000), new", "…3000),"], ["Bergtex Textil GmbH, account ending 3000", "ending 3000"], ["Bergtex Textil GmbH, rekening eindigt op 3000", "eindigt op 3000"]] as const)
      expect(parts(line), line).toEqual({ all: line, kept: [kept] });
    expect(parts("Zeeland Verpakkingen B.V.")).toEqual({ all: "Zeeland Verpakkingen B.V.", kept: null });
  });
  interface N { textContent: string; type?: string; onclick?: () => void; setAttribute(k: string, v: string): void }
  it("brings the reader to the terms, then to the card's own button, and never presses it: no prompt opens from the bar", () => {
    const did: string[] = [], nodes: N[] = [];
    const el = (_: string, __: string, x: unknown) => { const n: N = { textContent: typeof x === "string" ? x : "", setAttribute: () => undefined }; nodes.push(n); return n; };
    const { signBar } = runInNewContext(`${I18N_JS};const readIsAi=()=>false;const toCents=(v)=>Math.round(Number(v)*100);const snWords=()=>({});const ENG_ON=true,ME=null,S=null;const today='2026-12-22';${OWN_BANK_JS};${TODAY_JS};${HELD_JS};const nx=(s)=>s;${OUTSIDE_JS};${PAYMENT_JS};${TRACE_JS};({signBar})`, { ...en, el }) as { signBar(p: object, b: object, mine: boolean): object };
    const card = { scrollIntoView: () => did.push("terms") };
    const button = { disabled: false, closest: () => card, scrollIntoView: () => did.push("button"), focus: () => did.push("focus"), click: () => did.push("click"), onclick: () => did.push("click") };
    signBar({ facts: [["", "EUR 484.00"], ["", "Zeeland Verpakkingen B.V."]] }, button, true);
    const go = nodes.find((n) => n.onclick)!;
    expect(go.textContent).toBe("Read and sign");
    // A Dutch company's payment, read in English: the bar says the amount as an English reader writes it.
    const from = nodes.length;
    signBar({ facts: [["", "EUR 1.850,00"], ["", "Z"]], other_language: { lang: "en", facts: [["", "EUR 1,850.00"], ["", "Z"]], warnings: [] } }, button, true);
    expect(nodes.slice(from).map((n) => n.textContent)).toContain("EUR 1,850.00");
    go.onclick!();
    expect(did).toEqual(["terms"]);
    go.onclick!(); go.onclick!();
    expect(did).toEqual(["terms", "button", "focus", "button", "focus"]);
  });
});

describe("the company switcher", () => {
  it("calls a company by its name everywhere, and by its address only when it has none", () => {
    const line = /const coName=.*\n[\s\S]*?const coCalled=.*;/.exec(COMPANY_JS)![0];
    const { coCalled } = runInNewContext(`${line};({coCalled})`, {}) as { coCalled(x: object | null): string };
    expect(coCalled({ name: "Veldhoven Bikes", slug: "veldhoven-bikes" })).toBe("Veldhoven Bikes");
    for (const name of ["", "  ", null, undefined]) expect(coCalled({ name, slug: "veldhoven-bikes" })).toBe("veldhoven-bikes");
    // Nothing in the block or the menu shows the address beside the name.
    expect(COMPANY_JS).not.toMatch(/'\):ME\.tenant\.slug|cw\('sign_in_to',\{slug/);
  });
});

describe("the business identity check in the admin's form (cloud/src/consoleKyb.ts)", () => {
  const { kybBody, kybCommand, kybRight } = runInNewContext(`${KYB_JS};({kybBody,kybCommand,kybRight})`, { NL: false }) as { kybRight(f: object, k: string): boolean; kybBody(f: object): { error?: string; field?: string; body?: unknown }; kybCommand(a: string, b: string): string };
  const good = testKyb("Acme BV", new Date("2026-12-22T00:00:00Z"));
  const typed = (o: object = {}) => ({ ...good, screening: `> purser sanctions:screen\n\n${JSON.stringify(good.screening, null, 2)}\n`, ...o });
  it("sends nothing unticked, unfinished, or with a listed name left unexplained", () => {
    expect(kybBody(typed({ confirmed: false }))).toMatchObject({ field: "confirmed", error: KYB_WORDS.en.e_confirm });
    for (const k of ["company_name", "registration_number", "country", "signatory_name", "signatory_email", "company_domain", "screening"]) expect(kybBody(typed({ [k]: " " })).field, k).toBe(k);
    expect(kybBody(typed({ screening: "clear" })).field).toBe("screening");
    expect(kybBody(typed({ screening: JSON.stringify({ ...good.screening, result: "potential" }) })).field).toBe("potential_hit_review");
  });
  it("what was said about a field goes as soon as that field is right, whatever else is still wrong", () => {
    expect(kybRight(typed({ confirmed: false }), "confirmed")).toBe(false);
    expect(kybRight(typed(), "confirmed")).toBe(true);
    expect(kybRight(typed({ country: "", confirmed: false }), "company_name")).toBe(true);
    expect(kybRight(typed({ company_name: "" }), "company_name")).toBe(false);
  });
  it("what it sends is what the API reads", () => {
    const r = kybBody(typed({ country: "nl" }));
    expect(r.error).toBeUndefined();
    expect(KybBody.parse(JSON.parse(JSON.stringify(r.body)))).toMatchObject({ company_name: "Acme BV", country: "NL", confirmed: true, screening: { result: "clear" } });
  });
  it("the command it shows holds the two names as two words, whatever is in them", () => {
    expect(kybCommand("Acme BV", "O'Brien; rm -rf ~")).toBe("npm run sanctions:screen -- --company 'Acme BV' --signatory 'O'\\''Brien; rm -rf ~'");
    expect(kybCommand("A$(id)\n`id`", "B")).toBe("npm run sanctions:screen -- --company 'A$(id) `id`' --signatory 'B'");
  });
});

describe("what the pages read", () => {
  let c: TestCloud, A: TestTenant, B: TestTenant, s = "", genuine = "", copy = "";
  const bill = (vendor: string, no: string, iban: string) => `${vendor}\nBTW-nummer: NL123456789B01\nFactuur\nFactuurnummer: ${no}\nFactuurdatum: 07-11-2026\nVervaldatum: 08-01-2027\nSubtotaal € 400,00\nBTW 21% € 84,00\nTotaal te betalen € 484,00\nIBAN: ${iban}\nBIC: ABNANL2A\nBetalingskenmerk: ${no}`;
  const upload = async (key: string, text: string) => ((await c.req("POST", "/v1/engine/documents", { key, body: { filename: "b.pdf", base64: Buffer.from(await pdfOf(text)).toString("base64") } })).json.invoice as { id: string }).id;
  type Side = { id: string; iban_last4: string; payee: unknown };
  const same = async (key: string, id: string) => ((await c.req("GET", "/v1/engine/invoices", { key })).json.items as { id: string; same_invoice?: { held: boolean; mine: Side; others: Side[] } }[]).find((i) => i.id === id)!.same_invoice;
  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
    c = testCloud({ engine: true });
    vi.setSystemTime(c.clock.now);
    A = await c.tenant("northwind"); B = await c.tenant("bravo");
    for (const t of [A, B]) expect((await c.req("POST", "/v1/company", { key: t.session, body: { language: "en" } })).status).toBe(200);
    s = await signIn(c, "northwind", A.ownerPasskey);
    // The other company has an invoice with this number and total too: it is never shown beside these.
    await upload(B.session, bill("Zeeland Verpakkingen B.V.", "ZV-4471", "NL91 ABNA 0417 1643 00"));
    genuine = await upload(s, bill("Zeeland Verpakkingen B.V.", "ZV-4471", "NL91 ABNA 0417 1643 00"));
    copy = await upload(s, bill("Kustwerk Logistiek B.V.", "ZV-4471", "NL02 ABNA 0123 4567 89"));
  }, 60_000);
  afterAll(() => { c.close(); vi.useRealTimers(); });

  it("both invoices, from either one, and only this company's own", async () => {
    const g = (await same(s, genuine))!, k = (await same(s, copy))!;
    expect(g.mine).toMatchObject({ id: genuine, iban_last4: "4300", payee: null });
    expect(g.others.map((x) => x.id)).toEqual([copy]);
    expect(k.others.map((x) => x.id)).toEqual([genuine]);
    const theirs = ((await c.req("GET", "/v1/engine/invoices", { key: B.session })).json.items as { id: string; same_invoice?: unknown }[]);
    expect(theirs).toHaveLength(1);
    expect(theirs[0]!.same_invoice).toBeUndefined();
  });
  it("only the end of an account number, never the whole of it", async () => {
    expect(JSON.stringify(await same(s, genuine))).not.toMatch(/NL\d\d ?[A-Z]{4}|0417 ?1643|0123 ?4567/);
  });
  it("the freeze is told with its time alone: not who set it, not why", async () => {
    expect((await c.req("GET", "/v1/me", { key: s })).json.frozen).toBeNull();
    const now = new Date(c.clock.now);
    await setFreeze(c.env.sql, { on: true, by: "ops-2026q4", reason: "a leaked signing key", now });
    const r = (await c.req("GET", "/v1/me", { key: s })).json as { frozen: unknown };
    expect(r.frozen).toEqual({ since: now.toISOString() });
    expect(JSON.stringify(r)).not.toMatch(/ops-2026q4|leaked/);
    await setFreeze(c.env.sql, { on: false, by: "ops-2026q4", reason: "over", now });
    expect((await c.req("GET", "/v1/me", { key: s })).json.frozen).toBeNull();
  });
  it("the console's page takes no script or style from elsewhere and carries none of the deployment's secrets", async () => {
    // The document and every file it names (test/support/portalWhole.ts holds each to the document's SHA-384).
    const { document, whole: html } = await portalWhole((path) => c.fetch(`${ORIGIN}${path}`));
    expect(document).not.toMatch(/<script[^>]*\ssrc=/i);
    for (const m of document.matchAll(/<link[^>]*rel="?stylesheet[^>]*>/gi)) expect(m[0]).toMatch(/ href="\/assets\/portal\/[^"/]+" /);
    expect(html).not.toMatch(/@import|url\(["']?(https?:)?\/\//i);
    const secrets = Object.entries(c.env as unknown as Record<string, unknown>).filter(([k, v]) => typeof v === "string" && v.length >= 12 && !["origin", "rpId", "mailDomain"].includes(k)) as [string, string][];
    expect(secrets.length).toBeGreaterThan(0);
    for (const [k, v] of secrets) expect(html.includes(v), k).toBe(false);
  });
});
