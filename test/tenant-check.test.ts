// The ready check of tenant separation (src/ops/tenantCheck.ts; P26-011, money-path rule 4), against the Worker's own handler
// in this process: green on the code as it is, red as soon as one route forgets the company, whether it lists, reads by id
// or writes. It refuses a company that is no sandbox, and prints no key and no answer.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ROUTES } from "../cloud/src/app.js";
import { CheckRefused, tenantCheck, type TenantReport } from "../src/ops/tenantCheck.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { ORIGIN, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, a: TestTenant, b: TestTenant;
const run = (keyA = a.key, keyB = b.key): Promise<TenantReport> => tenantCheck({ origin: ORIGIN, keyA, keyB, routes: ROUTES, fetch: (u, i) => c.fetch(u, i), wait: async (ms) => { c.clock.now = new Date(c.clock.now.getTime() + ms); } });
/** One more route for the time of `f`, as a branch might add it. */
async function planted(route: (typeof ROUTES)[number], f: () => Promise<void>): Promise<void> { ROUTES.push(route); try { await f(); } finally { ROUTES.pop(); } }
const answer = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

beforeAll(async () => {
  c = testCloud({ engine: true });
  a = await c.tenant("sandbox-a", { sandbox: true }); b = await c.tenant("sandbox-b", { sandbox: true });
  for (const t of [a, b]) {
    const r = await c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: `${t.id}.pdf`, mime: "application/pdf", base64: Buffer.from(await pdfOf(`${EN}\n${t.id}`)).toString("base64") } });
    expect(r.status, JSON.stringify(r.json)).toBeLessThan(500);
  }
}, 60_000);
afterAll(() => c.close());

describe("the tenant check", () => {
  it("is green on the code as it is, over every route that is a company's, and changes nothing", async () => {
    const r = await run();
    expect(r.leaks).toEqual([]);
    expect(r.ok).toBe(true);
    const mine = ROUTES.filter((x) => !["public", "platform"].includes(x.need));
    // Every route is either asked or counted as not asked, with why.
    expect(r.routes + Object.values(r.not_asked).reduce((n, x) => n + x, 0)).toBe(ROUTES.length);
    expect(r.routes).toBeGreaterThan(mine.length / 2);
    expect(r.answered).toBeGreaterThan(60);
    expect((await c.req("GET", "/v1/me", { key: a.key })).status).toBe(200);
    expect(JSON.stringify(r)).not.toMatch(/pck_/);
  }, 240_000);

  it("is red on a list that forgets the company, though it shows both the same", async () => {
    await planted({ method: "GET", path: "/v1/planted", summary: "x", need: "read", run: async (x) => answer({ items: await x.env.sql.all("SELECT id, display_name FROM users") }) }, async () => {
      const r = await run();
      expect(r.ok).toBe(false);
      expect(r.leaks).toEqual(expect.arrayContaining(["A", "B"].map((as) => ({ route: "GET /v1/planted", as, status: 200, why: "holds another company's data" }))));
      expect(r.leaks.every((l) => l.route.endsWith("/v1/planted"))).toBe(true);
    });
  }, 240_000);

  it("is red on a read by id and on a write by id that forget it", async () => {
    await planted({ method: "GET", path: "/v1/planted/{id}", summary: "x", need: "read", run: async (x) => { const u = await x.env.sql.first("SELECT id FROM users WHERE id = ?", [x.params[0]!]); return u ? answer({ found: true }) : new Response("{}", { status: 404 }); } }, async () => {
      expect((await run()).leaks).toEqual(expect.arrayContaining([{ route: "GET /v1/planted/{id}", as: "A", status: 200, why: "answered another company's id" }]));
    });
    await planted({ method: "POST", path: "/v1/planted/{id}/end", summary: "x", need: "admin", run: async (x) => { const n = (await x.env.sql.run("UPDATE users SET language = 'en' WHERE id = ?", [x.params[0]!])).changes; return n ? answer({}) : new Response("{}", { status: 404 }); } }, async () => {
      expect((await run()).leaks).toEqual(expect.arrayContaining([{ route: "POST /v1/planted/{id}/end", as: "B", status: 200, why: "wrote with another company's id" }]));
    });
  }, 480_000);

  it("refuses a company that is no sandbox, one company twice, and a key that does not work, before it asks anything of them", async () => {
    const real = await c.tenant("real-company");
    for (const [x, y, why] of [[a.key, real.key, /B is not a sandbox/], [a.key, a.key, /one company/], ["pck_nothing", b.key, /A: its key does not work/]] as const) {
      const e = await run(x, y).then(() => null, (z: unknown) => z);
      expect(e).toBeInstanceOf(CheckRefused);
      expect((e as Error).message).toMatch(why);
      expect((e as Error).message).not.toContain("pck_");
    }
  });
});
