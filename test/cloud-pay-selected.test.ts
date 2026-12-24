// Pay selected (12 Dec 2026; the console's Invoices list, cloud/src/console.ts paySelected): a person ticks invoices and
// the console calls the existing batch route, POST /v1/engine/batch, which bypasses nothing. Each invoice is planned as
// on its own; the batch waits for one passkey signature over every line's exact terms (the CFO's, or an owner's in a
// company with no CFO); nothing is paid before it, a session or key approves nothing, and the console shows what the
// batch did for each invoice it was given.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { consolePage } from "../cloud/src/console.js";
import { MESSAGES } from "../src/ui/i18n.js";
import { ORIGIN, RP, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

interface Proposal { id: string; status: string; terms_sha256: string; challenge: string; facts?: unknown }
let c: TestCloud, A: TestTenant;
const phone = new FakeAuthenticator("platform");

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-08T12:00:00Z") });
  c = testCloud({ engine: true });
  A = await c.tenant("selected");
  const s = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
  expect((await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
}, 60_000);
afterEach(() => { vi.useRealTimers(); c.close(); });

async function sample(name: string): Promise<string> {
  const up = await c.req("POST", `/v1/engine/samples/${name}`, { key: A.session });
  expect(up.status, JSON.stringify(up.json)).toBeLessThan(300);
  return (up.json.invoice as { id: string }).id;
}

async function proposal(id: string): Promise<Proposal> {
  return (await c.req("GET", `/v1/engine/proposals/${id}`, { key: A.session })).json.proposal as Proposal;
}
async function invoiceStatus(id: string): Promise<string | undefined> {
  return ((await c.req("GET", "/v1/engine/invoices", { key: A.session })).json.items as { id: string; status: string }[]).find((i) => i.id === id)?.status;
}

describe("pay selected (POST /v1/engine/batch from the Invoices list)", () => {
  it("plans each selected invoice, says which it could not, and pays nothing before the passkey signs every line's terms", async () => {
    const big = await sample("clean"), small = await sample("within");
    const r = await c.req("POST", "/v1/engine/batch", { key: A.session, body: { invoice_ids: [big, small, "AP-9999"] } });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const batch = r.json.proposal as Proposal & { kind: string };
    expect(batch).toMatchObject({ kind: "payment_batch", status: "PENDING_APPROVAL" });
    const planned = r.json.planned as { id: string; proposal_id: string }[];
    expect(planned.map((x) => x.id)).toEqual([big, small]);
    expect(r.json.not_planned).toEqual([{ id: "AP-9999", reason: "no payables invoice AP-9999" }]);
    // Each waiting line says which batch it is in, in the list the page reads and on its own; alone it takes no signature.
    const inBatch = async () => ((await c.req("GET", "/v1/engine/invoices", { key: A.session })).json.items as { id: string; proposal: { in_batch?: string } | null }[]).filter((i) => i.proposal?.in_batch).map((i) => [i.id, i.proposal!.in_batch]);
    expect((await inBatch()).sort()).toEqual([[big, batch.id], [small, batch.id]].sort());
    expect(batch).not.toHaveProperty("in_batch");
    const line = await proposal(planned[0]!.proposal_id);
    const alone = await c.req("POST", `/v1/engine/proposals/${line.id}/approve`, { key: A.session, body: { terms_sha256: line.terms_sha256, credential: phone.sign({ challenge: line.challenge, origin: ORIGIN, rpId: RP, counter: 1 }) } });
    expect(alone.json.status).not.toBe("approved"); expect(await invoiceStatus(big)).not.toBe("paid");
    // Nothing is paid yet, the invoice below the limit included: the batch waits for the signature as a whole.
    for (const x of planned) expect((await proposal(x.proposal_id)).status).not.toMatch(/EXECUT|PAID/);
    expect(await invoiceStatus(big)).not.toBe("paid");
    expect(await invoiceStatus(small)).not.toBe("paid");

    // A signature over other terms (one cent changed) is refused, and changes nothing.
    const forged = "0".repeat(64);
    const bad = await c.req("POST", `/v1/engine/proposals/${batch.id}/approve`, { key: A.session, body: { terms_sha256: forged, credential: phone.sign({ challenge: batch.challenge, origin: ORIGIN, rpId: RP, counter: 1 }) } });
    expect(bad.json).toMatchObject({ status: "refused", message: "The terms sent with this approval are not the ones on screen. Nothing was paid." });
    expect((await proposal(batch.id)).status).toBe("PENDING_APPROVAL");
    // A key approves nothing, whatever its scope.
    expect((await c.req("POST", `/v1/engine/proposals/${batch.id}/approve`, { key: A.key, body: { terms_sha256: batch.terms_sha256 } })).status).toBe(403);

    // The passkey over the batch's exact terms: then it runs.
    const ok = await c.req("POST", `/v1/engine/proposals/${batch.id}/approve`, { key: A.session, body: { terms_sha256: batch.terms_sha256, credential: phone.sign({ challenge: batch.challenge, origin: ORIGIN, rpId: RP, counter: 2 }) } });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect(ok.json).toMatchObject({ status: "approved" });
    expect((await proposal(batch.id)).status).not.toBe("PENDING_APPROVAL");
    // What the page then counts as paid is each invoice's own status, read back (cloud/src/awxActUi.ts batchStates).
    for (const id of [big, small]) expect(await invoiceStatus(id)).toBe("paid");
    expect(await inBatch()).toEqual([]);
  });

  it("is refused to anyone who may not file payments, past 20 invoices, and with nothing that can be planned", async () => {
    const id = await sample("clean");
    const { addPerson } = await import("./support/cloud.js");
    const viewer = await addPerson(c, "selected", A.session, "viewer");
    expect((await c.req("POST", "/v1/engine/batch", { key: viewer.session, body: { invoice_ids: [id] } })).status).toBe(403);
    expect((await c.req("POST", "/v1/engine/batch", { key: A.session, body: { invoice_ids: Array.from({ length: 21 }, (_, i) => `AP-${1000 + i}`) } })).status).toBe(400);
    expect((await c.req("POST", "/v1/engine/batch", { key: A.session, body: { invoice_ids: [] } })).status).toBe(400);
    const none = await c.req("POST", "/v1/engine/batch", { key: A.session, body: { invoice_ids: ["AP-9998"] } });
    expect(none.status).toBe(409);
    expect(none.json.not_planned).toEqual([{ id: "AP-9998", reason: "no payables invoice AP-9998" }]);
  });

  it("the console's Invoices list ticks ready invoices and sends them to the batch route, then shows the result per invoice", () => {
    const html = consolePage("n", { origin: ORIGIN, rpId: RP, mailDomain: "", engine: true });
    expect(html).toContain("engineCall('/v1/engine/batch',{method:'POST',body:{invoice_ids:ids}})");
    expect(html).toContain("if(i.status==='ready'){const cb=el('input','');cb.type='checkbox'");
    expect(html).toContain("function batchTable(ids,r,st,rows)");
    // Every status a line can come back with has its words, in both languages: never the engine's own code.
    for (const m of [MESSAGES.en, MESSAGES.nl] as Record<string, string>[]) for (const s of ["PENDING_APPROVAL", "APPROVED", "EXECUTING", "EXECUTED", "FAILED", "NEEDS_REAPPROVAL", "REJECTED", "EXPIRED", "SUPERSEDED"]) expect(m[`cs.sel.st.${s}`], s).toMatch(/^[a-z][^_]+$/);
    // Signed with the approver's own key through the same ceremony as Pay all ready (awxSign), never by the page itself.
    expect(html).toContain("const a=await awxSign(p)");
    expect(html).toContain("BATCH_MAX=20");
  });
});
