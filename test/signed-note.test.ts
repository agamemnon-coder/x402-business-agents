// The note of a signed payment (src/policy/signedNote.ts, cloud/src/consoleNote.ts): only a payment a person signed has
// one, it names only the signatures that are stored over exactly its terms, the account is masked, and nothing is drawn
// once the terms no longer hash to what was signed. Check, run as the page runs it, says so when one value differs.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APPROVE_TERMS_JS } from "../cloud/src/approveView.js";
import { NOTE_JS, NOTE_WORDS } from "../cloud/src/consoleNote.js";
import type { SignedNote } from "../src/policy/signedNote.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { ORIGIN, RP, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

interface P { id: string; status: string; terms_sha256: string; challenge: string; signed_note?: SignedNote }
let c: TestCloud, A: TestTenant, B: TestTenant, p: P;
const phone = new FakeAuthenticator("platform");
const get = async (id: string, key = A.session) => c.req("GET", `/v1/engine/proposals/${id}`, { key });

beforeAll(async () => {
  c = testCloud({ engine: true });
  A = await c.tenant("northwind"); B = await c.tenant("other-co");
  const start = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
  expect((await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: start.json.code, credential: phone.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
  expect((await c.req("POST", "/v1/engine/documents", { key: A.session, body: { filename: "b.pdf", mime: "application/pdf", base64: Buffer.from(await pdfOf(EN)).toString("base64") } })).status).toBe(200);
  p = (await c.req("POST", "/v1/engine/invoices/AP-0001/pay", { key: A.session })).json.proposal as P;
});
afterAll(() => c.close());

describe("the note of a signed payment", () => {
  it("is absent before a person signs", async () => {
    expect(p.status).toBe("PENDING_APPROVAL");
    expect((await get(p.id)).json.proposal).not.toHaveProperty("signed_note");
  });

  it("carries what was signed once it is, the account masked, only the signature there is", async () => {
    const r = await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: A.session, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: 1 }) } });
    expect(r.json, JSON.stringify(r.json)).toMatchObject({ status: "approved" });
    const now = (await get(p.id)).json.proposal as P;
    const terms = JSON.parse(((await c.req("GET", `/v1/engine/proposals/${p.id}/terms`, { key: A.session })).json as { canonical: string }).canonical) as Record<string, string>;
    expect(now.signed_note).toMatchObject({ proposal_id: p.id, amount: terms.amount, currency: terms.currency, terms_sha256: p.terms_sha256, signatures: ["passkey"], test_money: true });
    expect(now.signed_note!.account_ending).toMatch(/^[A-Z0-9]{4}$/);
    expect(JSON.stringify(now.signed_note)).not.toMatch(/[A-Z]{2}\d{2}[A-Z0-9]{10,}|credential|approver/);
  });

  it("another company cannot read it", async () => {
    const r = await get(p.id, B.session);
    expect(JSON.stringify(r.json)).not.toContain(p.terms_sha256);
  });

  it("Check matches the untouched note, and refuses a note with one cent, another payee or another account", async () => {
    // The page's own two functions, as the page runs them.
    const same = /const snSame=[^\n]+/.exec(NOTE_JS)![0];
    const { avCheck, snSame } = new Function(`${APPROVE_TERMS_JS};${same};return {avCheck,snSame}`)() as { avCheck(v: unknown, p: unknown): Promise<{ ok: boolean; hash?: string; terms: unknown }>; snSame(n: SignedNote, t: unknown): boolean };
    const v = (await c.req("GET", `/v1/engine/proposals/${p.id}/terms`, { key: A.session })).json as { canonical: string };
    const now = (await get(p.id)).json.proposal as P, n = now.signed_note!;
    const r = await avCheck(v, now);
    expect(r).toMatchObject({ ok: true, hash: n.terms_sha256 });
    expect(snSame(n, r.terms)).toBe(true);
    expect(snSame({ ...n, amount: (Number(n.amount) + 0.01).toFixed(2) }, r.terms)).toBe(false);
    expect(snSame({ ...n, payee: `${n.payee} BV` }, r.terms)).toBe(false);
    expect(snSame({ ...n, account_ending: "0000" }, r.terms)).toBe(false);
    expect(await avCheck({ ...v, canonical: v.canonical.replace(n.amount, (Number(n.amount) + 0.01).toFixed(2)) }, now)).toMatchObject({ ok: false });
  });

  it("says it is test money, in both languages, and has every word in both", () => {
    expect(NOTE_WORDS.en.sandbox).toBe("Sandbox. Test money, not legal tender.");
    expect(Object.keys(NOTE_WORDS.nl)).toEqual(Object.keys(NOTE_WORDS.en));
  });
});
