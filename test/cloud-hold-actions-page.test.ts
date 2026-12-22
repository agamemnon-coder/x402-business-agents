// The three acts of an owner that end a hold, by the page's own script against the real routes (22 Dec 2026): "Reject
// this copy" and "Release: not a copy" on the invoice's page, "Ask the bank again" on the payee's page
// (cloud/src/consoleHolds.ts holdAct, run here as the console serves it, with a software passkey for the browser's).
// Refusals first, each with nothing changed: a server that asks to confirm something else, a rejection that would set
// free an invoice the page does not show, a prompt cancelled or replaced, a list that changed before it was sent, an
// expired confirmation, a freeze, a person who is no owner, another company. An answer that was lost is never guessed.
// Then the acts themselves. The first one could not succeed before: the page signed for no freed invoice while the server
// binds the ones it sets free. Test money, the stand-in bank.
import { webcrypto } from "node:crypto";
import { runInNewContext } from "node:vm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { APPROVAL_ANSWER_JS } from "../cloud/src/approvalAnswer.js";
import { HOLD_WORDS, HOLDS_JS } from "../cloud/src/consoleHolds.js";
import { setFreeze } from "../cloud/src/platformFreeze.js";
import type { DB } from "../src/db/open.js";
import { openCloneHolds } from "../src/policy/cloneHold.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { addPerson, cloudAssertion, ORIGIN, RP, signIn, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

type Held = { id: string; sha: string; says: string; frees: string[] | null; pair: string[] | null; text: string };
type Out = { done?: Record<string, unknown>; stopped?: string; refused?: boolean; error?: Error & { status?: number }; same?: boolean; lost?: boolean; now?: string | null };
interface Act { ask(text: string): Promise<Held | null>; confirm(): Promise<Out>; drop(): void }
type Req = { path: string; method: string; body?: Record<string, unknown> };
type Signer = Parameters<typeof cloudAssertion>[0] & { credential_id: string };

let c: TestCloud, A: TestTenant, B: TestTenant, clerk: TestPerson, s1 = "", n = 0;
const ledgers = new Map<string, DB>();
const bill = (vendor: string, no: string, iban: string) => `${vendor}\nBTW-nummer: NL123456789B01\nFactuur\nFactuurnummer: ${no}\nFactuurdatum: 07-11-2026\nVervaldatum: 08-01-2027\nSubtotaal € 400,00\nBTW 21% € 84,00\nTotaal te betalen € 484,00\nIBAN: ${iban}\nBIC: ABNANL2A\nBetalingskenmerk: ${no}`;
const upload = async (text: string) => ((await c.req("POST", "/v1/engine/documents", { key: s1, body: { filename: "b.pdf", base64: Buffer.from(await pdfOf(text)).toString("base64") } })).json.invoice as { id: string }).id;
type Item = { id: string; status: string; same_invoice?: { others: { id: string }[] } };
const item = async (id: string) => ((await c.req("GET", "/v1/engine/invoices", { key: A.session })).json.items as Item[]).find((i) => i.id === id)!;
const held = async (id: string) => ((await item(id)).same_invoice?.others ?? []).map((x) => x.id);

/** The page: its own script, its own api() over the real cloud, and the browser's passkey prompt as `prompt` answers it. */
function page(key: string, who: Signer, o: { prompt?: (sign: () => object, signal: AbortSignal) => Promise<object>; answer?: (r: Req, real: () => Promise<Record<string, unknown>>) => Promise<Record<string, unknown>> } = {}) {
  const sent: Req[] = [];
  let asked = 0;
  const api = async (path: string, q: { method?: string; body?: Record<string, unknown> } = {}) => {
    const r: Req = { path, method: q.method ?? "GET", ...(q.body ? { body: { ...q.body } } : {}) };
    sent.push(r);
    const real = async () => {
      const x = await c.req(r.method, path, { key, ...(q.body ? { body: JSON.parse(JSON.stringify(q.body)) as Record<string, unknown> } : {}) });
      if (x.status >= 400) throw Object.assign(new Error(String(x.json.error)), { status: x.status, code: x.json.code });
      return x.json;
    };
    return o.answer ? o.answer(r, real) : real();
  };
  const get = async (q: { signal: AbortSignal; publicKey: { challenge: Uint8Array; userVerification: string; rpId: string } }) => {
    asked++;
    expect(q.publicKey).toMatchObject({ userVerification: "required", rpId: RP });
    const sign = () => ({ rawId: Buffer.from(who.credential_id, "base64url"), made: cloudAssertion(who, Buffer.from(q.publicKey.challenge).toString("base64url")) });
    return o.prompt ? o.prompt(sign, q.signal) : sign();
  };
  class Expired extends Error {}
  const { holdAct } = runInNewContext(`${APPROVAL_ANSWER_JS};${HOLDS_JS};({holdAct})`, {
    NL: false, TextEncoder, Uint8Array, AbortController, crypto: webcrypto, CFG: { rpId: RP }, t: (k: string) => k, hasPasskeys: () => true, Expired, api, me: async () => (await c.req("GET", "/v1/me", { key })).json,
    fromB64u: (x: string) => new Uint8Array(Buffer.from(x, "base64url")), b64u: (u: Uint8Array) => Buffer.from(u).toString("base64url"), assertionOf: (cred: { made: object }) => cred.made, navigator: { credentials: { get } },
  }) as { holdAct(a: object): Act };
  const read = (id: string) => async () => { const i = ((await api("/v1/engine/invoices")).items as Item[]).find((x) => x.id === id)!; return JSON.stringify([i.status, (i.same_invoice?.others ?? []).map((x) => x.id)]); };
  return {
    asked: () => asked, acts: () => sent.filter((r) => r.method === "POST" && !r.path.endsWith("/challenge")),
    reject: (id: string, shown: string[], live?: () => boolean, here = id) => holdAct({ action: "reject", target: id, here, shown, path: `/v1/engine/invoices/${id}/rejection`, body: (reason: string) => ({ reason }), read: read(id), ...(live ? { live } : {}) }),
    release: (id: string, other: string) => holdAct({ action: "release_copy", target: id, other, path: `/v1/engine/invoices/${id}/release-copy`, body: (note: string) => ({ other, note }), read: read(id) }),
    bank: (id: string) => holdAct({ action: "ask_bank", target: id, path: `/v1/engine/payees/${id}/ask-bank`, body: (iban: string) => ({ iban }), read: async () => JSON.stringify(((await api("/v1/engine/payees")).items as { beneficiary_id: string }[]).find((x) => x.beneficiary_id === id)) }),
  };
}

const later = (minutes: number) => { c.clock.now = new Date(c.clock.now.getTime() + minutes * 60_000); vi.setSystemTime(c.clock.now); };

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  c = testCloud({ engine: true, onLedger: (t, db) => { ledgers.set(t, db); } });
  vi.setSystemTime(c.clock.now);
  A = await c.tenant("northwind"); B = await c.tenant("bravo");
  for (const t of [A, B]) expect((await c.req("POST", "/v1/company", { key: t.session, body: { language: "en" } })).status).toBe(200);
  clerk = await addPerson(c, "northwind", A.session, "clerk", "Carl Clerk");
  s1 = await signIn(c, "northwind", A.ownerPasskey);
}, 60_000);
afterAll(() => { c.close(); vi.useRealTimers(); });

const REASON = "a copy under another name";
let genuine = "", copy = "";
/** A fresh pair for each test: two suppliers' invoices with the same number and total. */
beforeEach(async () => {
  const no = `ZV-${5000 + ++n}`;
  genuine = await upload(bill("Zeeland Verpakkingen B.V.", no, "NL91 ABNA 0417 1643 00"));
  copy = await upload(bill("Kustwerk Logistiek B.V.", no, "NL02 ABNA 0123 4567 89"));
  expect(await held(genuine)).toEqual([copy]);
});
const untouched = async () => { expect((await item(copy)).status).not.toBe("rejected"); expect(await held(genuine)).toEqual([copy]); };

describe("what stops an act, with nothing changed", () => {
  it("a server that asks to confirm another act, invoice, company or text is never signed for", async () => {
    const wrong: ((r: Req) => Promise<Record<string, unknown>>)[] = [
      async () => (await c.req("POST", "/v1/engine/hold-actions/challenge", { key: s1, body: { action: "reject", target: genuine, text: REASON } })).json,
      async () => (await c.req("POST", "/v1/engine/hold-actions/challenge", { key: s1, body: { action: "reject", target: copy, text: "another reason" } })).json,
      async () => (await c.req("POST", "/v1/engine/hold-actions/challenge", { key: s1, body: { action: "release_copy", target: copy, other: genuine, text: REASON } })).json,
      async () => (await c.req("POST", "/v1/engine/hold-actions/challenge", { key: B.session, body: { action: "reject", target: copy, text: REASON } })).json,
      // The right confirmation, with the freed invoices left out on the way: the page never signs what it can't show.
      async (r) => ({ ...(await c.req("POST", r.path, { key: s1, body: r.body! })).json, frees: [] }),
      async (r) => { const { frees: _, ...rest } = (await c.req("POST", r.path, { key: s1, body: r.body! })).json; return rest; },
    ];
    for (const w of wrong) {
      const p = page(s1, A.ownerPasskey, { answer: (r, real) => (r.path.endsWith("/challenge") ? w(r) : real()) });
      await expect(p.reject(copy, [genuine, copy]).ask(REASON)).rejects.toThrow(HOLD_WORDS.en.e_statement);
      expect([p.asked(), p.acts()]).toEqual([0, []]);
    }
    await untouched();
    later(6); // the open confirmations run out
  });

  it("a rejection that would set free an invoice the page does not show is never signed", async () => {
    const p = page(s1, A.ownerPasskey);
    // The page's own invoice: what is missing came in since, and reloading shows it.
    await expect(p.reject(copy, [copy]).ask(REASON)).rejects.toMatchObject({ message: HOLD_WORDS.en.e_unseen.replace("{ids}", genuine) });
    expect([p.asked(), p.acts()]).toEqual([0, []]);
    await untouched();
  });

  it("a rejection that also sets free a copy of the other invoice only: the page leads to the invoice whose page shows them all", async () => {
    const third = await upload(bill("Duinzicht Handel B.V.", `ZV-${5000 + n}`, "NL75 RABO 0123 4567 89"));
    const pair = page(s1, A.ownerPasskey).release(genuine, third);
    await pair.ask("called both suppliers on our own numbers");
    expect((await pair.confirm()).done).toBeTruthy();
    // The genuine invoice's page shows the copy alone; the copy's own page shows both.
    expect(await held(genuine)).toEqual([copy]);
    expect((await held(copy)).sort()).toEqual([genuine, third].sort());
    const p = page(s1, A.ownerPasskey), e = await p.reject(copy, [genuine, copy], undefined, genuine).ask(REASON).then(() => null, (x: Error & { open?: string }) => x);
    expect(e!.message).toContain(third);
    expect(e!.message).not.toMatch(/reload/i);
    expect(e!.open).toBe(copy);
    expect([p.asked(), p.acts()]).toEqual([0, []]);
    // There, everything it sets free is on the page, and it can be decided.
    const there = p.reject(copy, [copy, ...(await held(copy))], undefined, copy);
    expect([...(await there.ask(REASON))!.frees!].sort()).toEqual([genuine, third].sort());
    expect((await there.confirm()).done).toBeTruthy();
    later(6); // the confirmations asked for here run out
  });

  it("two findings name one invoice that names nobody: its own page shows both, and the rejection works there", async () => {
    const db = ledgers.get(A.id)!, third = await upload(bill("Duinzicht Handel B.V.", `ZV-${5000 + n}`, "NL75 RABO 0123 4567 89"));
    // The state as it can be left: no hold stands, the genuine invoice and the third each carry a finding that names the copy.
    const clone = (of: string | null) => JSON.stringify(of ? [{ code: "invoice_clone", level: "review", detail: "the same number and total", of, other_supplier: true }] : []);
    expect([genuine, copy, third].flatMap((id) => openCloneHolds(db, id))).toEqual([]);
    for (const [id, of] of [[genuine, copy], [third, copy], [copy, null]] as const) db.prepare("UPDATE ap_invoices SET findings_json = ?, status = 'needs_review' WHERE id = ?").run(clone(of), id);
    expect(await held(genuine)).toEqual([copy]);
    // From the genuine invoice's page it is refused, for the third is not on it; the page leads to the copy's own.
    const p = page(s1, A.ownerPasskey), e = await p.reject(copy, [genuine, copy], undefined, genuine).ask(REASON).then(() => null, (x: Error & { open?: string }) => x);
    expect([e!.open, p.asked(), p.acts()]).toEqual([copy, 0, []]);
    expect((await held(copy)).sort()).toEqual([genuine, third].sort());
    const there = p.reject(copy, [copy, ...(await held(copy))], undefined, copy);
    expect([...(await there.ask(REASON))!.frees!].sort()).toEqual([genuine, third].sort());
    expect((await there.confirm()).done).toBeTruthy();
    expect((await item(copy)).status).toBe("rejected");
    later(6); // the confirmations asked for here run out
  });

  it("a cancelled prompt sends nothing, and the same confirmation can be tapped again", async () => {
    let first = true;
    const p = page(s1, A.ownerPasskey, { prompt: async (sign) => { if (first) { first = false; throw Object.assign(new Error("no"), { name: "NotAllowedError" }); } return sign(); } });
    const act = p.reject(copy, [genuine, copy]);
    await act.ask(REASON);
    expect(await act.confirm()).toMatchObject({ stopped: "cancelled" });
    expect(p.acts()).toEqual([]);
    await untouched();
    expect((await act.confirm()).done).toBeTruthy();
  });

  it("a change of mind while the prompt is open: the prompt ends, and a passkey that still answers is not sent", async () => {
    let aborted = false, answer: (() => void) | null = null;
    // A browser that ignores the abort and answers anyway: the page still sends nothing.
    const p = page(s1, A.ownerPasskey, { prompt: (sign, signal) => new Promise((ok) => { signal.addEventListener("abort", () => { aborted = true; }); answer = () => ok(sign()); }) });
    const act = p.reject(copy, [genuine, copy]);
    await act.ask(REASON);
    const open = act.confirm();
    await vi.waitFor(() => expect(answer).not.toBeNull());
    act.drop();
    expect(aborted).toBe(true);
    answer!();
    expect(await open).toMatchObject({ stopped: "replaced" });
    expect(p.acts()).toEqual([]);
    await untouched();
  });

  it("a page the person left while the prompt was open sends nothing", async () => {
    let here = true;
    const p = page(s1, A.ownerPasskey, { prompt: async (sign) => { here = false; return sign(); } });
    const act = p.reject(copy, [genuine, copy], () => here);
    await act.ask(REASON);
    expect(await act.confirm()).toMatchObject({ stopped: "replaced" });
    expect(p.acts()).toEqual([]);
    await untouched();
  });

  it("the invoices it sets free change before it is sent: 403 in the server's words, nothing changed, and asking again shows the new list", async () => {
    const p = page(s1, A.ownerPasskey), act = p.reject(copy, [genuine, copy]);
    expect((await act.ask(REASON))!.frees).toEqual([genuine]);
    const third = await upload(bill("Duinzicht Handel B.V.", `ZV-${5000 + n}`, "NL75 RABO 0123 4567 89"));
    const out = await act.confirm();
    expect(out).toMatchObject({ refused: true, error: { status: 403 } });
    expect(out.error!.message).toMatch(/the invoices it sets free changed since/);
    expect((await item(copy)).status).not.toBe("rejected");
    await expect(act.ask(REASON)).rejects.toThrow(third); // not on this page yet: never signed
    const again = page(s1, A.ownerPasskey).reject(copy, [genuine, copy, third]);
    expect([...(await again.ask(REASON))!.frees!].sort()).toEqual([genuine, third].sort());
  });

  it("an expired confirmation: refused, nothing changed", async () => {
    const p = page(s1, A.ownerPasskey, { answer: async (r, real) => { if (r.path.endsWith("/rejection")) later(6); return real(); } });
    const act = p.reject(copy, [genuine, copy]);
    await act.ask(REASON);
    const out = await act.confirm();
    expect(out).toMatchObject({ refused: true, same: true, error: { status: 403 } });
    expect(out.error!.message).toMatch(/expired/);
    await untouched();
  });

  it("a freeze between the words and the passkey: its own refusal, not a lost answer, and nothing changed", async () => {
    const p = page(s1, A.ownerPasskey), act = p.reject(copy, [genuine, copy]);
    await act.ask(REASON);
    await setFreeze(c.env.sql, { on: true, by: "ops", reason: "a drill", now: c.clock.now });
    try {
      const out = await act.confirm();
      expect(out).toMatchObject({ refused: true, same: true, error: { status: 503, code: "platform_frozen" } });
      expect(out.lost).toBeUndefined();
      await expect(act.ask(REASON)).rejects.toMatchObject({ status: 503 });
    } finally { await setFreeze(c.env.sql, { on: false, by: "ops", reason: "over", now: c.clock.now }); }
    await untouched();
  });

  it("a person who is no owner, and another company's owner", async () => {
    const p = page(await signIn(c, "northwind", clerk.passkey), clerk.passkey);
    await expect(p.reject(copy, [genuine, copy]).ask(REASON)).rejects.toMatchObject({ status: 403 });
    await expect(p.release(copy, genuine).ask("called both suppliers")).rejects.toMatchObject({ status: 403 });
    await expect(p.bank("ben_1").ask("NL02 ABNA 0123 4567 89")).rejects.toMatchObject({ status: 403 });
    expect([p.asked(), p.acts()]).toEqual([0, []]);
    // Bravo's engine is its own: whatever it answers about this id, Northwind's invoices stand as they stood.
    const b = page(await signIn(c, "bravo", B.ownerPasskey), B.ownerPasskey).reject(copy, [genuine, copy]);
    const theirs = await b.ask(REASON).catch(() => null);
    if (theirs) { expect(theirs.frees).toEqual([]); expect((await b.confirm()).done).toBeUndefined(); }
    await untouched();
  });
});

describe("an answer that was lost", () => {
  it("is said to be lost, with what the engine has now: done, not done, or not readable", async () => {
    const gone = () => new TypeError("Failed to fetch");
    // It never arrived.
    const never = page(s1, A.ownerPasskey, { answer: async (r, real) => { if (r.path.endsWith("/rejection")) throw gone(); return real(); } }).reject(copy, [genuine, copy]);
    await never.ask(REASON);
    const a = await never.confirm();
    expect(a.lost).toBe(true);
    expect((JSON.parse(a.now!) as [string])[0]).not.toBe("rejected");
    // Nothing can be read either.
    let off = false;
    const dark = page(s1, A.ownerPasskey, { answer: async (r, real) => { if (r.path.endsWith("/rejection")) off = true; if (off) throw gone(); return real(); } }).reject(copy, [genuine, copy]);
    await dark.ask(REASON);
    expect(await dark.confirm()).toMatchObject({ lost: true, now: null });
    await untouched();
    // It was done and the answer was lost.
    const done = page(s1, A.ownerPasskey, { answer: async (r, real) => { const x = await real(); if (r.path.endsWith("/rejection")) throw gone(); return x; } }).reject(copy, [genuine, copy]);
    await done.ask(REASON);
    const b = await done.confirm();
    expect(b.lost).toBe(true);
    expect((JSON.parse(b.now!) as [string])[0]).toBe("rejected");
  });
});

describe("a release's second step", () => {
  it("shows the two invoices the page itself signs for, whatever the server's sentence names", async () => {
    const act = page(s1, A.ownerPasskey, { answer: async (r, real) => (r.path.endsWith("/challenge") ? { ...(await real()), says: { en: "You record that AP-1 and AP-2 are both genuine.", nl: "" } } : real()) }).release(copy, genuine);
    expect((await act.ask("called both suppliers on our own numbers"))!.pair).toEqual([copy, genuine]);
    act.drop();
    await untouched();
  });
});

describe("the acts", () => {
  it("rejects the copy: the engine's words and the exact list first, one passkey, one request; the other one is set free", async () => {
    const p = page(s1, A.ownerPasskey), act = p.reject(copy, [genuine, copy]);
    const h = (await act.ask(REASON))!;
    expect(h.frees).toEqual([genuine]);
    expect(h.says).toContain(`Rejecting ${copy} lets ${genuine} be paid`);
    expect([p.asked(), p.acts()]).toEqual([0, []]); // the words come before the prompt
    expect((await act.confirm()).done).toMatchObject({ invoice: { id: copy, status: "rejected" } });
    expect(p.asked()).toBe(1);
    expect(p.acts().map((r) => r.path)).toEqual([`/v1/engine/invoices/${copy}/rejection`]);
    expect((await item(copy)).status).toBe("rejected");
    expect(await held(genuine)).toEqual([]);
  });
  it("releases both", async () => {
    const act = page(s1, A.ownerPasskey).release(copy, genuine);
    const h = (await act.ask("called both suppliers on our own numbers"))!;
    expect(h.says).toContain(copy); expect(h.says).toContain(genuine);
    // The server's words are not part of what is signed: the page shows the two invoices from its own act as well.
    expect([h.pair, h.frees]).toEqual([[copy, genuine], null]);
    expect((await act.confirm()).done).toBeTruthy();
    expect([await held(genuine), await held(copy)]).toEqual([[], []]);
  });
  it("asks the bank about the account on file only; with no Airwallex the engine says it did not ask, and no answer is made up", async () => {
    const payees = async (key: string) => (await c.req("GET", "/v1/engine/payees", { key })).json as { on: boolean; items: { beneficiary_id: string; name: string; iban_last4: string; bank: unknown; no_match: boolean; not_asked: object | null }[] };
    const mine = await payees(A.session), p = mine.items.find((x) => x.name === "Bergtex Textil GmbH")!;
    expect(p).toMatchObject({ iban_last4: "3000", bank: null, no_match: false });
    // The last four only: never the account, nor its hash.
    expect(JSON.stringify(mine)).not.toMatch(/[A-Z]{2}\d{2} ?[A-Z0-9]{4} ?\d{4}|sha256|details/);
    const act = page(s1, A.ownerPasskey).bank(p.beneficiary_id);
    const h = (await act.ask("DE89 3704 0044 0532 0130 00"))!;
    expect(h.says).toContain("3000"); expect(h.says).toContain("Bergtex Textil GmbH");
    const out = await act.confirm();
    expect(out).toMatchObject({ refused: true, error: { status: 409 } });
    expect(out.error!.message).toMatch(/not asked/);
    expect((await payees(A.session)).items.find((x) => x.beneficiary_id === p.beneficiary_id)!.bank).toBeNull();
    // Another account than the one on file is refused by the engine; nothing was asked.
    const other = page(s1, A.ownerPasskey).bank(p.beneficiary_id);
    await other.ask("NL02 ABNA 0123 4567 89");
    expect(await other.confirm()).toMatchObject({ refused: true });
    // Bravo's list is its own.
    expect((await payees(await signIn(c, "bravo", B.ownerPasskey))).items.every((x) => x.not_asked === null)).toBe(true);
  });
  it("never asks for the five-minute step-up, which would cover any act in its window, and touches no payment route", () => {
    expect(HOLDS_JS).not.toMatch(/stepUp|step-up'|\/approve|\/pay'/);
  });
});

describe("no signature is taken on a payment held as a copy (409 copy_held)", () => {
  const phone = new FakeAuthenticator();
  let counter = 0;
  type Filed = { id: string; terms_sha256: string; challenge: string };
  const file = async (id: string) => { const r = await c.req("POST", `/v1/engine/invoices/${id}/pay`, { key: s1 }); expect(r.status, JSON.stringify(r.json)).toBe(200); return r.json.proposal as Filed; };
  const sign = (p: Filed) => c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: s1, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
  const copyHeld = async (p: Filed) => (await c.req("GET", `/v1/engine/proposals/${p.id}`, { key: s1 })).json.proposal as { status: string; copy_held?: true };
  /** The n-th supplier on file, with its own account: their bill with this number. */
  const onFile = async (n: number, no: string, sub = 400, issued = "07-11-2026") => {
    const s = ((await c.req("GET", "/v1/engine/suppliers", { key: s1 })).json.items as { name: string; iban: string; bic: string }[])[n]!;
    return `${s.name}\nBTW-nummer: NL123456789B01\nFactuur\nFactuurnummer: ${no}\nFactuurdatum: ${issued}\nVervaldatum: 08-01-2027\nSubtotaal € ${sub},00\nBTW 21% € ${(sub * 21) / 100},00\nTotaal te betalen € ${sub + (sub * 21) / 100},00\nIBAN: ${s.iban}\nBIC: ${s.bic}\nBetalingskenmerk: ${no}`;
  };
  beforeAll(async () => {
    s1 = await signIn(c, "northwind", A.ownerPasskey); // a new approval key needs a session a few minutes old at most
    const st = await c.req("POST", "/v1/engine/passkey/start", { key: s1 });
    expect((await c.req("POST", "/v1/engine/passkey/finish", { key: s1, body: { code: st.json.code, credential: phone.register({ challenge: st.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
  });

  it("the server refuses the approval before anything is stored; once the copy is rejected the bill can be signed", async () => {
    const real = await upload(EN), p = await file(real);
    const fake = await upload(EN.replace("Bergtex Textil GmbH\nTextilweg 4, 72760 Reutlingen\nVAT ID: DE123456789", "Weber Textilhandel GmbH\nMarktplatz 1, 10115 Berlin").replace("IBAN: DE89 3704 0044 0532 0130 00\nBIC: COBADEFFXXX", "IBAN: DE02 1203 0000 0000 2020 51\nBIC: BYLADEM1001"));
    expect((await c.req("GET", `/v1/engine/proposals/${p.id}`, { key: s1 })).json.proposal).toMatchObject({ status: "PENDING_APPROVAL", copy_held: true });
    const r = await sign(p);
    expect([r.status, r.json.code]).toEqual([409, "copy_held"]);
    expect(String(r.json.error)).toMatch(/Nothing was signed/);
    const db = ledgers.get(A.id)!;
    expect(db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(p.id)).toEqual({ status: "PENDING_APPROVAL" });
    for (const t of ["approvals", "cosignatures"]) expect(db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE proposal_id = ?`).get(p.id), t).toEqual({ n: 0 });
    const act = page(s1, A.ownerPasskey).reject(fake, [real, fake]);
    await act.ask(REASON);
    expect((await act.confirm()).done).toBeTruthy();
    const now = (await item(real)).status, q = now === "waiting_cfo" ? p : await file(real);
    expect((await sign(q)).json.status).toBe("approved");
  });

  it("once both are released, the held bill can be signed (release, then sign)", async () => {
    const [one, two] = [0, 1];
    s1 = await signIn(c, "northwind", A.ownerPasskey);
    const x = await upload(await onFile(one, "RS-7101")), p = await file(x);
    const y = await upload(await onFile(two, "RS-7101"));
    expect(await copyHeld(p)).toMatchObject({ status: "PENDING_APPROVAL", copy_held: true });
    expect([(await sign(p)).json.code]).toEqual(["copy_held"]);
    const act = page(s1, A.ownerPasskey).release(x, y);
    await act.ask("called both suppliers on the numbers in our contracts");
    expect((await act.confirm()).done).toBeTruthy();
    const q = (await item(x)).status === "waiting_cfo" ? p : await file(x);
    expect((await copyHeld(q)).copy_held).toBeUndefined();
    expect((await sign(q)).json.status).toBe("approved");
  });

  it("a rejected invoice's own hold never reaches its supplier's bill sent again: that bill waits for a person first (X held against Y, X expired and rejected, Z sent, Z and Y released)", async () => {
    // The copy-last review's item 1, through the routes. The hold on X (against Y) stays open when an owner rejects X:
    // only the holds naming X end (src/ap/inbox.ts afterCloneRejected). It matches any payment that names X's number and
    // supplier, so the review asked whether the same bill sent again as Z is held by it (copy_held) after Z and Y are
    // released. It is not: Z is a copy of a rejected invoice, so the Checker sends it to a person (rejected_before,
    // src/ap/checkerCore.ts) before anything can be filed, and no route clears that; Z is never filed, so the old hold
    // never decides about it. What the old hold still refuses is a payment of X's own rejected bill; nothing shows it.
    const [one, two] = [0, 1];
    const db = ledgers.get(A.id)!;
    s1 = await signIn(c, "northwind", A.ownerPasskey);
    // X filed, then Y with the same number and total from another supplier: X's payment is held against Y.
    const x = await upload(await onFile(one, "RS-7202", 500)), px = await file(x);
    const y = await upload(await onFile(two, "RS-7202", 500));
    expect(await copyHeld(px)).toMatchObject({ copy_held: true });
    // X's request runs out; the engine follows it: back to a person, still held.
    db.prepare("UPDATE proposals SET expires_at = ? WHERE proposal_id = ?").run(new Date(c.clock.now.getTime() - 60_000).toISOString(), px.id);
    expect((await c.req("POST", "/v1/engine/sync", { key: s1 })).status).toBe(200);
    expect((await item(x)).status).toBe("needs_review");
    // An owner rejects X: the rejection's list is the whole truth (what it sets free), signed as shown.
    const rej = page(s1, A.ownerPasskey).reject(x, [x, y]);
    const h = (await rej.ask(REASON))!;
    expect(h.frees).toEqual([y]);
    expect((await rej.confirm()).done).toMatchObject({ invoice: { id: x, status: "rejected" } });
    const open = () => db.prepare("SELECT invoice_id, other_invoice_id FROM ap_clone_holds WHERE released_at IS NULL AND invoice_id = ?").all(x);
    expect(open()).toEqual([{ invoice_id: x, other_invoice_id: y }]); // the hold on X stays
    // The supplier sends the bill again as Z; Z and Y are checked with both suppliers and released.
    const z = await upload(await onFile(one, "RS-7202", 500, "09-11-2026")); // a new document: the date it was sent again
    expect(z).not.toBe(x);
    const rel = page(s1, A.ownerPasskey).release(z, y);
    await rel.ask("called both suppliers on the numbers in our contracts");
    expect((await rel.confirm()).done).toBeTruthy();
    // No card shows X with Y or Z any more.
    expect([await held(z), await held(y)]).toEqual([[], []]);
    // Z waits for a person because X was rejected, before anything could be filed: never copy_held.
    expect((await item(z)).status).toBe("needs_review");
    const zFindings = (db.prepare("SELECT findings_json FROM ap_invoices WHERE id = ?").get(z) as { findings_json: string }).findings_json;
    expect((JSON.parse(zFindings) as { code: string; of?: string }[]).filter((f) => f.code === "rejected_before")).toMatchObject([{ of: x }]);
    const filedZ = await c.req("POST", `/v1/engine/invoices/${z}/pay`, { key: s1 });
    expect(filedZ.status).toBe(409);
    expect([filedZ.json.code, String(filedZ.json.error)]).toEqual(["conflict", expect.stringMatching(/is needs review, not ready to pay: .*was rejected by a person/)]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE json_extract(terms_json, '$.invoice_no') LIKE 'RS-7202%' AND status IN ('PENDING_APPROVAL', 'APPROVED')").get()).toEqual({ n: 0 });
    // And the old hold on X holds Y no more: released, Y is ready (its payment is matched by its own number and supplier,
    // never by X's), and nothing shows X.
    expect((await item(y)).status).toBe("ready");
    expect(open()).toEqual([{ invoice_id: x, other_invoice_id: y }]);
  });
});
