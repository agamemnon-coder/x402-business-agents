// The number a call-back is made on (src/engine/callbacks.ts) is one from before the change. For a new supplier the
// change is the supplier's filing, which comes after its bill: a person may put a number on file in between, their own
// included. That is allowed (the first number has to come from somewhere), but whoever calls must be told.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { pdfOf } from "./fakes/pdf.js";
import { stepUpHeaders, signIn, testCloud, addPerson, ORIGIN, RP, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { MESSAGES } from "../src/ui/i18n.js";

const VENDOR = "Eigen Zaak B.V.";
const BILL = `${VENDOR}
BTW-nummer: NL123456789B01
Factuur
Factuurnummer: EZ-1
Factuurdatum: 07-11-2026
Vervaldatum: 08-01-2027
Subtotaal € 400,00
BTW 21% € 84,00
Totaal te betalen € 484,00
IBAN: BE68539007547034
BIC: GKCCBEBB
Betalingskenmerk: EZ-1`;
const MOBILE = { vendor: VENDOR, kind: "phone", value: "+31 6 1111 2222", source: "contract" };
let c: TestCloud, t: TestTenant, cfo: TestPerson, own = "", counter = 0;
const key = new FakeAuthenticator();
const later = async (min: number) => { c.clock.now = new Date(c.clock.now.getTime() + min * 60_000); vi.setSystemTime(c.clock.now); own = await signIn(c, "northwind", t.ownerPasskey); cfo.session = await signIn(c, "northwind", cfo.passkey); };

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  c = testCloud({ engine: true });
  vi.setSystemTime(c.clock.now);
  t = await c.tenant("northwind");
  own = t.session;
  cfo = await addPerson(c, "northwind", own, "cfo", "Carla CFO");
  const s = await c.req("POST", "/v1/engine/passkey/start", { key: cfo.session });
  expect((await c.req("POST", "/v1/engine/passkey/finish", { key: cfo.session, body: { code: s.json.code, credential: key.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
});
afterEach(() => { c.close(); vi.useRealTimers(); });

const number = async () => expect((await c.req("POST", "/v1/engine/supplier-contacts", { key: own, headers: await stepUpHeaders(c, own, t.ownerPasskey), body: MOBILE })).status).toBe(201);
const bill = async () => {
  const r = await c.req("POST", "/v1/engine/documents", { key: own, body: { filename: "EZ-1.pdf", base64: Buffer.from(await pdfOf(BILL)).toString("base64") } });
  return (r.json.invoice as { id: string }).id;
};
/** The supplier filed by the owner and signed by the CFO: what the call-back page is given for its account. */
async function waiting(id: string): Promise<{ account_id: string; contact: Record<string, unknown> }> {
  const a = await c.req("POST", `/v1/engine/invoices/${id}/supplier`, { key: own, body: { how: "Called the finance desk on the number in our 2025 contract", street: "Havenweg 1", city: "Vlissingen", postcode: "4381 AA" } });
  const p = a.json.proposal as { id: string; terms_sha256: string; challenge: string };
  expect(a.status, JSON.stringify(a.json)).toBe(201);
  const s = await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: cfo.session, body: { terms_sha256: p.terms_sha256, credential: key.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
  expect(s.status, JSON.stringify(s.json)).toBe(200);
  return ((await c.req("GET", "/v1/engine/callbacks", { key: cfo.session })).json.waiting as { account_id: string; contact: Record<string, unknown> }[])[0]!;
}

it("a number put on file after the bill came says so, on the queue and on the open task", async () => {
  const id = await bill();
  await later(60);
  await number();
  await later(1);
  const w = await waiting(id);
  expect(w.contact).toMatchObject({ value: MOBILE.value, added_after: id });
  const o = await c.req("POST", "/v1/engine/callbacks/open", { key: cfo.session, body: { account: w.account_id } });
  expect((o.json.task as { contact: unknown }).contact).toMatchObject({ added_after: id });
});

it("a number on file before the bill came carries no such words", async () => {
  await number();
  await later(60);
  expect((await waiting(await bill())).contact).not.toHaveProperty("added_after");
});

it("the console says it in both languages", () => {
  for (const words of [MESSAGES.en, MESSAGES.nl] as Record<string, string>[]) expect(words["cs.cb.added_after"]).toMatch(/\{id\}/);
});
