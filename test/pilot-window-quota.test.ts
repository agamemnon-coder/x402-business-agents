// 24 Dec 2026: "30 more days and 100 more invoices" told every owner of a pilot there was room, while the month's own
// quota stayed at 100 and refused number 101 (cloud/src/pilot.ts reserveIntake). The extension now lets the extra invoices
// in, and nothing else: not one more than the new limit, no more practice invoices, no more money.
import { runInNewContext } from "node:vm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OPS_JS, OPS_WORDS } from "../cloud/src/consolePilotOps.js";
import { intakeUsage, PRACTICE_QUOTA, PilotRefused, companyMode, reserveIntake, setCompanyMode, type IntakeChannel } from "../cloud/src/pilot.js";
import { pilotSummary } from "../cloud/src/pilotEnd.js";
import { pilotWindow } from "../cloud/src/pilotWindow.js";
import { ADMIN_TOKEN, testCloud, type TestCloud } from "./support/cloud.js";
import { recordTestAgreement } from "./support/pilotAgreement.js";
import { recordTestKyb } from "./support/pilotKyb.js";

let c: TestCloud;
beforeAll(() => { c = testCloud(); });
afterAll(() => c.close());

async function pilot(slug: string, invoice_quota?: number) {
  const t = await c.tenant(slug), now = c.clock.now;
  await recordTestKyb(c.env.sql, t.id, now);
  await recordTestAgreement(c.env.sql, t.id, now);
  await setCompanyMode(c.env.sql, t.id, { sandbox: true, pilot: true, ...(invoice_quota === undefined ? {} : { invoice_quota }), caps: { invoice_max_cents: 123_400 } }, "platform:test", now);
  await pilotWindow(c.env.sql, t.id, now);
  return t;
}
const take = async (id: string, n: number, channel: IntakeChannel = "upload") => {
  let ok = 0, refused = "";
  for (let i = 0; i < n; i++) await reserveIntake(c.env.sql, id, channel, c.clock.now).then(() => { ok++; }, (e: unknown) => { refused = e instanceof PilotRefused ? e.code : String(e); });
  return { ok, refused };
};
const extend = (id: string, b: Record<string, unknown>) => c.req("POST", `/v1/admin/tenants/${id}/pilot/window`, { key: ADMIN_TOKEN, body: { days: 30, invoices: 100, reason: "asked to go on", ...b } });

describe("an extended pilot", () => {
  it("takes the extra invoices in the same month, and not one more", async () => {
    const t = await pilot("more-room"), before = (await companyMode(c.env.sql, t.id))!;
    expect(await take(t.id, 101)).toEqual({ ok: 100, refused: "pilot_ended" });
    const r = await extend(t.id, {});
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ window: { invoice_limit: 200, used: 100 }, invoice_quota: 200 });
    expect(await take(t.id, 101)).toEqual({ ok: 100, refused: "pilot_ended" });
    // Nothing else moved: the money caps, the practice allowance, the mode.
    const after = (await companyMode(c.env.sql, t.id))!;
    expect(after).toMatchObject({ sandbox: before.sandbox, pilot: before.pilot, caps: before.caps });
    // Both logs and the owners' notice say the new month's number.
    const e = await c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'pilot.settings_changed' ORDER BY rowid", [t.id]);
    expect(JSON.parse(e.at(-1)!.detail_json)).toMatchObject({ invoice_limit: "200", invoice_quota: "200", reason: "asked to go on" });
  });

  it("gives no more practice invoices, however often it is extended", async () => {
    const t = await pilot("no-more-practice");
    for (let i = 0; i < 3; i++) await extend(t.id, {});
    expect((await companyMode(c.env.sql, t.id))!.invoice_quota).toBe(400);
    expect(await take(t.id, PRACTICE_QUOTA + 5, "generated")).toEqual({ ok: PRACTICE_QUOTA, refused: "invoice_quota" });
    expect((await intakeUsage(c.env.sql, t.id, c.clock.now)).practice).toEqual({ used: PRACTICE_QUOTA, quota: PRACTICE_QUOTA });
    expect((await pilotSummary(c.env.sql, t.id, "https://cloud.test", c.clock.now))!.practice).toEqual({ used: PRACTICE_QUOTA, quota: PRACTICE_QUOTA });
  });

  it("days only: the month's number stays as it was; a higher one is never lowered", async () => {
    const low = await pilot("days-only", 20), high = await pilot("high-already", 1_000);
    expect((await extend(low.id, { invoices: 0 })).json).toMatchObject({ window: { invoice_limit: 100 }, invoice_quota: 20 });
    expect((await extend(high.id, {})).json).toMatchObject({ window: { invoice_limit: 200 }, invoice_quota: 1_000 });
  });

  it("without a reason, or by the company itself: refused, and nothing is raised", async () => {
    const t = await pilot("not-asked");
    expect((await extend(t.id, { reason: undefined })).status).toBe(400);
    expect((await c.req("POST", `/v1/admin/tenants/${t.id}/pilot/window`, { key: t.session, body: { days: 30, invoices: 100, reason: "me" } })).status).toBeGreaterThanOrEqual(401);
    expect((await companyMode(c.env.sql, t.id))!.invoice_quota).toBe(100);
    expect((await pilotWindow(c.env.sql, t.id, c.clock.now))!.invoice_limit).toBe(100);
  });
});

describe("the operator's page after an extension", () => {
  it("shows the new invoices a month in the row and in its field, without a reload", async () => {
    // Just enough of a page for the row: elements that keep their text, value and click.
    const el = (_tag: string, _cls = "", kids?: unknown) => ({ textContent: typeof kids === "string" ? kids : "", kids, value: "", hidden: false, classList: { add: () => undefined }, setAttribute: () => undefined, replaceChildren: () => undefined, append: () => undefined, focus: () => undefined }) as Record<string, unknown>;
    const made: Record<string, unknown>[] = [];
    const keep = (...a: [string, string?, unknown?]) => { const x = el(...a); made.push(x); return x; };
    const { opsPilot, opsRow } = runInNewContext(`${OPS_JS};({opsPilot,opsRow})`, { NL: false, el: keep, btn: (s: string) => keep("button", "", s), note: (s: string) => keep("p", "", s), stamp: String, t: (k: string) => k }) as { opsPilot(c: object, call: unknown): unknown; opsRow(c: object, call: unknown): unknown };
    const company = { id: "t_x", slug: "x", pilot: { ends_at: "2026-12-01", used: 100, invoice_limit: 100, ended: "invoices" }, limits: { invoice_max_eur: 5_000, day_eur: 20_000, month_eur: 100_000, budget_eur: 250_000, invoice_quota: 100 } };
    opsPilot(company, async () => ({ window: { ends_at: "2027-01-01", used: 100, invoice_limit: 200, ended: null }, invoice_quota: 200 }));
    opsRow(company, null);
    const field = () => made.find((x) => x.id === "op-invoice-quota-x")!.value, line = () => made.some((x) => /200/.test(String(x.textContent)) && /250,000/.test(String(x.textContent)));
    expect(field()).toBe("100");
    expect(line()).toBe(false);
    const click = (x: Record<string, unknown>) => (x.onclick as () => unknown)();
    await click(made.find((x) => x.id === "op-extend-x")!);
    made.find((x) => x.id === "op-ext-why-x")!.value = "asked to go on";
    await click(made.find((x) => x.kids === OPS_WORDS.en.ext_go)!);
    expect(field()).toBe("200");
    expect(line()).toBe(true);
  });
});
