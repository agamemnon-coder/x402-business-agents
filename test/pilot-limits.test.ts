// What one pilot company, or one link, can ask of what all pilots share (27 Dec 2026): packs of practice invoices, openings
// of the link, notes to the desk, and Claude's turns. Each limit is held here by its refusal, and that the next company does
// not feel it. And: somebody who has no passkey yet can still say what is wrong.
import { afterAll, beforeAll, expect, it } from "vitest";
import { withinRate } from "../cloud/src/auth.js";
import { d1Spend } from "../cloud/src/engine/spend.js";
import { PILOT_TERMS } from "../cloud/src/pilotAgreement.js";
import { PRIVACY_NOTICE } from "../cloud/src/privacy.js";
import { PACKS_PER_HOUR } from "../cloud/src/sandboxRoutes.js";
import { PILOT_INFLIGHT_EACH, pilotSwitches } from "../cloud/src/pilotReads.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant, B: TestTenant;
const open = (key: string) => c.req("POST", "/v1/auth/starter", { key, body: { terms: PILOT_TERMS.version, privacy_notice: PRIVACY_NOTICE.version } });
const spend = async (bucket: string, windowSec: number, n: number) => { for (let i = 0; i < n; i++) await withinRate(c.env.sql, bucket, c.clock.now, { windowSec, max: 1e9 }); };
beforeAll(async () => {
  c = testCloud({ engine: true });
  A = await c.tenant("limit-one", { bare: true, sandbox: true });
  B = await c.tenant("limit-two", { bare: true, sandbox: true });
}, 60_000);
afterAll(() => c.close());

it("a look around sends a note to the desk, without a passkey", async () => {
  const look = (await open(A.key)).json.session as string;
  const r = await c.req("POST", "/v1/feedback", { key: look, body: { text: "I cannot make a passkey", kind: "bug", page: "#/tour" } });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  expect((await c.env.sql.first<{ text: string }>("SELECT text FROM pilot_feedback WHERE tenant_id = ?", [A.id]))?.text).toBe("[bug · #/tour] I cannot make a passkey");
});

it("the same pack again and again ends at a limit an hour, also when no invoice of it is new; another company goes on", async () => {
  const look = (await open(A.key)).json.session as string, other = (await open(B.key)).json.session as string, body = { pack: "mixed", n: 1, seed: "again" };
  for (let i = 0; i < 2; i++) expect((await c.req("POST", "/v1/sandbox/generate", { key: look, body })).status).toBe(201);
  await spend(`generate:${A.id}`, 3600, PACKS_PER_HOUR - 2);
  const no = await c.req("POST", "/v1/sandbox/generate", { key: look, body });
  expect(no.status).toBe(429); expect(String(no.json.error)).toMatch(/packs of practice invoices an hour/);
  expect((await c.req("POST", "/v1/sandbox/generate", { key: other, body })).status).toBe(201);
}, 30_000);

it("one link opens its company a few times an hour, not in a loop, and leaves nothing on record when refused", async () => {
  let last = 201; for (let i = 0; i < 40 && last === 201; i++) last = (await open(B.key)).status;
  expect(last).toBe(429);
  const rows = async () => (await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM security_events WHERE tenant_id = ?", [B.id]))!.n, before = await rows();
  expect((await open(B.key)).status).toBe(429); expect(await rows()).toBe(before);
});

it("one company holds its share of Claude's turns at once, and the next one still gets one", async () => {
  const sw = pilotSwitches({ claude: "on" }), of = (tenantId: string) => d1Spend(c.env.sql, sw as never, { tenantId, pool: "pilot", address: null } as never, () => c.clock.now);
  const mine = []; for (let i = 0; i < PILOT_INFLIGHT_EACH; i++) { const r = await of(A.id).reserve(); expect(r.ok, JSON.stringify(r)).toBe(true); mine.push(r); }
  expect(await of(A.id).reserve()).toEqual({ ok: false, reason: "busy" });
  expect((await of(B.id).reserve()).ok).toBe(true);
});
