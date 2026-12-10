// Purser Cloud's dispute evidence routes (cloud/src/engine/routes.ts): GET /v1/payments/{id}/evidence answers one
// payment's signed dispute evidence pack (src/evidence/disputePack.ts) to a read key or any person of the company, and
// to nobody else; POST /v1/payments/{id}/evidence/reveal adds the salt and the prompt behind the intent commitment, for
// a signed-in owner after a fresh passkey assertion only: never a key, never another role, never a stale session. The
// engine is the Node one on test money, its packs signed with a dev checkpoint key; nothing reaches the network.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { verifyDisputePack } from "../src/evidence/verify.js";
import type { DisputePack } from "../src/evidence/disputePack.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { useCheckpointKey, type CheckpointFixture } from "./support/checkpointKey.js";
import { addPerson, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let fx: CheckpointFixture;
let c: TestCloud;
let A: TestTenant;
let B: TestTenant;
let reader: string;

beforeAll(async () => {
  fx = useCheckpointKey();
  c = testCloud({ engine: true });
  A = await c.tenant("northwind");
  B = await c.tenant("bravo");
  reader = (await c.req("POST", "/v1/keys", { key: A.session, body: { name: "read only", scopes: ["read"] } })).json.api_key as string;
  const up = await c.req("POST", "/v1/engine/documents", { key: A.session, body: { filename: "bergtex.pdf", mime: "application/pdf", base64: (await pdfOf(EN)).toString("base64") } });
  expect(up.status, JSON.stringify(up.json)).toBe(200);
  const pay = await c.req("POST", "/v1/engine/invoices/AP-0001/pay", { key: A.session });
  expect(pay.status, JSON.stringify(pay.json)).toBe(200);
}, 120_000);
afterAll(() => { c.close(); fx.restore(); });

describe("GET /v1/payments/{id}/evidence", () => {
  it("answers the company's own payment's pack to a read key, signed by its key", async () => {
    const r = await c.req("GET", "/v1/payments/P-0001/evidence", { key: reader });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const pack = r.json.evidence as DisputePack;
    expect(pack.format).toBe("purser.dispute-evidence/v1");
    expect(pack.body.payment).toMatchObject({ proposal_id: "P-0001", amount: "1850.00", currency: "EUR" });
    // Not approved yet: no mandate covers it, and the pack says so (and does not verify as a paid payment's would).
    expect(pack.body.mandate.kind).toBe("none");
    const v = verifyDisputePack(pack, { trusted: [fx.key.publicKey] });
    expect(v.checks.filter((x) => !x.ok).map((x) => x.check)).toEqual(["mandate"]);
    expect(pack.reveal).toBeUndefined();
  }, 60_000);

  it("is 404 for another company's payment and for one nobody holds", async () => {
    expect((await c.req("GET", "/v1/payments/P-0001/evidence", { key: B.key })).status).toBe(404);
    expect((await c.req("GET", "/v1/payments/P-0001/evidence", { key: B.session })).status).toBe(404);
    expect((await c.req("GET", "/v1/payments/P-0999/evidence", { key: reader })).status).toBe(404);
  });
});

describe("POST /v1/payments/{id}/evidence/reveal", () => {
  it("refuses a key, even the company's full one", async () => {
    const r = await c.req("POST", "/v1/payments/P-0001/evidence/reveal", { key: A.key });
    expect(r.status).toBe(403);
    expect((await c.req("POST", "/v1/payments/P-0001/evidence/reveal", { key: reader })).status).toBe(403);
  });

  it("refuses an owner without a fresh passkey assertion", async () => {
    const r = await c.req("POST", "/v1/payments/P-0001/evidence/reveal", { key: A.session });
    expect(r.status).toBe(403);
    expect(r.json.code).toBe("step_up_required");
  });

  it("refuses a person who is not an owner, even with a fresh passkey assertion", async () => {
    for (const role of ["cfo", "accountant", "viewer"] as const) {
      const p = await addPerson(c, "northwind", A.session, role, `North ${role}`);
      const r = await c.req("POST", "/v1/payments/P-0001/evidence/reveal", { key: p.session, headers: await stepUpHeaders(c, p.session, p.passkey) });
      expect(r.status, `${role}: ${JSON.stringify(r.json)}`).toBe(403);
    }
  }, 60_000);

  it("lets the owner with a fresh assertion through to the payment, and never to another company's", async () => {
    const own = await c.req("POST", "/v1/payments/P-0001/evidence/reveal", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey) });
    // No agent's run committed an intent for this payment (the engine's own plan): nothing to reveal, said so.
    expect(own.status, JSON.stringify(own.json)).toBe(409);
    expect(String(own.json.error)).toMatch(/no intent/);
    const other = await c.req("POST", "/v1/payments/P-0001/evidence/reveal", { key: B.session, headers: await stepUpHeaders(c, B.session, B.ownerPasskey) });
    expect(other.status).toBe(404);
  }, 60_000);
});
