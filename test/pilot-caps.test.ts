// The pilot sandbox's test-money caps (10 Dec 2026; cloud/src/pilot.ts, cloud/src/engine/awxGuard.ts): a pilot company
// pays on the shared Airwallex sandbox through the existing test-money path, never with keys of its own, under its own
// caps per payment, per day, per month and in all (its balance). Over a cap the payment is refused with the reason
// before anything is sent to the sandbox, and recorded; under them it is paid on the (fake) sandbox. One pilot never
// uses another's budget. Nothing reaches the network: "Airwallex" is the in-memory stand-in.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { useDocStore, type DocStore } from "../src/ap/docStore.js";
import { FakePayeeNames } from "../src/airwallex/payeeName.js";
import { RoutedRail, type Rails3 } from "../src/airwallex/routedRail.js";
import { openDb } from "../src/db/open.js";
import { airwallexActions, ActVerifier, memoryActStore } from "../src/engine/awxActions.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { FakeAirwallex } from "../src/redteam/airwallex.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { cloudGuard } from "../cloud/src/engine/awxGuard.js";
import { sqliteSql } from "../cloud/src/node.js";
import { SAMPLES } from "../cloud/src/engine/samples.gen.js";
import { checkSwitch } from "../cloud/src/try/switches.js";
import { SCHEMA } from "../cloud/src/schema.js";
import { overCap, pilotMoney, pilotUse, setCompanyMode } from "../cloud/src/pilot.js";
import { isTestIban } from "../src/config/testIbans.js";
import { pdfOf } from "./fakes/pdf.js";
import { ADMIN_TOKEN, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import type { Sql } from "../cloud/src/store.js";
import { recordTestKyb } from "./support/pilotKyb.js";

const NOW = new Date("2026-12-10T10:00:00Z");

/** The cloud's database with the deployment's switches at their ceilings, and pilot companies with small caps (whole euros). */
async function cloudSql() {
  const sql = sqliteSql(":memory:");
  await sql.exec(SCHEMA);
  // The companies the guard acts for (since 22 Dec 2026 it reads each one's closed mark before anything is sent).
  for (const id of ["t_pilot_a", "t_pilot_b", "t_ordinary"]) await sql.run("INSERT INTO tenants (id, slug, name, language, created_at) VALUES (?, ?, 'Caps Co', 'en', '2026-12-01')", [id, id]);
  const set = (k: string, v: string) => sql.run("INSERT INTO try_switches (key, value, updated_at) VALUES (?, ?, '') ON CONFLICT(key) DO UPDATE SET value = excluded.value", [k, checkSwitch(k, v)]);
  await set("awx_act", "on"); await set("awx_act_company_cents_day", "100000"); await set("awx_act_global_cents_day", "500000");
  const pilot = async (tenantId: string, eur: { invoice: number; day: number; month: number; budget: number }) =>
    (await recordTestKyb(sql, tenantId, NOW), setCompanyMode(sql, tenantId, { sandbox: true, pilot: true, caps: { invoice_max_cents: eur.invoice * 100, day_cents: eur.day * 100, month_cents: eur.month * 100, budget_cents: eur.budget * 100 } }, "platform:test", NOW));
  return { sql, pilot };
}

describe("the guard's pilot caps, before anything is sent", () => {
  it("refuses over the cap per payment, a day, a month and the balance; records what it lets through; counts money out only", async () => {
    const { sql, pilot } = await cloudSql();
    await pilot("t_pilot_a", { invoice: 300, day: 500, month: 700, budget: 800 });
    let now = NOW;
    const g = cloudGuard({ sql, tenantId: "t_pilot_a", gateway: true, cacheMs: 0, now: () => now });
    await expect(g.spend({ key: "r-big", kind: "transfer", currency: "EUR", cents: 30_001 })).rejects.toThrow(/cap per payment is EUR 300.00 .* nothing was sent/);
    await g.spend({ key: "r1", kind: "transfer", currency: "EUR", cents: 30_000 });
    await g.spend({ key: "r1", kind: "transfer", currency: "EUR", cents: 30_000 }); // a retry under the same request id: counted once
    // A conversion inside the company's own account is not money out: the deployment's caps hold it, not the pilot's.
    await g.spend({ key: "c1", kind: "conversion", currency: "USD", cents: 40_000 });
    await expect(g.spend({ key: "r2", kind: "transfer", currency: "EUR", cents: 20_001 })).rejects.toThrow(/cap a day is EUR 500.00 of test money; EUR 300.00 moved today/);
    await g.spend({ key: "r2", kind: "batch_item", currency: "EUR", cents: 20_000 });
    now = new Date("2026-12-11T10:00:00Z");
    await expect(g.spend({ key: "r3", kind: "transfer", currency: "EUR", cents: 20_001 })).rejects.toThrow(/cap a month is EUR 700.00 of test money; EUR 500.00 moved this month/);
    await g.spend({ key: "r3", kind: "transfer", currency: "EUR", cents: 20_000 });
    now = new Date("2027-01-02T10:00:00Z");
    // A new month: the month's cap starts again, the balance does not.
    await expect(g.spend({ key: "r4", kind: "transfer", currency: "EUR", cents: 10_001 })).rejects.toThrow(/balance is EUR 100.00 of its EUR 800.00/);
    await g.spend({ key: "r4", kind: "transfer", currency: "EUR", cents: 10_000 });
    expect(await pilotUse(sql, "t_pilot_a", now)).toEqual({ day_cents: 10_000, month_cents: 10_000, total_cents: 80_000 });
    expect((await pilotMoney(sql, "t_pilot_a", now))!.balance_cents).toBe(0);
    // Refusals were not recorded: only what was let through.
    expect((await sql.all("SELECT key FROM awx_act_spend WHERE tenant = 't_pilot_a' ORDER BY key")).map((r) => (r as { key: string }).key)).toEqual(["t_pilot_a:c1", "t_pilot_a:r1", "t_pilot_a:r2", "t_pilot_a:r3", "t_pilot_a:r4"]);
  });

  it("is per company: one pilot's spending leaves another's budget whole, and an ordinary company has only the deployment's caps", async () => {
    const { sql, pilot } = await cloudSql();
    await pilot("t_pilot_a", { invoice: 300, day: 300, month: 300, budget: 300 });
    await pilot("t_pilot_b", { invoice: 300, day: 300, month: 300, budget: 300 });
    const a = cloudGuard({ sql, tenantId: "t_pilot_a", gateway: true, cacheMs: 0, now: () => NOW });
    const b = cloudGuard({ sql, tenantId: "t_pilot_b", gateway: true, cacheMs: 0, now: () => NOW });
    const ordinary = cloudGuard({ sql, tenantId: "t_ordinary", gateway: true, cacheMs: 0, now: () => NOW });
    await a.spend({ key: "r1", kind: "transfer", currency: "EUR", cents: 30_000 });
    await expect(a.spend({ key: "r2", kind: "transfer", currency: "EUR", cents: 1 })).rejects.toThrow(/this pilot's cap a day/);
    await b.spend({ key: "r1", kind: "transfer", currency: "EUR", cents: 30_000 });
    await ordinary.spend({ key: "r1", kind: "transfer", currency: "EUR", cents: 90_000 });
    expect((await pilotUse(sql, "t_pilot_b", NOW)).total_cents).toBe(30_000);
    expect(overCap({ invoice_max_cents: 100, day_cents: 100, month_cents: 100, budget_cents: 100 }, { day_cents: 0, month_cents: 0, total_cents: 0 }, 100)).toBeNull();
  });
});

// ---- The engine on the routed rail, with the real guard: the fake sandbox is called only under the caps ----------------

const RP = "engine.example.invalid";
const ORIGIN = `https://${RP}`;
function memoryDocs(): DocStore {
  const kept = new Map<string, Buffer>();
  return { put: (sha, bytes) => { kept.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; }, get: (p) => kept.get(p)! };
}
/** The in-memory stand-in as "Airwallex": ids in Airwallex's shape, so routing by id is real. */
function asAirwallex(fake: FakeAirwallex): Rails3 {
  const out = (v: unknown): unknown => typeof v === "string" ? v.replace(/^([a-z]+)_(\d+)$/, "awx-$1-$2")
    : Array.isArray(v) ? v.map(out) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, out(x)])) : v;
  const back = (v: unknown): unknown => typeof v === "string" ? v.replace(/^awx-([a-z]+)-(\d+)$/, "$1_$2")
    : Array.isArray(v) ? v.map(back) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, back(x)])) : v;
  return new Proxy(fake, { get: (t, k) => {
    const f = (t as unknown as Record<string | symbol, unknown>)[k];
    return typeof f === "function" ? async (...a: unknown[]) => out(await (f as (...x: unknown[]) => Promise<unknown>).apply(t, a.map(back))) : f;
  } }) as unknown as Rails3;
}

/** A pilot company's engine on both banks behind the real guard, a new supplier (EUR 484.00 invoice) added at the sandbox. */
async function pilotCompany(sql: Sql, tenantId: string) {
  const db = openDb(":memory:");
  useDocStore(db, memoryDocs());
  const sim = new FakeAirwallex();
  const awxFake = new FakeAirwallex();
  const store = memoryActStore();
  const guard = cloudGuard({ sql, tenantId, gateway: true, cacheMs: 0, now: () => NOW });
  const rail = new RoutedRail(asAirwallex(awxFake), sim as unknown as Rails3, store, guard, undefined,
    (what, why) => store.note({ at: "t", ref: "", what, bank: "simulated", label: `${what} on the simulated bank: ${why}` }));
  const named = Object.assign(new FakePayeeNames(), { confirmAll: true });
  const host = new EngineHost({
    db, reader: parserOnly, rails: { rail, sim: rail, get batches() { return rail.batches; } } as never,
    payeeVerifier: () => new ActVerifier(named, guard, () => undefined), sandbox: { ibanAllowed: isTestIban },
    rp: { rpId: RP, origin: ORIGIN }, company: { name: "Pilot Co", lang: "en" }, vault: null, feed: null, samples: SAMPLES,
  });
  const acts = airwallexActions({ host, db, rail, guard, store });
  await host.seed();
  const phone = new FakeAuthenticator();
  const start = await host.passkeyStart();
  await host.passkeyFinish({ code: start.code, credential: phone.register({ challenge: start.challenge, origin: ORIGIN, rpId: RP }), label: "Test Owner" });
  const up = await host.uploadSample("unknown"); // Zeeland Verpakkingen, EUR 484.00, a published test IBAN
  let counter = 0;
  const sign = (p: { id: string; terms_sha256: string }) => ({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: challengeFor(p.terms_sha256), origin: ORIGIN, rpId: RP, counter: ++counter }) });
  const invoiceId = up!.invoice!.id;
  const added = await acts.addSupplier(invoiceId, { by: "Test Owner", how: "Called Zeeland's finance desk on the number in our contract file", address: { street: "Havenweg 1", city: "Vlissingen", postcode: "4381 AA" } });
  if (!added.ok) throw new Error(added.reason);
  expect((await acts.approve(sign(added.proposal))).status).toBe("approved");
  return { awxFake, sim, acts, host, sign, invoiceId };
}

describe("caps under pressure", () => {
  it("two payments racing for the last of the day's cap: exactly one is let through", async () => {
    const { sql, pilot } = await cloudSql();
    await pilot("t_pilot_a", { invoice: 500, day: 500, month: 1_000, budget: 1_000 });
    const g = cloudGuard({ sql, tenantId: "t_pilot_a", gateway: true, cacheMs: 0, now: () => NOW });
    const out = await Promise.allSettled([g.spend({ key: "race-1", kind: "transfer", currency: "EUR", cents: 30_000 }), g.spend({ key: "race-2", kind: "transfer", currency: "EUR", cents: 30_000 })]);
    expect(out.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(out.filter((x) => x.status === "rejected")).toHaveLength(1);
    expect((await pilotUse(sql, "t_pilot_a", NOW)).total_cents).toBe(30_000);
  });

  it("a batch refused at a cap gives back what its earlier lines spoke for, and nothing is sent", async () => {
    const { sql, pilot } = await cloudSql();
    await pilot("t_pilot_a", { invoice: 500, day: 500, month: 1_000, budget: 1_000 });
    const guard = cloudGuard({ sql, tenantId: "t_pilot_a", gateway: true, cacheMs: 0, now: () => NOW });
    const store = memoryActStore();
    store.set("ben:awx-ben-1", { bank: "airwallex", twin: null });
    const sent: unknown[] = [];
    const batches = { payingAccount: null, addItems: async (_id: string, items: unknown[]) => { sent.push(...items); return {} as never; } } as never;
    const rail = new RoutedRail(new FakeAirwallex() as unknown as Rails3, new FakeAirwallex() as unknown as Rails3, store, guard, batches);
    const line = (n: number) => ({ requestId: `batch-line-${n}`, beneficiaryId: "awx-ben-1", amountCents: 30_000, currency: "EUR", sourceCurrency: "EUR", method: "LOCAL" as const, reference: `L${n}`, approvalSha256: "a".repeat(64) });
    await expect(rail.within("airwallex", () => rail.batches!.addItems("b-1", [line(1), line(2)] as never))).rejects.toThrow(/cap a day/);
    expect(sent).toHaveLength(0);
    expect((await pilotUse(sql, "t_pilot_a", NOW)).total_cents).toBe(0);
    // A line spoken for before (a retry of a batch already sent) is never given back by a later refusal.
    await guard.spend({ key: "batch-line-9", kind: "batch_item", currency: "EUR", cents: 30_000 });
    await expect(rail.within("airwallex", () => rail.batches!.addItems("b-2", [line(9), line(10)] as never))).rejects.toThrow(/cap a day/);
    expect((await pilotUse(sql, "t_pilot_a", NOW)).total_cents).toBe(30_000);
  });
});

describe("a pilot company's payment on the (fake) shared sandbox", () => {
  it("under its caps: paid at the sandbox, and counted against its balance", async () => {
    const { sql, pilot } = await cloudSql();
    await pilot("t_pilot_a", { invoice: 500, day: 1_000, month: 1_000, budget: 1_000 });
    const w = await pilotCompany(sql, "t_pilot_a");
    const planned = await w.acts.propose(w.invoiceId);
    if (!planned.ok) throw new Error(planned.reason);
    expect((await w.acts.approve(w.sign(planned.proposal))).status).toBe("approved");
    expect(w.awxFake.transfers).toHaveLength(1);
    expect(w.awxFake.transfers[0]!.amountCents).toBe(48_400);
    expect((await pilotMoney(sql, "t_pilot_a", NOW))!).toMatchObject({ total_cents: 48_400, balance_cents: 51_600 });
    // The caps and what was used, each under its own name (the flat day_cents and month_cents are the use).
    expect((await pilotMoney(sql, "t_pilot_a", NOW))!).toMatchObject({ caps: { invoice_max_cents: 50_000, day_cents: 100_000, month_cents: 100_000, budget_cents: 100_000 }, used: { day_cents: 48_400, month_cents: 48_400, total_cents: 48_400 } });
  }, 60_000);

  for (const [what, caps, words] of [
    ["over the cap per payment", { invoice: 400, day: 1_000, month: 1_000, budget: 1_000 }, /cap per payment is EUR 400.00/],
    ["over the day's cap", { invoice: 500, day: 450, month: 1_000, budget: 1_000 }, /cap a day is EUR 450.00/],
    ["over the month's cap", { invoice: 500, day: 1_000, month: 450, budget: 1_000 }, /cap a month is EUR 450.00/],
    ["over its balance", { invoice: 500, day: 1_000, month: 1_000, budget: 450 }, /balance is EUR 450.00/],
  ] as const) {
    it(`${what}: refused with the reason after the signature, and the sandbox is never called`, async () => {
      const { sql, pilot } = await cloudSql();
      await pilot("t_pilot_a", { invoice: 500, day: 1_000, month: 1_000, budget: 1_000 });
      const w = await pilotCompany(sql, "t_pilot_a");
      const planned = await w.acts.propose(w.invoiceId);
      if (!planned.ok) throw new Error(planned.reason);
      // The caps tightened between the plan and the signature (the platform owner): the guard is asked again at the create.
      await pilot("t_pilot_a", caps);
      const out = await w.acts.approve(w.sign(planned.proposal));
      expect(out.settled?.error).toMatch(words);
      expect(w.awxFake.transfers).toHaveLength(0);
      expect(w.sim.transfers).toHaveLength(0);
      expect((await pilotUse(sql, "t_pilot_a", NOW)).total_cents).toBe(0);
    }, 60_000);
  }
});

describe("the cloud's routes refuse a payment over a pilot's cap before anything is filed", () => {
  let c: TestCloud;
  let P: TestTenant;
  beforeAll(async () => { c = testCloud({ engine: true }); P = await c.tenant("capped-pilot", { pilot: true }); }, 60_000);
  afterAll(() => c.close());

  it("Pay answers 409 pilot_cap with the reason, no proposal is filed; within the cap it is filed as before", async () => {
    const text = (no: string) => ["Bergtex Textil GmbH", "Textilweg 4, 72760 Reutlingen", `INVOICE ${no}`, "Invoice date: 9 November 2026", "Due date: 8 January 2027",
      "Subtotal EUR 1,000.00", "VAT 19% EUR 190.00", "Total due EUR 1,190.00", "IBAN: DE89 3704 0044 0532 0130 00", "BIC: COBADEFFXXX", `Payment reference: ${no}`].join("\n");
    const up = await c.req("POST", "/v1/engine/documents", { key: P.session, body: { filename: "b.pdf", base64: Buffer.from(await pdfOf(text("BTX-2026-950"))).toString("base64") } });
    const id = (up.json.invoice as { id: string; status: string }).id;
    expect((up.json.invoice as { status: string }).status).toBe("ready");
    await c.req("POST", `/v1/admin/tenants/${P.id}/pilot`, { key: ADMIN_TOKEN, body: { sandbox: true, invoice_max_eur: 1_000 } });
    const refused = await c.req("POST", `/v1/engine/invoices/${id}/pay`, { key: P.session, body: {} });
    expect(refused.status).toBe(409);
    expect(refused.json).toMatchObject({ code: "pilot_cap" });
    expect(String(refused.json.error)).toMatch(/cap per payment is EUR 1,000.00 of test money and this payment is EUR 1,190.00: nothing was filed/);
    expect((await c.env.engine!(P.id).invoice(id))!.proposal).toBeNull();
    await c.req("POST", `/v1/admin/tenants/${P.id}/pilot`, { key: ADMIN_TOKEN, body: { sandbox: true, invoice_max_eur: 5_000, reason: "back to the default" } });
    const filed = await c.req("POST", `/v1/engine/invoices/${id}/pay`, { key: P.session, body: {} });
    expect(filed.status).toBe(200);
    expect((filed.json.proposal as { id: string }).id).toMatch(/^P-/);
  }, 60_000);
});
