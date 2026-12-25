// A new supplier named with the words of one on file ("Zeeland Verpakkingen Services" beside "Zeeland Verpakkingen"): it
// may be another firm, so nothing is held, but the CFO who signs its account is told (src/policy/fraudCore.ts nearSuppliers).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { pdfOf } from "./fakes/pdf.js";
import { signIn, testCloud, addPerson, ORIGIN, RP, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";

const VENDOR = "Eigen Zaak B.V.";
const billOf = (vendor: string, no: string, iban: string, bic: string) => `${vendor}
BTW-nummer: NL123456789B01
Factuur
Factuurnummer: ${no}
Factuurdatum: 07-11-2026
Vervaldatum: 08-01-2027
Subtotaal € 400,00
BTW 21% € 84,00
Totaal te betalen € 484,00
IBAN: ${iban}
BIC: ${bic}
Betalingskenmerk: ${no}`;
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


async function filed(vendor: string, no: string, iban: string, bic: string) {
  const u = await c.req("POST", "/v1/engine/documents", { key: own, body: { filename: `${no}.pdf`, base64: Buffer.from(await pdfOf(billOf(vendor, no, iban, bic))).toString("base64") } });
  const a = await c.req("POST", `/v1/engine/invoices/${(u.json.invoice as { id: string }).id}/supplier`, { key: own, body: { how: "Called the finance desk on the number in our 2025 contract", street: "Havenweg 1", city: "Vlissingen", postcode: "4381 AA" } });
  expect(a.status, JSON.stringify(a.json)).toBe(201);
  return a.json.proposal as { id: string; terms_sha256: string; challenge: string; warnings: string[] };
}

it("tells whoever signs, and still lets them sign", async () => {
  const sign = (p: { id: string; terms_sha256: string; challenge: string }) => c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: cfo.session, body: { terms_sha256: p.terms_sha256, credential: key.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
  const first = await filed(VENDOR, "EZ-1", "BE68539007547034", "GKCCBEBB");
  expect(first.warnings.join(" ")).not.toMatch(/looks like|lijkt op/);
  expect((await sign(first)).status).toBe(200);
  await later(60);
  const second = await filed("Eigen Zaak Services B.V.", "EZS-1", "DE02100100100006820101", "PBNKDEFFXXX");
  expect(second.warnings.join(" ")).toMatch(/(looks like|lijkt op) Eigen Zaak B\.V\./);
  expect((await sign(second)).status).toBe(200);
});
