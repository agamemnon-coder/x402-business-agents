// The paper in the tab in Teams beside itself in the reader's language (cloud/node-host/azure/teams.ts, translate.ts): the same answer as in the portal, for
// the person whose Microsoft account is tied and nobody else, and no trace of it where the part is off.
import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it } from "vitest";
import { azureTranslator, Translations } from "../cloud/node-host/azure/translate.js";
import { forgetDeployment, useDeployment } from "../cloud/src/aiReader.js";
import { azureElsewhere } from "../src/azure/elsewhere.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { FakeTeams, invoice, tie, withTeams } from "./support/fakeTeams.js";
import { FakeTranslator, FINNISH, paperOf, TRANSLATE } from "./support/fakeTranslator.js";

let c: TestCloud, A: TestTenant, B: TestTenant, ms: FakeTeams, words: FakeTranslator, t: Awaited<ReturnType<typeof withTeams>> | null = null;
beforeEach(async () => {
  c = testCloud(); c.clock.now = new Date("2026-11-10T10:00:00Z"); ms = await new FakeTeams().init(); words = new FakeTranslator();
  A = await c.tenant("made-up-bakery", { sandbox: true }); B = await c.tenant("made-up-garage", { sandbox: true });
  forgetDeployment(); useDeployment({ ELSEWHERE: azureElsewhere(null, ["made-up-bakery", "made-up-garage"]) });
}, 60_000);
afterEach(() => { t?.off(); t = null; c.close(); forgetDeployment(); });
const begin = async (on = true): Promise<void> => { t = await withTeams(c, ms, on ? { translations: new Translations({ settings: TRANSLATE, sql: c.env.sql, blobs: c.env.blobs, translator: azureTranslator({ settings: TRANSLATE, token: words.token, fetch: words.fetch }), now: () => c.clock.now }) } : {}); await tie(c, ms, A); };
async function paper(co: TestTenant, id: string): Promise<void> {
  await invoice(c, co.id, id); const b = new Uint8Array(await paperOf(FINNISH)), sha = createHash("sha256").update(b).digest("hex"), key = `t/${co.id}/docs/${sha}`;
  await c.env.blobs.put(key, b, { mime: "application/pdf" }); await c.env.sql.run("INSERT INTO documents (tenant_id, sha256, filename, mime, size, blob_key, received_at) VALUES (?, ?, 'x.pdf', 'application/pdf', ?, ?, '2026-11-10')", [co.id, sha, b.length, key]);
  await c.env.sql.run("UPDATE invoices SET doc_sha256 = ?, vendor = ? WHERE tenant_id = ? AND id = ?", [sha, FINNISH.vendor, co.id, id]);
}
const auth = async (oid?: string) => ({ headers: { authorization: `Bearer ${await ms.tabToken(oid)}` } });
const read = async (id: string, o: { oid?: string; to?: string; headers?: Record<string, string> } = {}) => c.req("POST", `/v1/teams/mine/${id}/translation`, { headers: o.headers ?? (await auth(o.oid)).headers, body: { to: o.to ?? "nl" } });

it("no token, an account that is not tied, another company's invoice, another language: refused, and nothing was asked", async () => {
  await begin(); await paper(A, "AP-1"); await paper(B, "AP-2");
  expect((await read("AP-1", { headers: {} })).status).toBe(401); expect((await read("AP-1", { oid: "99999999-0000-4000-8000-000000000009" })).status).toBe(403);
  expect((await read("AP-1", { headers: { authorization: `Bearer ${A.session}` } })).status).toBe(401);
  expect((await read("AP-2")).status).toBe(404); expect((await read("AP-1", { to: "fi" })).status).toBe(400); expect(words.asked).toEqual([]);
});
it("the paper is offered in the reader's language and read there, as in the portal, with no account but its last four", async () => {
  await begin(); await paper(A, "AP-1");
  expect((await c.req("GET", "/v1/teams/mine/AP-1?lang=nl", await auth())).json).toMatchObject({ read_in: { to: "nl", go: "Lees in het Nederlands" } }); expect(words.asked).toEqual([]);
  const r = await read("AP-1"); expect(r).toMatchObject({ status: 200, json: { to: "nl", from: { code: "fi" }, unseen: [{ warns: "order" }] } }); expect(JSON.stringify(r.json)).not.toMatch(/FI21|0000785/);
  const page = await (await c.fetch("https://cloud.test/v1/teams/tab")).text(); expect(page).toContain("function PurserTwo"); expect(page).toContain(".bsd-s");
});
it("where the part is off: no offer, no route, and the tab's page is as it was", async () => {
  await begin(false); await paper(A, "AP-1");
  expect((await c.req("GET", "/v1/teams/mine/AP-1?lang=nl", await auth())).json).not.toHaveProperty("read_in"); expect((await read("AP-1")).status).toBe(404);
  expect(await (await c.fetch("https://cloud.test/v1/teams/tab")).text()).not.toMatch(/function PurserTwo|bsd-s/);
});
it("8. a file that does not open takes only the offer away: the invoice, its checks and its reason stand there as ever", async () => {
  await begin(); await paper(A, "AP-1"); const { get } = c.env.blobs; c.env.blobs.get = async () => { throw new Error("does not open"); };
  try { const r = await c.req("GET", "/v1/teams/mine/AP-1?lang=nl", await auth()); expect(r).toMatchObject({ status: 200, json: { id: "AP-1", paper: expect.any(Object) as object } }); expect(r.json).not.toHaveProperty("read_in"); } finally { c.env.blobs.get = get; }
});
