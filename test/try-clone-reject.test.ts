// A /try visitor rejects an invoice that another supplier's invoice names as a possible copy (round 7, the fifth
// review's item 4). Rejecting it ends that other invoice's hold, so the visitor confirms with the demo company's own
// passkey (Face ID) over a one-time challenge for this rejection; never a terminal code, which a visitor has none of.
// Refusals first: without the passkey the answer names the next step and no terminal; a signature over another
// challenge is refused; nothing is rejected. Then the visitor's own passkey over this rejection's challenge rejects it,
// and a second use of the same confirmation is refused. Test money, the stand-in bank.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ADMIN_TOKEN, ORIGIN, RP, testCloud, type TestCloud } from "./support/cloud.js";

interface Inv { id: string; status: string; findings: { code: string; of?: string; other_supplier?: boolean }[] }
let c: TestCloud;
let s: string;
const phone = new FakeAuthenticator();
let counter = 0;
let first = "";
let second = "";

beforeAll(async () => {
  c = testCloud({ engine: true, tryIt: {} });
  expect((await c.req("POST", "/v1/try/admin", { key: ADMIN_TOKEN, body: { op: "set", key: "starts", value: "on" } })).status).toBe(200);
  const token = (await c.req("POST", "/v1/try/admin", { key: ADMIN_TOKEN, body: { op: "token", pool: "jury", until: new Date(c.clock.now.getTime() + 3_600_000).toISOString() } })).json.token as string;
  const started = await c.req("POST", "/v1/try/start", { body: { token }, headers: { "cf-connecting-ip": "203.0.113.91" } });
  s = started.json.session as string;
  expect(s, JSON.stringify(started.json)).toBeTruthy();
  const st = await c.req("POST", "/v1/engine/passkey/start", { key: s });
  await c.req("POST", "/v1/engine/passkey/finish", { key: s, body: { code: st.json.code, credential: phone.register({ challenge: st.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
  const sup = (await c.req("GET", "/v1/engine/suppliers", { key: s })).json.items as { key: string; iban: string }[];
  const day = (o: number) => new Date(Date.now() + o * 86_400_000).toISOString().slice(0, 10);
  const compose = async (i: number) => {
    const r = await c.req("POST", "/v1/engine/compose", { key: s, body: { supplier_key: sup[i]!.key, invoice_no: "DUP-7001", amount: "700.00", issue_date: day(0), due_date: day(14), iban: sup[i]!.iban } });
    expect(r.json.kind, JSON.stringify(r.json)).toBe("invoice");
    return (r.json.invoice as Inv).id;
  };
  first = await compose(0);
  second = await compose(1);
});
afterAll(() => c.close());

const inv = async (id: string) => ((await c.req("GET", "/v1/engine/invoices", { key: s })).json.items as Inv[]).find((x) => x.id === id)!;
const status = async (id: string) => (await inv(id)).status;

describe("a /try visitor's Reject of an invoice another supplier's invoice names", () => {
  it("the second names the first as a possible copy", async () => {
    expect((await inv(second)).findings.map((f) => f.code)).toContain("possible_duplicate");
    expect(await status(second)).not.toBe("ready");
  });

  it("without the passkey: asked for it in plain words, with the next step and a challenge; never a terminal code; nothing rejected", async () => {
    const r = await c.req("POST", `/v1/engine/invoices/${first}/reject`, { key: s });
    expect(r.status).toBe(409);
    expect(r.json).toMatchObject({ code: "passkey_needed", challenge: expect.any(String) });
    expect(String(r.json.error)).toMatch(/Another invoice has the same number and total\..*confirm with your passkey/);
    expect(String(r.json.error)).not.toMatch(/terminal|code shown/);
    expect(await status(first)).not.toBe("rejected");
  });

  it("a signature over another challenge is refused, and nothing is rejected", async () => {
    await c.req("POST", `/v1/engine/invoices/${first}/reject`, { key: s });
    const credential = phone.sign({ challenge: Buffer.from("something else").toString("base64url"), origin: ORIGIN, rpId: RP, counter: ++counter });
    const r = await c.req("POST", `/v1/engine/invoices/${first}/reject`, { key: s, body: { credential } });
    expect(r.status).toBe(409);
    expect(String(r.json.error)).toMatch(/passkey/);
    expect(await status(first)).not.toBe("rejected");
  });

  it("the visitor's own passkey over this rejection's challenge rejects it", async () => {
    const ask = await c.req("POST", `/v1/engine/invoices/${first}/reject`, { key: s });
    const credential = phone.sign({ challenge: ask.json.challenge as string, origin: ORIGIN, rpId: RP, counter: ++counter });
    const ok = await c.req("POST", `/v1/engine/invoices/${first}/reject`, { key: s, body: { credential } });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect(await status(first)).toBe("rejected");
    // Used once: the same confirmation sent again finds nothing to confirm.
    expect((await c.req("POST", `/v1/engine/invoices/${first}/reject`, { key: s, body: { credential } })).status).toBe(409);
  });

  it("a confirmation made for one invoice does not reject another", async () => {
    const sup = (await c.req("GET", "/v1/engine/suppliers", { key: s })).json.items as { key: string; iban: string }[];
    const day = (o: number) => new Date(Date.now() + o * 86_400_000).toISOString().slice(0, 10);
    const ids: string[] = [];
    for (const i of [0, 1]) ids.push(((await c.req("POST", "/v1/engine/compose", { key: s, body: { supplier_key: sup[i]!.key, invoice_no: "DUP-7002", amount: "710.00", issue_date: day(0), due_date: day(14), iban: sup[i]!.iban } })).json.invoice as Inv).id);
    const [a, b] = ids as [string, string];
    const forA = await c.req("POST", `/v1/engine/invoices/${a}/reject`, { key: s });
    await c.req("POST", `/v1/engine/invoices/${b}/reject`, { key: s });
    const credential = phone.sign({ challenge: forA.json.challenge as string, origin: ORIGIN, rpId: RP, counter: ++counter });
    const r = await c.req("POST", `/v1/engine/invoices/${b}/reject`, { key: s, body: { credential } });
    expect(r.status).toBe(409);
    expect(String(r.json.error)).toMatch(/the passkey did not sign this rejection/);
    expect(await status(b)).not.toBe("rejected");
  });
});
