// The bank file rail's read route in Purser Cloud (v1.7.0): GET /v1/engine/proposals/{id}/bank-file answers the file an
// approved bank_file_payment was executed as, and 404 when none was filed. It reads only: a GET never makes a file, so a
// payment proposal that was never executed as a bank file has none, and the caller's own company is the only one asked.
// The file's making, its guard and its sameness on a second request are test/bank-file.test.ts.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ORIGIN, RP, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant, B: TestTenant;
const phone = new FakeAuthenticator("platform");

beforeAll(async () => {
  c = testCloud({ engine: true, tryIt: {} });
  A = await c.tenant("northwind");
  B = await c.tenant("southwind");
  const start = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
  expect((await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: start.json.code, credential: phone.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
});
afterAll(() => c.close());

describe("GET /v1/engine/proposals/{id}/bank-file", () => {
  it("answers 404 for a payment that was never executed as a bank file, and for an unknown proposal; a read makes nothing", async () => {
    const up = await c.req("POST", "/v1/engine/samples/clean", { key: A.session });
    const inv = up.json.invoice as { id: string };
    const p = await c.req("POST", `/v1/engine/invoices/${inv.id}/pay`, { key: A.session });
    expect(p.status, JSON.stringify(p.json)).toBe(200);
    const id = (p.json.proposal as { id: string }).id;
    const r = await c.req("GET", `/v1/engine/proposals/${id}/bank-file`, { key: A.session });
    expect(r.status).toBe(404);
    expect(r.json.error).toBe("no bank file for this proposal");
    expect((await c.req("GET", `/v1/engine/proposals/${id}`, { key: A.session })).json.proposal).toMatchObject({ status: "PENDING_APPROVAL" });
    expect((await c.req("GET", "/v1/engine/proposals/P-9999/bank-file", { key: A.session })).status).toBe(404);
  });

  it("asks only the caller's own company: another company's same proposal id has no file of theirs", async () => {
    expect((await c.req("GET", "/v1/engine/proposals/P-0001/bank-file", { key: B.session })).status).toBe(404);
  });

  it("is the approver's only: a read-only key gets 403 (the file holds both full IBANs)", async () => {
    const k = (await c.req("POST", "/v1/keys", { key: A.session, body: { name: "viewer", scopes: ["read"], expires_in_days: 10 } })).json as { api_key: string };
    expect((await c.req("GET", "/v1/engine/proposals/P-0001/bank-file", { key: k.api_key })).status).toBe(403);
  });

  it("needs a caller: no key, no answer", async () => {
    expect((await c.req("GET", "/v1/engine/proposals/P-0001/bank-file", {})).status).toBe(401);
  });
});
