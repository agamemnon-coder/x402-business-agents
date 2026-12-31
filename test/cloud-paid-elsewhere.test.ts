// "I paid this at my own bank" through Purser Cloud's routes (24 Dec 2026; cloud/src/engine/outsideRoutes.ts). Refusals
// first, each with nothing changed: an API key, an account sign-in, a role without the scope, another company, a payment
// already filed or signed; and a bill with a real bank account that is opened again stays as blocked as it was. Then the
// acts, and what Shadow mode says of a closed bill. Test money, the stand-in bank.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SESSION_WRITE_ROUTES } from "../cloud/src/stepUp.js";
import { shadowOf } from "../cloud/src/valueRoutes.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { addPerson, listedSession, ORIGIN, RP, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

interface Bill { id: string; status: string; payable: boolean; findings: { code: string }[]; outside?: { closed: { how: string; paid_on: string | null } | null; can_close: boolean } }

let c: TestCloud, A: TestTenant, B: TestTenant, clerk: TestPerson, viewer: TestPerson, key: string;
const upload = async (text: string, t = A): Promise<Bill> => (await c.req("POST", "/v1/engine/documents", { key: t.key, body: { filename: "b.pdf", base64: Buffer.from(await pdfOf(text)).toString("base64") } })).json.invoice as Bill;
const bill = async (id: string, t = A): Promise<Bill> => ((await c.req("GET", "/v1/engine/invoices", { key: t.key })).json.items as Bill[]).find((i) => i.id === id)!;
/** Another bill of the same supplier: its own number and its own amounts, so it looks like a copy of none. */
const no = (n: number) => EN.replaceAll("BTX-2026-21", `BTX-2026-${n}`).replace("1,554.62", `${n * 10}.00`).replace("295.38", (n * 1.9).toFixed(2)).replace("1,850.00", (n * 11.9).toFixed(2));
const post = (path: string, session: string, body: object, headers: Record<string, string> = {}) => c.req("POST", `/v1/engine/invoices/${path}`, { key: session, headers, body });
const CLOSE = { how: "card", paid_on: "2026-11-01" };

beforeAll(async () => {
  c = testCloud({ engine: true });
  A = await c.tenant("northwind"); B = await c.tenant("bravo");
  await c.req("POST", "/v1/company", { key: A.session, body: { language: "en" } });
  clerk = await addPerson(c, "northwind", A.session, "clerk", "Sanne");
  viewer = await addPerson(c, "northwind", A.session, "viewer");
  key = A.key;
}, 60_000);
afterAll(() => c.close());

describe("who may say it", () => {
  it("a CFO, who signs, does not close bills: that is the owner's and the clerk's", async () => {
    // In the other company: a company with a CFO is one whose owner no longer signs.
    const O = await c.tenant("with-a-cfo"), cfo = await addPerson(c, "with-a-cfo", O.session, "cfo");
    const x = await upload(no(39), O);
    expect((await post(`${x.id}/paid-elsewhere`, cfo.session, CLOSE)).status).toBe(403);
    expect((await bill(x.id, O)).status).toBe("ready");
  });

  it("both acts are a person's session, never a key's", () => {
    for (const r of ["paid-elsewhere", "paid-elsewhere/reopen"]) expect(SESSION_WRITE_ROUTES.has(`POST /v1/engine/invoices/{id}/${r}`), r).toBe(true);
  });

  it("refuses a key, a viewer, an account sign-in, another company and a body that does not fit; the bill stays as it was", async () => {
    const x = await upload(no(31));
    expect(x).toMatchObject({ status: "ready", outside: { closed: null, can_close: true } });
    const oidc = await listedSession(c, { tenantId: A.id, userId: A.owner, role: "owner", via: "oidc" });
    for (const [path, body] of [["paid-elsewhere", CLOSE], ["paid-elsewhere/reopen", { note: "it was not" }]] as const) {
      expect((await post(`${x.id}/${path}`, key, body)).status, `key ${path}`).toBe(403);
      expect((await post(`${x.id}/${path}`, viewer.session, body)).status, `viewer ${path}`).toBe(403);
      expect((await post(`${x.id}/${path}`, oidc, body)).status, `google ${path}`).toBe(403);
      expect((await post(`${x.id}/${path}`, B.session, body)).status, `another company ${path}`).toBe(404);
    }
    for (const bad of [{}, { how: "bank" }, { how: "card", paid_on: "yesterday" }, { how: "card", by: "the CFO" }]) expect((await post(`${x.id}/paid-elsewhere`, clerk.session, bad)).status, JSON.stringify(bad)).toBe(400);
    expect((await post(`${x.id}/paid-elsewhere`, clerk.session, { how: "card", paid_on: "2030-01-01" })).status, "a day to come").toBe(409);
    expect(await bill(x.id)).toMatchObject({ status: "ready", outside: { closed: null } });
  });
});

describe("a bill already paid another way", () => {
  it("is refused once its payment is filed, and once it is signed", async () => {
    const x = await upload(no(32));
    const filed = await c.req("POST", `/v1/engine/invoices/${x.id}/pay`, { key: A.session });
    expect(filed.status).toBe(200);
    const p = filed.json.proposal as { id: string; terms_sha256: string; challenge: string };
    const r = await post(`${x.id}/paid-elsewhere`, clerk.session, CLOSE);
    expect(r.status).toBe(409);
    expect((await bill(x.id)).outside?.can_close ?? false).toBe(false);
    const phone = new FakeAuthenticator();
    const start = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
    const fin = await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: start.json.code, credential: phone.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) } }); expect(fin.status, JSON.stringify(fin.json)).toBe(200);
    const ok = await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: A.session, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: challengeFor(p.terms_sha256), origin: ORIGIN, rpId: RP, counter: 1 }) } });
    expect(ok.json, JSON.stringify(ok.json)).toMatchObject({ status: "approved" });
    expect((await post(`${x.id}/paid-elsewhere`, clerk.session, CLOSE)).status).toBe(409);
    expect((await bill(x.id)).status).toBe("paid");
  });

  it("closes the bill, is never filed or called paid by Purser, and holds a later copy", async () => {
    const x = await upload(no(34));
    const r = await post(`${x.id}/paid-elsewhere`, clerk.session, CLOSE);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ already: false, invoice: { status: "paid_elsewhere", payable: false, outside: { closed: { how: "card", paid_on: "2026-11-01" }, can_close: false } } });
    // Who said so is in the audit log, not in what every reader of the invoice gets.
    expect(JSON.stringify(r.json)).not.toContain(clerk.id);
    expect((await post(`${x.id}/paid-elsewhere`, clerk.session, CLOSE)).json).toMatchObject({ already: true });
    expect((await c.req("POST", `/v1/engine/invoices/${x.id}/pay`, { key: A.session })).status).toBe(409);
    const copy = await upload(`${no(34)}\nSecond copy`);
    expect(copy.status).not.toBe("ready");
    expect(copy.findings.map((f) => f.code)).toContain("duplicate");
    expect((await post(`${copy.id}/paid-elsewhere`, clerk.session, CLOSE)).status, "a copy is not a second bill to close").toBe(409);
  });

  it("Shadow mode reads it as paid by the company, never by Purser", () => {
    expect(shadowOf({ status: "paid_elsewhere", currency: "EUR", total: "10.00", unsure: false }, null, new Set(), null)).toMatchObject({ did: "marked_paid", match: "agree" });
    expect(shadowOf({ status: "paid_elsewhere", currency: "EUR", total: "10.00", unsure: false }, null, new Set(), null, { mark: "rejected" }).did).toBe("marked_paid");
  });

  it("opens again with a reason, and its payment is signed whatever the amount", async () => {
    const x = await upload(no(35));
    await post(`${x.id}/paid-elsewhere`, clerk.session, { how: "own_bank" });
    expect((await post(`${x.id}/paid-elsewhere/reopen`, clerk.session, {})).status).toBe(400);
    const r = await post(`${x.id}/paid-elsewhere/reopen`, clerk.session, { note: "wrong invoice" });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect((r.json.invoice as Bill).findings.map((f) => f.code)).toContain("opened_again");
    expect((await post(`${x.id}/paid-elsewhere/reopen`, clerk.session, { note: "again" })).status, "nothing left to open").toBe(409);
  });
});

describe("a sandbox company's own bill, with a real bank account", () => {
  // Made up, with a right check number, and not on the sandbox's list of test accounts (test/pilot-sandbox.test.ts): read as a real one.
  const REAL = "NL02ABNA0123456789";
  it("closes as paid at its own bank; opened again it is as blocked as before, and is never filed, signed or put in a bank file", async () => {
    const S = await c.tenant("own-bills", { pilot: true });
    const mine = { ...S, key: S.session };
    const x = await upload(no(51).replace("DE89 3704 0044 0532 0130 00", REAL), mine);
    expect(x).toMatchObject({ status: "blocked", payable: false, outside: { can_close: true } });
    expect(x.findings.map((f) => f.code)).toContain("sandbox_real_iban");
    const r = await post(`${x.id}/paid-elsewhere`, S.session, { how: "own_bank", paid_on: "2026-11-01" });
    expect(r.json, JSON.stringify(r.json)).toMatchObject({ invoice: { status: "paid_elsewhere", payable: false } });
    // Closed, it is not a stop: neither held nor stopped as fraud, and never paid by Purser.
    const back = await post(`${x.id}/paid-elsewhere/reopen`, S.session, { note: "the bank sent it back" });
    expect(back.json).toMatchObject({ invoice: { status: "blocked", payable: false } });
    expect((back.json.invoice as Bill).findings.map((f) => f.code)).toEqual(expect.arrayContaining(["sandbox_real_iban", "opened_again"]));
    expect((await c.req("POST", `/v1/engine/invoices/${x.id}/pay`, { key: S.session, body: {} })).status).toBe(409);
    expect((await c.req("POST", `/v1/engine/invoices/${x.id}/pay`, { key: S.session, body: { from: "own_bank" } })).status, "a file for the own bank").toBe(409);
    expect((await c.req("GET", "/v1/engine/invoices", { key: S.session })).json.items).toEqual([expect.objectContaining({ id: x.id, proposal: null })]);
  });
});
