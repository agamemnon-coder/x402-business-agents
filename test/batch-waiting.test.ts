// A batch that is filed and not signed yet (src/policy/batch.ts), through Purser Cloud's own routes: each line names its
// batch, whoever approves cancels the batch as one and its invoices are ready again at once, nothing of it can be signed
// after that, and nobody else cancels it. Test money, the stand-in bank; nothing reaches the network.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { approvalAlertOf } from "../cloud/src/alerts.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ORIGIN, RP, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

type J = Record<string, unknown>;
interface P { id: string; status: string; challenge: string; terms_sha256: string; in_batch?: string }
let c: TestCloud, A: TestTenant, phone: FakeAuthenticator, ids: string[], batch: P, lines: string[], counter = 0;
const post = (path: string, body: J = {}, key = A.session) => c.req("POST", path, { key, body });
const get = async (path: string) => (await c.req("GET", path, { key: A.session })).json;
const proposal = async (id: string) => (await get(`/v1/engine/proposals/${id}`)).proposal as P;
const sign = (p: P) => post(`/v1/engine/proposals/${p.id}/approve`, { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) });

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-08T12:00:00Z") });
  c = testCloud({ engine: true }); A = await c.tenant("acme"); phone = new FakeAuthenticator("platform");
  const start = (await post("/v1/engine/passkey/start")).json;
  await post("/v1/engine/passkey/finish", { code: start.code, credential: phone.register({ challenge: start.challenge as string, origin: ORIGIN, rpId: RP }) });
  ids = [];
  for (const s of ["clean", "clean-usd"]) { const r = (await post(`/v1/engine/samples/${s}`)).json.invoice as { id: string; status: string } | undefined; if (r?.status === "ready") ids.push(r.id); }
  const r = await post("/v1/engine/batch", { invoice_ids: ids });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  batch = r.json.proposal as P; lines = (r.json.planned as { proposal_id: string }[]).map((x) => x.proposal_id);
});
afterEach(() => { c.close(); vi.useRealTimers(); });

describe("a batch that waits for its signature", () => {
  it("is named on each of its payments, in the engine's answer, on the invoice and in the read model", async () => {
    for (const id of lines) expect(await proposal(id)).toMatchObject({ status: "PENDING_APPROVAL", in_batch: batch.id });
    expect((await proposal(batch.id)).in_batch).toBeUndefined();
    // At once, with nothing asked in between: Home and the list lead back to it (cloud/src/consoleToday.ts).
    const inv = (await get("/v1/invoices")).items as { id: string; in_batch?: string }[];
    for (const id of ids) expect(inv.find((i) => i.id === id)?.in_batch).toBe(batch.id);
    const alert = await approvalAlertOf(new TenantDb(c.env.sql!, A.id), { invoice_id: ids[0]!, proposal_id: lines[0]! }, ORIGIN, true);
    expect(alert!.why).toContain(`It is in batch ${batch.id}, which is signed as one.`);
  });

  it("is cancelled as one by whoever approves: closed for good, and its invoices are ready again", async () => {
    const r = await post(`/v1/engine/proposals/${batch.id}/cancel`);
    expect(r).toMatchObject({ status: 200, json: { cancelled: [batch.id, ...lines] } });
    for (const id of [batch.id, ...lines]) expect((await proposal(id)).status).toBe("SUPERSEDED");
    for (const id of ids) expect(((await get("/v1/engine/invoices")).items as { id: string; status: string }[]).find((i) => i.id === id)?.status).toBe("ready");
    // Signed after it was cancelled, the batch or a line of it: refused, and nothing is paid.
    for (const p of [batch, await proposal(lines[0]!)]) expect((await sign(p)).json.status).not.toBe("approved");
    // Once only, and the bills can be filed again.
    expect((await post(`/v1/engine/proposals/${batch.id}/cancel`)).status).toBe(409);
    expect((await post("/v1/engine/batch", { invoice_ids: ids })).status).toBe(201);
  });

  it("is not cancelled by a key, nor one payment of it on its own", async () => {
    expect((await post(`/v1/engine/proposals/${batch.id}/cancel`, {}, A.key)).status).toBe(403);
    const one = await post(`/v1/engine/proposals/${lines[0]!}/cancel`);
    expect(one).toMatchObject({ status: 409, json: { error: expect.stringContaining(batch.id) } });
    expect((await proposal(batch.id)).status).toBe("PENDING_APPROVAL");
  });

  it("one payment of it signed on its own: refused before the signature is looked at, and nothing of it is kept", async () => {
    const one = await proposal(lines[0]!);
    for (const credential of [undefined, { id: "AA", rawId: "AA", type: "public-key", response: {}, clientExtensionResults: {} }]) {
      const r = credential ? await post(`/v1/engine/proposals/${one.id}/approve`, { terms_sha256: one.terms_sha256, credential }) : await sign(one);
      expect(r.json).toMatchObject({ status: "refused", message: expect.stringContaining(`${one.id} is in batch ${batch.id}`) });
      expect(r.json.message).toContain("Nothing was signed");
    }
    expect((await proposal(one.id)).status).toBe("PENDING_APPROVAL");
    expect((await sign(batch)).json.status).toBe("approved");
  });

  it("no other company sees or cancels it", async () => {
    const B = await c.tenant("other-co");
    expect((await post(`/v1/engine/proposals/${batch.id}/cancel`, {}, B.session)).status).toBe(404);
    expect((await proposal(batch.id)).status).toBe("PENDING_APPROVAL");
  });

  it("signed and paid, it is not cancelled any more", async () => {
    expect((await sign(batch)).json.status).toBe("approved");
    expect((await post(`/v1/engine/proposals/${batch.id}/cancel`)).status).toBe(409);
  });
});
