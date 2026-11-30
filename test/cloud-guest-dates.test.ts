// The demo company's dates follow today (30 Nov): on 30 November it showed "figures as of 12 Nov" with its invoices due
// 23 and 17 November, overdue. Now it is seeded at creation with every date moved by whole days, so its month ends
// today (cloud/src/guest/guest.ts demoEnd); its chains are hashed again over the moved dates, so the sync's own checks
// pass; and a new day makes it again. Before the seed's own last day nothing moves. Its invoices are /try's where they
// share a number: BTX-2026-24 is EUR 480.00 in both (src/engine/tryWorld.ts), ZV-4471 EUR 484.00.
import { afterEach, describe, expect, it } from "vitest";
import { DEMO_END, demoEnd, DEMO_TENANT, SEED_END, shiftDays, shiftedSeed } from "../cloud/src/guest/guest.js";
import { SAMPLE_SOURCES } from "../src/engine/tryWorld.js";
import { testCloud, type TestCloud } from "./support/cloud.js";

let c: TestCloud | undefined;
afterEach(() => { c?.close(); c = undefined; });

const open = async (now: string) => {
  c = testCloud();
  c!.clock.now = new Date(now);
  const g = await c!.req("POST", "/v1/auth/guest", { key: null });
  expect(g.status).toBe(200);
  return g.json.session as string;
};
type Inv = { id: string; invoice_no: string; vendor: string; total: string; currency: string; due_date: string; status: string; issue_date?: string };

describe("the demo company's dates", () => {
  it("move by whole days so its month ends today, not before the seed's own end", () => {
    expect(SEED_END).toBe("2026-11-12T16:00:00Z");
    expect(shiftDays(new Date("2026-11-10T09:00:00Z"))).toBe(0);
    expect(shiftDays(new Date("2026-11-12T16:00:00Z"))).toBe(0);
    expect(shiftDays(new Date("2026-11-30T09:00:00Z"))).toBe(17);
    expect(shiftDays(new Date("2026-11-30T17:00:00Z"))).toBe(18);
    expect(demoEnd(new Date("2026-11-30T09:00:00Z"))).toBe("2026-11-29T16:00:00Z");
  });

  it("on 30 November: figures as of the 29th, the waiting invoices not overdue, the chains intact", async () => {
    const s = await open("2026-11-30T09:00:00Z");
    const me = await c!.req("GET", "/v1/me", { key: s });
    expect((me.json.demo as { as_of: string }).as_of).toBe("2026-11-29T16:00:00Z");
    expect(DEMO_END).toBe("2026-11-29T16:00:00Z");
    const items = (await c!.req("GET", "/v1/invoices?limit=50", { key: s })).json.items as Inv[];
    const waiting = items.filter((i) => i.status !== "paid");
    expect(waiting.map((i) => i.invoice_no).sort()).toEqual(["BTX-2026-24", "ZV-4471"]);
    for (const i of waiting) expect({ no: i.invoice_no, overdue: i.due_date < "2026-11-30" }).toEqual({ no: i.invoice_no, overdue: false });
    // The newest activity is on the demo's last day, not on 12 November.
    const head = await c!.env.sql.first<{ ts: string; row_hash: string }>("SELECT ts, row_hash FROM audit_rows WHERE tenant_id = ? ORDER BY seq DESC LIMIT 1", [DEMO_TENANT]);
    expect(head!.ts.slice(0, 10)).toBe("2026-11-29");
    expect(head!.row_hash).toBe((await shiftedSeed(new Date("2026-11-30T09:00:00Z"))).head);
    // A second guest the same day finds it as it is; the next day it is made again.
    const rows = async () => (await c!.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM audit_rows WHERE tenant_id = ?", [DEMO_TENANT]))!.n;
    const n = await rows();
    expect((await c!.req("POST", "/v1/auth/guest", { key: null })).status).toBe(200);
    expect(await rows()).toBe(n);
    c!.clock.now = new Date("2026-12-01T09:00:00Z");
    const next = (await c!.req("POST", "/v1/auth/guest", { key: null })).json.session as string;
    expect(((await c!.req("GET", "/v1/me", { key: next })).json.demo as { as_of: string }).as_of).toBe("2026-11-30T16:00:00Z");
    expect(await rows()).toBe(n);
  });

  it("shares /try's invoices where they share a number", async () => {
    const s = await open("2026-11-30T09:00:00Z");
    const items = (await c!.req("GET", "/v1/invoices?limit=50", { key: s })).json.items as Inv[];
    const tryOf = (no: string) => SAMPLE_SOURCES.find((x) => x.filename.includes(no) || x.text.includes(no));
    const btx = items.find((i) => i.invoice_no === "BTX-2026-24")!;
    const cash = SAMPLE_SOURCES.find((x) => x.key === "cash")!.fields!;
    expect({ vendor: btx.vendor, total: btx.total, currency: btx.currency }).toEqual({ vendor: "Bergtex Textil GmbH", total: (cash.amountCents / 100).toFixed(2), currency: "EUR" });
    const zv = items.find((i) => i.invoice_no === "ZV-4471")!;
    expect(zv.total).toBe("484.00");
    expect(tryOf("ZV-4471")!.text).toContain("Totaal te betalen € 484,00");
    // No invoice number means two different invoices in the two demos.
    for (const i of items) {
      const t = SAMPLE_SOURCES.find((x) => x.fields?.invoiceNo === i.invoice_no);
      if (t) expect({ no: i.invoice_no, total: i.total }).toEqual({ no: i.invoice_no, total: (t.fields!.amountCents / 100).toFixed(2) });
    }
  });

  it("before the seed's last day nothing moves (the recorded month as it was)", async () => {
    const s = await open("2026-11-10T09:00:00Z");
    expect(((await c!.req("GET", "/v1/me", { key: s })).json.demo as { as_of: string }).as_of).toBe("2026-11-12T16:00:00Z");
  });
});
