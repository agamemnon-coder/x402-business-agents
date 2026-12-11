// A pilot user's feedback button (X-591-074): POST /v1/feedback stores the text for the company, signed in or by key,
// and only the platform operator reads it (GET /v1/admin/feedback). Breaks if feedback is accepted without a caller, if
// one company can read another's, if the text is not bounded, or if a person can flood it.
import { afterAll, describe, expect, it } from "vitest";
import { ADMIN_TOKEN, testCloud } from "./support/cloud.js";

const c = testCloud();
afterAll(() => c.close());

describe("pilot feedback", () => {
  it("a signed-in person sends it; the operator reads it with the company; another company cannot", async () => {
    const A = await c.tenant("fb-acme"), B = await c.tenant("fb-beta");
    expect((await c.req("POST", "/v1/feedback", { key: A.session, body: { text: "The approval screen is clear." } })).status).toBe(201);
    expect((await c.req("POST", "/v1/feedback", { key: null, body: { text: "anon" } })).status).toBe(401);
    expect([401, 403]).toContain((await c.req("GET", "/v1/admin/feedback", { key: B.key })).status);
    const r = await c.req("GET", "/v1/admin/feedback", { key: ADMIN_TOKEN });
    expect(r.status).toBe(200);
    const items = (r.json as { items: { tenant_id: string; text: string }[] }).items;
    expect(items).toEqual([expect.objectContaining({ tenant_id: A.id, text: "The approval screen is clear." })]);
  });

  it("is bounded: 2,000 characters, no other field, 20 a day a person", async () => {
    const A = await c.tenant("fb-gamma");
    expect((await c.req("POST", "/v1/feedback", { key: A.session, body: { text: "x".repeat(2001) } })).status).toBe(400);
    expect((await c.req("POST", "/v1/feedback", { key: A.session, body: { text: "ok", tenant_id: "t_other" } })).status).toBe(400);
    expect((await c.req("POST", "/v1/feedback", { key: A.session, body: { text: "  " } })).status).toBe(400);
    for (let i = 0; i < 20; i++) expect((await c.req("POST", "/v1/feedback", { key: A.session, body: { text: `note ${i}` } })).status).toBe(201);
    expect((await c.req("POST", "/v1/feedback", { key: A.session, body: { text: "one more" } })).status).toBe(429);
  });
});
