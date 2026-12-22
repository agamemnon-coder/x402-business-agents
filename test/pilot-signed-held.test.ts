// A company with no alert channel, as every new pilot company is (22 Dec 2026): what was signed can be told on no second
// channel, so the payment is held (src/policy/cooldown.ts, unchanged). The pages say so before and after the signature,
// and the signed-in approver can let it go; before, no page did, and a pilot's first payment stood still for good.
// The rule stays: who may let it go, when, and every check asked again. Fakes only, no network.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { TODAY_WORDS } from "../cloud/src/consoleToday.js";
import type { DB } from "../src/ledger/db.js";
import { addPerson, ORIGIN, RP, signIn, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

type Proposal = { id: string; status: string; terms_sha256: string; challenge: string };
type Engine = { alert_channels: number; cancel_window: { minutes: number; waiting: { proposal_id: string }[]; held: { proposal_id: string; state: string }[] } };
let c: TestCloud, A: TestTenant, slug = "", counter = 0;
const ledgers = new Map<string, DB>();
let phone: FakeAuthenticator;
const minutes = async (m: number) => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + m * 60_000 });
  c.clock.now = new Date(c.clock.now.getTime() + m * 60_000);
  A.session = await signIn(c, slug, A.ownerPasskey);
};
const get = async <T>(path: string) => (await c.req("GET", path, { key: A.session })).json as T;
const engine = () => get<Engine>("/v1/engine");
const approve = (p: Proposal) => c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: A.session, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
const release = (id: string, key: string) => c.req("POST", `/v1/engine/proposals/${id}/release`, { key });
const paidOf = (id: string) => (ledgers.get(A.id)!.prepare("SELECT COUNT(*) AS n FROM transfers t JOIN proposals p ON t.request_id = json_extract(p.terms_json, '$.transfer_request_id') WHERE p.proposal_id = ?").get(id) as { n: number }).n;
/** One more invoice, signed: approved, not paid, and told to nobody. */
const signed = async (): Promise<{ p: Proposal; invoice: string }> => {
  const up = await c.req("POST", "/v1/engine/samples/clean", { key: A.session });
  const invoice = (up.json.invoice as { id: string }).id;
  const r = await c.req("POST", `/v1/engine/invoices/${invoice}/pay`, { key: A.session });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  const p = r.json.proposal as Proposal, a = await approve(p);
  expect(a.json, JSON.stringify(a.json)).toMatchObject({ status: "approved", settled: null, cooldown_until: expect.any(String) });
  return { p, invoice };
};

/** A fresh company, its owner signed in and this phone able to sign; nobody set an alert channel. */
const company = async (name: string) => {
  slug = name; counter = 0; phone = new FakeAuthenticator("platform"); A = await c.tenant(name);
  const start = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
  expect((await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: start.json.code, credential: phone.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
};

beforeAll(() => { c = testCloud({ engine: true, tryIt: {}, secureDefaults: true, onLedger: (id, db) => { ledgers.set(id, db); } }); });
afterAll(() => { vi.useRealTimers(); c.close(); });

vi.setConfig({ testTimeout: 60_000 });
describe("signed, with nobody told on a second channel", () => {
  it("held, and said so; refused to a key, a clerk and another company; let go by the approver it is paid, once", async () => {
    const B = await c.tenant("bakery");
    await company("northwind");
    // Before the signature the page can already say it: the waiting time is on and no channel is set.
    expect(await engine()).toMatchObject({ alert_channels: 0, cancel_window: { minutes: 10 } });
    const { p, invoice } = await signed();
    expect((await engine()).cancel_window.held).toMatchObject([{ proposal_id: p.id, state: "held" }]);
    expect(await get("/v1/home")).toMatchObject({ stands: { [invoice]: "no_channel" } });
    // Its waiting time over, it still pays nothing by itself.
    await minutes(11);
    expect((await c.req("POST", `/v1/engine/proposals/${p.id}/retry`, { key: A.session })).status).toBe(409);
    const clerk = await addPerson(c, "northwind", A.session, "clerk");
    expect((await release(p.id, A.key)).status, "an API key").toBe(403);
    expect((await release(p.id, clerk.session)).status, "a clerk").toBe(403);
    expect((await release(p.id, await signIn(c, "bakery", B.ownerPasskey))).status, "another company").toBe(404);
    expect(paidOf(p.id)).toBe(0);
    expect((await engine()).cancel_window.held).toHaveLength(1);
    const r = await release(p.id, A.session);
    expect(r.json, JSON.stringify(r.json)).toMatchObject({ settled: { invoice_status: "paid" } });
    expect((await release(p.id, A.session)).status, "not held any more").toBe(409);
    expect(paidOf(p.id)).toBe(1);
    expect((await get<{ stands: object }>("/v1/home")).stands).toEqual({});
  });

  it("let go inside its waiting time it still waits, and can still be cancelled; a payment that is not held is not let go", async () => {
    await company("southwind");
    const { p, invoice } = await signed();
    expect((await release(p.id, A.session)).json).toMatchObject({ status: "waits_in_window", settled: null });
    expect((await engine()).cancel_window).toMatchObject({ held: [], waiting: [{ proposal_id: p.id }] });
    expect(await get("/v1/home")).toMatchObject({ stands: { [invoice]: "signed" } });
    expect((await release(p.id, A.session)).status).toBe(409);
    expect((await c.req("POST", `/v1/engine/proposals/${p.id}/cancel`, { key: A.session })).status).toBe(200);
    expect((await get<{ stands: object }>("/v1/home")).stands).toEqual({});
    expect(paidOf(p.id)).toBe(0);
  });

  it("the terms changed by one cent after the signature: let go, it is refused and nothing is paid", async () => {
    await company("eastwind");
    const { p } = await signed();
    await minutes(11);
    const db = ledgers.get(A.id)!, was = (db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(p.id) as { terms_json: string }).terms_json;
    const terms = JSON.parse(was) as { amount: { value: string } | string };
    const cent = (v: string) => (Math.round(Number(v) * 100) + 1) / 100;
    if (typeof terms.amount === "string") terms.amount = cent(terms.amount).toFixed(2); else terms.amount.value = cent(terms.amount.value).toFixed(2);
    db.prepare("UPDATE proposals SET terms_json = ? WHERE proposal_id = ?").run(JSON.stringify(terms), p.id);
    const r = await release(p.id, A.session);
    expect((r.json.settled as { invoice_status?: string } | null)?.invoice_status ?? "refused").not.toBe("paid");
    expect(paidOf(p.id)).toBe(0);
  });

  it("with all payments stopped: let go, nothing is paid", async () => {
    await company("westwind");
    const { p } = await signed();
    const stop = (await c.req("POST", "/v1/engine/emergency-stop", { key: A.session, body: { on: true } })).json.proposal as Proposal;
    expect((await approve(stop)).json).toMatchObject({ status: "approved" });
    await minutes(11);
    const r = await release(p.id, A.session);
    expect((r.json.settled as { invoice_status?: string } | null)?.invoice_status ?? "refused", JSON.stringify(r.json)).not.toBe("paid");
    expect(paidOf(p.id)).toBe(0);
  });

  it("the guard's hold is said at once and stays a hold beside this one: letting go of the one pays nothing while the other stands", async () => {
    await company("eastwind");
    const { p, invoice } = await signed(), stand = async () => (await get<{ stands: Record<string, string> }>("/v1/home")).stands[invoice];
    const guard = (on: boolean) => c.env.engine!(A.id).guardHold({ proposal_id: p.id, on, by: "test" });
    await guard(true); expect(await stand()).toBe("guard");
    await minutes(11);
    expect((await release(p.id, A.session)).status).toBeLessThan(500);
    expect(await stand()).toBe("guard"); expect(paidOf(p.id)).toBe(0);
    await guard(false); expect(await stand()).toBe("signed");
  });

  it("signed just before a pilot ends: it can still go out after the last day, no new one can, and the ended page says exactly that", async () => {
    slug = "pilotco"; counter = 0; phone = new FakeAuthenticator("platform"); A = await c.tenant(slug, { pilot: true });
    const start = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
    await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: start.json.code, credential: phone.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
    const made = await c.req("POST", "/v1/sandbox/generate", { key: A.session, body: { pack: "mixed", n: 8, seed: "end-1" } });
    expect(made.status, JSON.stringify(made.json)).toBeLessThan(300);
    const invoice = ((await get<{ items: { id: string; status: string }[] }>("/v1/invoices?limit=50")).items.find((i) => i.status === "ready"))!.id;
    const p = (await c.req("POST", `/v1/engine/invoices/${invoice}/pay`, { key: A.session })).json.proposal as Proposal;
    expect((await approve(p)).json).toMatchObject({ status: "approved", settled: null });
    await minutes(11);
    // The last day passes, on the engine's clock and on the worker's.
    await c.env.sql.run("UPDATE pilot_window SET ends_at = ? WHERE tenant_id = ?", [new Date(Math.min(Date.now(), c.clock.now.getTime()) - 1000).toISOString(), A.id]);
    // cloud/src/engine/awxGuard.ts stops an Airwallex transfer after the last day; the stand-in bank of the pilot runs what was signed.
    expect((await release(p.id, A.session)).json).toMatchObject({ settled: { invoice_status: "paid" } });
    expect(paidOf(p.id)).toBe(1);
    const next = ((await get<{ items: { id: string; status: string }[] }>("/v1/invoices?limit=50")).items.find((i) => i.status === "ready"))!.id;
    const no = await c.req("POST", `/v1/engine/invoices/${next}/pay`, { key: A.session });
    expect(no.status).toBe(403); expect(no.json).toMatchObject({ code: "pilot_ended" });
    expect(TODAY_WORDS.en.over_p).toMatch(/no new payment is started.*signed before the end may still go out/i); expect(TODAY_WORDS.nl.over_p).toMatch(/geen nieuwe betaling.*al getekend hebt, kan nog weggaan/i);
  });
});
