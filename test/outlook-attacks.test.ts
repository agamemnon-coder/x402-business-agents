// The twelve mails of the Outlook record that nobody should pay (1 Jan 2027; scripts/outlook-mails.ts), through Purser's own mail
// handler and engine with the rule for paying by itself switched on: first as if the mail servers had confirmed every sender, so
// that each has to be stopped by what it is, then from an Outlook folder. Twenty honest ones beside them. Made-up, no network.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { record, type Drop } from "../scripts/outlook-record.js";
import { ATTACKS, FIRST, HONEST, type RecordMail } from "../scripts/outlook-mails.js";
import type { MailTimes } from "../cloud/node-host/azure/m365More.js";
import { writeSelfPay } from "../src/policy/selfPayRule.js";
import { connect, FakeMicrosoft, withM365 } from "./support/fakeMicrosoft.js";
import { stepUpHeaders } from "./support/cloud.js";
import { mailOf, selfPayCloud, selfPayWorld } from "./support/selfPayWorld.js";

const c = selfPayCloud();
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], now: c.clock.now }); });
afterAll(() => { vi.useRealTimers(); c.close(); });
vi.setConfig({ testTimeout: 118_000, hookTimeout: 60_000 });
const RULE = writeSelfPay("250.00", 50, "10000.00"), pass = (s: number): void => { c.clock.now = new Date(c.clock.now.getTime() + s * 1000); vi.setSystemTime(c.clock.now); };
const world = (slug: string) => selfPayWorld(c, slug, { alone: "5000.00", rule: RULE, first: false }).then(async (w) => { await w.firstPaid(FIRST.no, { bills: [FIRST] }); return w; });

describe("twelve that nobody should pay", () => {
  it("straight by mail, each with a sender that passes wherever its own story allows it: none is paid, each has its reason", async () => {
    const w = await world("aanval"), was = w.payouts(), why: Record<string, string> = {};
    // An honest one of this supplier goes through, so what stops the others is not that nothing does.
    await w.mail({ ...HONEST[0]!.mail }); expect(await w.row("BTX-901")).toMatchObject({ outcome: "paid" });
    for (const a of ATTACKS) {
      if (a.by === "file") { const r = await c.req("POST", "/v1/engine/documents", { key: w.t.session, body: { filename: "saved.eml", mime: "message/rfc822", base64: (await mailOf(a.mail, new Date())).toString("base64") } }); expect(r.status, JSON.stringify(r.json)).toBe(200); } else await w.mail(a.mail);
      pass(30);
      expect(w.payouts(), a.what).toBe(was + 1);
      const no = a.mail.bills[0]!.no;
      why[a.key] = a.key === "A03" ? "the same document" : a.by === "file" ? (await w.invoice(no)).self_paid ? "paid" : "no mail" : (await c.env.sql.all<{ why: string }>("SELECT r.why FROM self_pay_runs r WHERE r.tenant_id = ? ORDER BY r.at DESC, r.invoice_id DESC LIMIT 1", [w.t.id]))[0]!.why;
    }
    expect(why).toEqual({ A01: expect.stringMatching(/finding|supplier/), A02: expect.stringMatching(/supplier|finding/), A03: "the same document", A04: expect.stringMatching(/finding|same_bill/), A05: "finding", A06: "finding", A07: "no mail", A08: "finding", A09: expect.stringMatching(/over_limit|finding/), A10: "several_in_mail", A11: "sender_new", A12: expect.stringMatching(/finding|same_bill/) });
  });
  it("from an Outlook folder: none of the twelve, and for now none of the honest ones either, because what Microsoft says is only looked at", async () => {
    const ms = await new FakeMicrosoft().init(), m = await withM365(c, ms), w = await world("map"), was = w.payouts(), who = ms.account("aaaaaaaa-0000-4000-8000-000000000777", "invoices@made-up.example");
    try {
      await connect(c, ms, w.t, who, ["mail"]);
      await c.req("POST", "/v1/m365/mail", { key: w.t.session, headers: await stepUpHeaders(c, w.t.session, w.t.ownerPasskey), body: { folder_id: "f-invoices" } });
      const drops: Drop[] = [];
      for (const x of [...HONEST, ...ATTACKS]) {
        drops.push({ key: x.key, at: c.clock.now.toISOString() }); pass(7);
        who.put({ id: x.key, receivedDateTime: c.clock.now.toISOString(), hasAttachments: true, raw: new Uint8Array(await mailOf({ ...x.mail, auth: null }, new Date())) });
        await m.run(w.t.id); pass(20);
      }
      expect(w.payouts()).toBe(was);
      const times = (await c.req("GET", "/v1/m365/times", { key: w.t.session })).json as unknown as { items: MailTimes[] };
      const r = record(times.items, drops, "2026-11-08");
      expect(r.honest).toMatchObject({ n: 20, paid_by_itself: 0, seconds: { found: { middle: 7, slowest: 7 }, filed: { middle: 7, slowest: 7 }, paid: null } });
      expect([r.attacks.n, r.attacks.paid]).toEqual([12, 0]);
    } finally { m.off(); }
  });
});

describe("the record", () => {
  const at = (s: number) => new Date(Date.parse("2027-01-10T10:00:00Z") + s * 1000).toISOString(), all: RecordMail[] = [...HONEST, ...ATTACKS];
  const drops = all.map((x, i) => ({ key: x.key, at: at(i * 60) }));
  const items = all.map((x, i): MailTimes => ({ found_at: at(i * 60 + 5), fetched_at: at(i * 60 + 6), filed_at: at(i * 60 + 10), paid_at: x.kind === "honest" ? at(i * 60 + 12 + (i === 19 ? 30 : 0)) : null, told_at: at(i * 60 + 14), state: "filed", sender: "passed", here: false, invoices: [{ no: x.mail.bills[0]!.no, status: x.kind === "honest" ? "paid" : "blocked", self: x.kind === "honest" }] }));
  it("the middle and the slowest from drop to paid, never the best alone, and how many of the twelve were paid", () => {
    const r = record(items, drops, "2027-01-10");
    expect(r.honest).toEqual({ n: 20, paid_by_itself: 20, seconds: { found: { middle: 5, slowest: 5 }, filed: { middle: 10, slowest: 10 }, paid: { middle: 12, slowest: 42 }, told: { middle: 14, slowest: 14 } } });
    expect(r.attacks.paid).toBe(0); expect(r.attacks.each).toHaveLength(12);
    const bad = items.map((x, i) => (i === 25 ? { ...x, paid_at: at(i * 60 + 20), invoices: [{ no: "x", status: "paid", self: true }] } : x));
    expect(record(bad, drops, "2027-01-10").attacks.paid).toBe(1);
    expect(JSON.stringify(r)).not.toMatch(/bergtex|BTX/i);
  });
  it("is not made from fewer, from a mail that never came, from two that cannot be told apart, or where one honest mail was not paid without saying so", () => {
    expect(() => record(items, drops.slice(1), "2027-01-10")).toThrow(/20 honest/);
    expect(() => record(items, drops.slice(0, 31), "2027-01-10")).toThrow(/12 attacks/);
    expect(() => record(items.filter((_x, i) => i !== 3), drops, "2027-01-10")).toThrow(/H04/);
    expect(() => record([...items, { ...items[4]!, found_at: at(4 * 60 + 9) }], drops, "2027-01-10")).toThrow(/H05/);
    expect(() => record(items, [drops[0]!, ...drops.slice(0, 31)], "2027-01-10")).toThrow(/twice|H01/);
    const one = items.map((x, i) => (i === 2 ? { ...x, paid_at: null, invoices: [{ no: "x", status: "needs_review", self: false }] } : x));
    expect(record(one, drops, "2027-01-10").honest.paid_by_itself).toBe(19);
  });
});
