// The demo's invoices never run out of date (src/engine/tryWorld.ts sampleShift). With their dates of November 2026 and due
// dates of early January 2027, every sample would be late from 9 January on, and there would be nothing left to negotiate.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ADMIN_TOKEN, testCloud, type TestCloud } from "./support/cloud.js";

interface Row { key: string; row: { due_date: string }; expect: { kind: string; status?: string; finding?: string } }
interface Upload { kind: string; sha256: string; invoice?: { id: string; status: string; due_date: string; findings: { code: string }[] } }
const DAY = 86_400_000;
const daysTo = (iso: string, from: string) => Math.round((Date.parse(iso) - Date.parse(from)) / DAY);

let c: TestCloud, n = 0;
const at = (day: string, time = "09:00") => { const now = new Date(`${day}T${time}:00Z`); vi.setSystemTime(now); c.clock.now = now; };
beforeAll(async () => {
  c = testCloud({ engine: true, tryIt: { claude: false } });
  vi.useFakeTimers({ toFake: ["Date"] });
  at("2026-11-13");
  for (const [key, value] of [["starts", "on"], ["starts_per_address_hour", "50"]]) expect((await c.req("POST", "/v1/try/admin", { key: ADMIN_TOKEN, body: { op: "set", key, value } })).status).toBe(200);
});
afterAll(() => { vi.useRealTimers(); c.close(); });

const visitor = async () => {
  const r = await c.req("POST", "/v1/try/start", { body: {}, headers: { "cf-connecting-ip": `198.51.100.${++n}` } });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return r.json.session as string;
};
const rowsOf = async (s: string) => (await c.req("GET", "/v1/engine/samples", { key: s })).json.items as Row[];
const file = async (s: string, key: string) => (await c.req("POST", `/v1/engine/samples/${key}`, { key: s })).json as unknown as Upload;

// The first day, the last before the dates move and the first after, the days around the old due dates, and a year on.
describe.each(["2026-11-13", "2026-12-24", "2026-12-25", "2027-01-02", "2027-01-09", "2027-02-20", "2027-03-20", "2027-12-31"])("a test company made on %s", (day) => {
  it("has samples with the outcome the tray promises, none of them late, and room to negotiate", async () => {
    at(day);
    const s = await visitor(), rows = await rowsOf(s);
    expect(rows.length).toBeGreaterThan(5);
    for (const r of rows) {
      expect(daysTo(r.row.due_date, day), `${r.key} due ${r.row.due_date}`).toBeGreaterThanOrEqual(10);
      const u = await file(s, r.key), codes = u.invoice?.findings.map((f) => f.code) ?? [];
      expect(u.kind, r.key).toBe(r.expect.kind);
      if (r.expect.status) expect(u.invoice?.status, r.key).toBe(r.expect.status);
      if (r.expect.finding) expect(codes, r.key).toContain(r.expect.finding);
      expect(codes, r.key).not.toContain("overdue");
      expect(u.invoice?.due_date, r.key).toBe(r.row.due_date);
      if (r.key !== "clean") continue;
      const deal = await c.req("POST", "/v1/try/negotiate", { key: s, body: { invoice_id: u.invoice!.id } });
      expect(deal.status, JSON.stringify(deal.json)).toBe(200);
      const by = (deal.json.agreement as { pay_by: string }).pay_by;
      expect(by > day && by <= u.invoice!.due_date, by).toBe(true);
    }
  });
});

it("a company keeps the very same files past midnight: the same one again is known", async () => {
  at("2027-01-09", "23:55");
  const s = await visitor(), rows = await rowsOf(s), first = await file(s, "within");
  at("2027-01-10", "00:03");
  expect(await rowsOf(s)).toEqual(rows);
  expect(await file(s, "within")).toMatchObject({ kind: "duplicate_document", sha256: first.sha256 });
});
