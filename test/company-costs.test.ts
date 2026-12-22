// Costs and Chief (src/company/costs.ts, src/company/chief.ts): what nothing recorded is unknown, the figures from the
// records stay the records', and the morning message holds counts only, once a day, and stops at the owner's word.
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { unitEconomics } from "../src/business/unitEconomics.js";
import { COMPANY_PATH, type CompanyState, type Group, type Item } from "../src/company/api.js";
import { morningDue, morningWords, opening } from "../src/company/chief.js";
import { costItems, costs, RECORDED, type CostsInput } from "../src/company/costs.js";
import { INBOX_KEY_MIN, PilotDesk } from "../worker/src/pilotDesk.js";
import { fakeGet } from "./support/companyDesk.js";
import { TRY_DAILY_BUDGET_USD, TryDesk } from "../worker/src/try.js";
import { sqlOver } from "./support/trySign.js";

const NOW = Date.parse("2026-12-22T09:12:00Z"), DAY = 86_400_000, day = (n: number) => new Date(NOW - n * DAY).toISOString().slice(0, 10);
const input = (o: Partial<CostsInput> = {}): CostsInput => ({ now: NOW, growth: [{ day: day(0), usd: 0.12 }, { day: day(1), usd: 0.3 }, { day: "2026-11-30", usd: 9 }], demo: [], tries: [{ day: day(0), usd: 0.05 }], caps: { growth: 0.5, demo: 50, tries: 3 }, ...o });
const amount = (c: CostsInput, id: string) => costs(c).find((x) => x.id === id)!.amount?.en ?? null;
const item = (id: string, group: Group): Item => ({ id, from: "pilots", group, due: null, title: { en: "Answer Molenaar Techniek", nl: "Antwoord Molenaar Techniek" }, why: { en: "Sanne waits.", nl: "Sanne wacht." }, act: { do: "go", to: "watch", label: { en: "x", nl: "x" } } });

describe("costs", () => {
  it("adds up this month's ledger, says nil only when a ledger said so, and unknown for the rest", () => {
    expect([amount(input(), "growth"), amount(input(), "demo"), amount(input({ demo: null }), "demo"), amount(input(), "tries"), amount(input({ tries: null }), "tries"), amount(input(), "cloud"), amount(input(), "ask"), amount(input(), "hosting")]).toEqual(["USD 0.42", "USD 0.00", null, "USD 0.05", null, null, null, null]);
    for (const c of costs(input())) { expect(c.says.nl, c.id).toBeTruthy(); expect(c.says.en, c.id).not.toMatch(/undefined|NaN/); }
  });
  it("names only figures the records hold", () => {
    const u = unitEconomics();
    expect(RECORDED).toEqual({ per_invoice_usd: String(u.measured.perInvoiceUsd), per_invoice_from: { calls: u.measured.e2eCalls, invoices: u.measured.e2eInvoices, day: "2026-11-10" }, workers_plan_usd: 5 });
  });
  it("asks for a look only when a budget was used up three days running", () => {
    const full = (n: number) => Array.from({ length: n }, (_, i) => ({ day: day(i + 1), usd: 49.9 }));
    expect(costItems(input({ demo: full(2) }))).toEqual([]);
    expect(costItems(input({ demo: full(3) }))).toMatchObject([{ id: "costs:demo:2026-12-22", group: "security", act: { do: "go", to: "costs" } }]);
    expect(costItems(input({ demo: null, growth: null, tries: null }))).toEqual([]);
    expect(costItems(input({ tries: Array.from({ length: 3 }, (_, i) => ({ day: day(i + 1), usd: 2.9 })) }))).toMatchObject([{ id: "costs:tries:2026-12-22" }]);
  });
});

describe("the line above Today", () => {
  it("is counts and kind, by code", () => {
    expect(opening([])).toBeNull();
    expect(opening([item("a", "person")])).toEqual({ en: "One thing today. Someone waits for you.", nl: "Eén ding vandaag. Er wacht iemand op je." });
    expect(opening([item("a", "legal"), item("b", "other"), item("c", "other")])!.nl).toBe("Drie dingen vandaag. Voor de eerste geldt een wettelijke termijn.");
  });
});

describe("the morning message", () => {
  it("holds counts and the address, never a title, a company or a name", () => {
    const w = morningWords([item("a", "legal"), item("b", "person"), item("c", "person"), item("d", "other")], "https://purseragent.com/inbox");
    expect(w).toEqual({ subject: "Purser vandaag: 4 te doen", text: "1 wettelijke termijn, 2 mensen die wachten, 1 overig.\n4 to do: 1 term set by law, 2 people waiting, 1 other.\nhttps://purseragent.com/inbox" });
  });
  it("is due from 7 to 11 in Amsterdam, summer and winter, once a day", () => {
    const at = (iso: string, sent: string | null = null) => morningDue(Date.parse(iso), sent, 1);
    expect([at("2026-12-22T05:59:00Z"), at("2026-12-22T06:00:00Z"), at("2026-12-22T09:59:00Z"), at("2026-12-22T10:00:00Z"), at("2026-07-01T05:00:00Z"), at("2026-12-22T06:00:00Z", "2026-12-22")]).toEqual([false, true, true, false, true, false]);
    expect(morningDue(NOW, null, 0)).toBe(false);
  });

  const INBOX = "i".repeat(INBOX_KEY_MIN), OLD = { portal: { sanctions: { status: "missing", updated_at: null } } };
  function setup(o: { fail?: boolean; silent?: boolean; well?: boolean } = {}) {
    let clock = Date.parse("2026-12-22T06:17:00Z"), ip = 0; const sent: { subject: string; text: string }[] = [], logs: unknown[] = [];
    const desk = new PilotDesk(sqlOver(new Database(":memory:")), { adminToken: "relay-token-for-tests", inboxKey: INBOX, now: () => new Date(clock), log: (l) => logs.push(l),
      ...(o.silent ? {} : { notify: async (n) => { sent.push({ subject: n.subject, text: n.text }); return [{ channel: "ntfy", ok: !o.fail, status: o.fail ? 0 : 200, error: null }]; } }),
      company: { get: fakeGet(o.well ? {} : OLD), uptime: async () => ({ open_alerts: [], last_run_at: new Date(clock).toISOString(), alerting: { ok: true, channels: ["ntfy"], problems: [] } }), settings: { missing: [], off: [] }, deadlines: [], demoSpend: async () => ({ days: [{ day: "2026-12-22", usd: 1.5 }], cap: 50 }) } });
    const ask = async (init: RequestInit = {}) => (await desk.fetch(new Request(`https://purseragent.com${COMPANY_PATH}`, { ...init, headers: { authorization: `Bearer ${INBOX}`, "cf-connecting-ip": `192.0.2.${++ip}`, ...(init.method ? { "content-type": "application/json", origin: "https://purseragent.com" } : {}) } }))).json() as Promise<CompanyState>;
    return { desk, sent, logs, ask, hours: (h: number) => { clock += h * 3_600_000; } };
  }
  const missing = async (s: ReturnType<typeof setup>) => { await s.desk.watchRun(); s.hours(24); };
  it("goes out once in the morning when something waits, and not again that day, also when no channel took it", async () => {
    for (const fail of [false, true]) {
      const s = setup({ fail }); await missing(s); s.sent.length = 0;
      await s.desk.watchRun(); s.hours(1); await s.desk.watchRun(); s.hours(1); await s.desk.watchRun();
      expect(s.sent).toHaveLength(1); expect(s.sent[0]!.text).toContain("1 over geld of veiligheid"); expect(s.sent[0]!.text).not.toMatch(/sanction|portal|portaal/i);
    }
  });
  it("says nothing when nothing waits, when the owner turned it off, or without a channel", async () => {
    const well = setup({ well: true }); await well.desk.watchRun(); expect(well.sent).toEqual([]);
    const off = setup(); expect((await off.ask()).morning).toEqual({ channel: true, on: true });
    const r = await off.ask({ method: "POST", body: JSON.stringify({ action: "morning", on: false }) }); expect(r.morning).toEqual({ channel: true, on: false });
    await missing(off); await off.desk.watchRun(); expect(off.sent).toEqual([]);
    const none = setup({ silent: true }); await missing(none); await none.desk.watchRun(); expect((await none.ask()).morning.channel).toBe(false);
  });
  it("shows the demo's spending on the desk, and a ledger that did not answer as unknown", async () => {
    const c = (await setup().ask()).costs;
    expect(c.find((x) => x.id === "demo")!.amount).toEqual({ en: "USD 1.50", nl: "USD 1,50" });
    expect(c.find((x) => x.id === "tries")!.amount).toBeNull();
  });
  it("reads the ledger of the box for a visitor's task", () => {
    const db = new Database(":memory:"), desk = new TryDesk(sqlOver(db), {});
    db.prepare("INSERT INTO try_spend (day, usd, tries) VALUES ('2026-11-01', 9, 1), ('2026-12-21', 0.25, 4)").run();
    expect(desk.spentSince("2026-12-01")).toEqual({ days: [{ day: "2026-12-21", usd: 0.25 }], cap: TRY_DAILY_BUDGET_USD });
  });
});
