// A request nobody signed in its time (24 Dec 2026): the engine frees its invoices only when it looks again (POST
// /v1/engine/sync), and until then filing one again is refused. The page that shows it asks for that once, when the time in
// the terms has passed (cloud/src/everyone.ts ranOut). The console's own code runs here against a real local engine.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { ORIGIN, addPerson, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { runPage } from "./support/pageScript.js";

interface Proposal { id: string; status: string; expires_at?: string }
type Page = { ranOut(ps: (Proposal | null)[], live: () => boolean, after: () => unknown): Promise<void> };
const HTML = consolePage("n", { origin: ORIGIN, rpId: "app.example.invalid", mailDomain: "", engine: true } as never);
let c: TestCloud, A: TestTenant, ids: string[], batch: Proposal;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-08T12:00:00Z") });
  c = testCloud({ engine: true }); A = await c.tenant("ranout"); ids = [];
  for (const s of ["clean", "within"]) ids.push(((await c.req("POST", `/v1/engine/samples/${s}`, { key: A.session })).json.invoice as { id: string }).id);
  batch = (await c.req("POST", "/v1/engine/batch", { key: A.session, body: { invoice_ids: ids } })).json.proposal as Proposal;
}, 60_000);
afterEach(() => { vi.useRealTimers(); c.close(); });

const minutes = (n: number) => { vi.setSystemTime(Date.now() + n * 60_000); c.clock.now = new Date(); };
const again = () => c.req("POST", "/v1/engine/batch", { key: A.session, body: { invoice_ids: [ids[1]] } });
/** A tab of the console signed in with this session: what it posted, what it waits for, and how often it drew again. */
function tab(session: string, o: { down?: number; ahead?: number } = {}) {
  let down = o.down ?? 0; const real = Date, ms = o.ahead ?? 0;
  const clock = ms ? class extends real { constructor(...a: [] | [string | number]) { super(a.length ? a[0]! : real.now() + ms); } static now() { return real.now() + ms; } } as DateConstructor : Date;
  const posts: string[] = [], timers: (() => unknown)[] = [], delays: number[] = [], seen = { drawn: 0 };
  const page = runPage<Page>(HTML, "({ranOut})", { origin: ORIGIN, meta: "purser-cloud", timers, delays, clock, stored: { "purser.cloud.language": "en", "purser.cloud.session": JSON.stringify({ token: session, exp: Date.now() + 3_600_000, slug: "ranout" }) },
    answer: async (method, path, body) => { if (method === "POST") { posts.push(path); if (down-- > 0) return { status: 503, json: { error: "down" } }; } const r = await c.req(method, path, { key: session, ...(body ? { raw: body } : {}) }); return { status: r.status, json: r.json }; } });
  timers.length = 0; delays.length = 0;
  return { posts, seen, delays: () => delays.filter((_, n) => String(timers[n]).includes("ranOut")), waits: () => timers.filter((f) => String(f).includes("ranOut")), look: (p: Proposal = batch, live = true) => page.ranOut([null, p], () => live, () => { seen.drawn++; }) };
}

it("just before its time refused; past it, the page has asked once and the other invoice is filed again, with no other sync in between", async () => {
  expect(Date.parse(batch.expires_at!) - Date.now()).toBeLessThan(14.8 * 60_000);
  minutes(14.4); const no = await again();
  expect([no.status, JSON.stringify(no.json)]).toEqual([409, expect.stringContaining("is waiting cfo, not ready to pay")]);
  minutes(0.4); const t = tab(A.session); await t.look();
  expect(t.posts).toEqual(["/v1/engine/sync"]); expect(t.seen.drawn).toBe(1);
  expect((await again()).status).toBe(201);
});
/** What the page still waits for, as its timers go off: a minute later each time, and at most this often. */
async function later(t: ReturnType<typeof tab>, times: number) {
  for (let n = 0; n < times; n++) { minutes(1); await c.req("GET", "/v1/me", { key: A.session }); const f = t.waits().at(-1); if (!f) return; await f(); await new Promise((r) => setTimeout(r, 50)); }
}
it("never a fourth time: a request that keeps waiting is asked about three times, a minute apart, however often it is drawn", async () => {
  // This page thinks the time has passed; the engine knows better, whatever is asked.
  const early = { ...batch, expires_at: new Date(Date.now() - 1000).toISOString() }, t = tab(A.session);
  for (let n = 0; n < 4; n++) await t.look(early);
  expect(t.posts).toEqual(["/v1/engine/sync"]); expect(t.delays().every((d) => d > 59_000 && d <= 60_000)).toBe(true);
  await later(t, 8); for (let n = 0; n < 4; n++) await t.look(early);
  expect(t.posts).toHaveLength(3); expect(t.seen.drawn).toBe(0);
});
it("a clock five seconds ahead asks too early, and again a minute later: then the invoice is filed again, and nothing more is asked", async () => {
  minutes(10); await c.req("GET", "/v1/me", { key: A.session });
  vi.setSystemTime(Date.parse(batch.expires_at!) - 3000); c.clock.now = new Date();
  const t = tab(A.session, { ahead: 5000 }); await t.look();
  expect(t.posts).toHaveLength(1); expect(t.seen.drawn).toBe(0); expect((await again()).status).toBe(409);
  await later(t, 1); expect(t.posts).toHaveLength(2); expect(t.seen.drawn).toBe(1); expect((await again()).status).toBe(201);
  const waiting = t.waits().length; await later(t, 3); await t.look(); expect(t.posts).toHaveLength(2); expect(t.waits()).toHaveLength(waiting);
});
it("a first question that fails says nothing and is asked again a minute later", async () => {
  minutes(14.8); const t = tab(A.session, { down: 1 }); await t.look();
  expect(t.posts).toHaveLength(1); expect(t.seen.drawn).toBe(0);
  await later(t, 1); expect(t.posts).toHaveLength(2); expect(t.seen.drawn).toBe(1); expect((await again()).status).toBe(201);
});
it("the invoices of a batch, as the list has them: one question frees them, and no more is asked", async () => {
  const items = (await c.req("GET", "/v1/engine/invoices", { key: A.session })).json.items as { id: string; proposal: Proposal }[];
  minutes(14.8); const t = tab(A.session); for (const i of items.filter((x) => ids.includes(x.id))) await t.look(i.proposal);
  await later(t, 4); expect((await again()).status).toBe(201); expect(t.seen.drawn).toBeGreaterThan(0); expect(t.posts.length).toBeLessThanOrEqual(2);
});
it("before its time nothing is asked; the page looks when that time comes, if the card still stands", async () => {
  const t = tab(A.session); await t.look(); expect(t.posts).toEqual([]); expect(t.waits()).toHaveLength(1);
  minutes(14.8); await t.waits()[0]!(); await vi.waitFor(() => expect(t.seen.drawn).toBe(1)); expect(t.posts).toEqual(["/v1/engine/sync"]);
  const gone = tab(A.session); await gone.look(batch, false); expect(gone.posts).toEqual([]);
});
it("a person whose role may not ask for it asks for nothing: a viewer, and a CFO", async () => {
  const people = [await addPerson(c, "ranout", A.session, "viewer"), await addPerson(c, "ranout", A.session, "cfo")]; minutes(14.8);
  for (const x of people) { const t = tab(x.session); await t.look(); expect(t.posts).toEqual([]); expect(t.waits()).toHaveLength(0); expect((await c.req("POST", "/v1/engine/sync", { key: x.session })).status).toBe(403); }
});
it("two open tabs do no harm: both ask, the invoice is filed again once", async () => {
  minutes(14.8); const a = tab(A.session), b = tab(A.session); await Promise.all([a.look(), b.look()]);
  expect([a.posts.length, b.posts.length]).toEqual([1, 1]);
  expect((await again()).status).toBe(201); expect((await again()).status).toBe(409);
});
it("one that is decided already is left alone", async () => {
  minutes(14.8); const t = tab(A.session); await t.look({ ...batch, status: "APPROVED" }); expect(t.posts).toEqual([]);
});
it("a time far away waits no longer than a browser's timer can hold: past that it would go off at once, again and again", async () => {
  const t = tab(A.session); await t.look({ ...batch, expires_at: new Date(Date.now() + 60 * 86_400_000).toISOString() });
  expect(t.posts).toEqual([]); expect(t.delays()).toHaveLength(1); expect(t.delays()[0]).toBeLessThan(2 ** 31);
});
