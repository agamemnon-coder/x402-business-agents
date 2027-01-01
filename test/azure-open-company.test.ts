// The open company (cloud/node-host/azure/openCompany.ts and what it is made of), first by what it refuses: it is not there unless it is
// switched on, for one company that is made up; it files nothing in a pilot, a closed company, one that is no sandbox or while payments
// are frozen; two clocks at once file one invoice and a restart files none again; a moment that was missed stays missed; at 450 it stops
// and says so. It is given five actions of an engine and none of them pays. What the public can read has no account, no address and no other
// company in it, and a forged invoice that got through is shown as that. The real engine, made-up invoices, test money, no network.
import { existsSync, readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { aboutHeaders, aboutPage } from "../cloud/node-host/azure/aboutPage.js";
import { PART_NAMES, type AboutState } from "../cloud/node-host/azure/about.js";
import { OPEN_PATH, OpenWindow, startOpenCompany, stateOf } from "../cloud/node-host/azure/openCompany.js";
import { OpenClock, type ClockOptions, type OpenEngine, type OpenRow } from "../cloud/node-host/azure/openCompanyClock.js";
import { honestInvoice, isForged, isMade, KEPT, labPapers, momentsOf, nextDay, seedFor, SMALL, type Before } from "../cloud/node-host/azure/openCompanyDay.js";
import { openedTree, shown, viewOf } from "../cloud/node-host/azure/openCompanyPage.js";
import { OpenRecord, OUTCOMES } from "../cloud/node-host/azure/openCompanyRecord.js";
import { openScript } from "../cloud/node-host/azure/openCompanyScript.js";
import { readOpenCompanySettings } from "../cloud/node-host/azure/openCompanySettings.js";
import { htmlOf, MAKE_JS, wordsOf, type Tree } from "../cloud/node-host/azure/openCompanyTree.js";
import { OPEN } from "../cloud/node-host/azure/openCompanyWords.js";
import { readParts } from "../cloud/node-host/azure/parts.js";
import { MADE_UP, SettingsRefusedHere } from "../cloud/node-host/settings.js";
import { forgetDeployment, useDeployment } from "../cloud/src/aiReader.js";
import { ROUTES } from "../cloud/src/app.js";
import { setFreeze } from "../cloud/src/platformFreeze.js";
import { azureElsewhere } from "../src/azure/elsewhere.js";
import { TRICK_NAMES, TRICKS } from "../cloud/node-host/azure/fraudLabInvoices.js";
import { SUPPLIERS, totalOf } from "../src/sandbox/generator.js";
import { signWhatWaits } from "./support/openMonth.js";
import { moveClock, OPEN as SLUG, openWorld, type OpenWorld } from "./support/openWorld.js";
import { outsideScripts } from "./support/outsideScripts.js";

vi.setConfig({ testTimeout: 110_000, hookTimeout: 110_000 });
const logged: string[] = [], n0 = ROUTES.length;
const quiet = (): void => { logged.length = 0; for (const k of ["log", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation((l: string) => { logged.push(String(l)); }); };
beforeEach(quiet);
afterEach(() => { vi.restoreAllMocks(); expect(ROUTES).toHaveLength(n0); });
const why = (): string[] => logged.filter((l) => l.includes("azure_open_company_still")).map((l) => (JSON.parse(l) as { why: string }).why);
const IBAN = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,}/, MAIL = /[^\s@"]+@[^\s@"]+\.[a-z]{2,}/i;

describe("its settings", () => {
  it("none is off; what is half set, misspelled, not made up, another part's company or without the page is refused, never with a value", () => {
    const o = { madeUp: [SLUG, "live-stage"], page: true, others: ["live-stage"] };
    expect([readOpenCompanySettings({}, o), readOpenCompanySettings({ AZURE_OPEN_COMPANY: " " }, o)]).toEqual([null, null]);
    expect(readOpenCompanySettings({ AZURE_OPEN_COMPANY: SLUG }, o)).toEqual({ company: SLUG, day: 12 });
    const said = (env: Record<string, string>, w = o): string => { try { readOpenCompanySettings(env, w); return ""; } catch (e) { expect(e).toBeInstanceOf(SettingsRefusedHere); return (e as SettingsRefusedHere).problems.join("\n"); } };
    for (const [env, w, says] of [
      [{ AZURE_OPEN_DAY: "5" }, o, "AZURE_OPEN_COMPANY is not set"], [{ AZURE_OPEN_COMPANY: "Hunter2 Ltd" }, o, "not a company's short name"], [{ AZURE_OPEN_COMPANY: "hunter2-ltd" }, o, "named as made up"], [{ AZURE_OPEN_COMPANY: "live-stage" }, o, "another part"],
      [{ AZURE_OPEN_COMPANY: SLUG, AZURE_OPEN_DAY: "13" }, o, "from 1 to 12"], [{ AZURE_OPEN_COMPANY: SLUG, AZURE_OPEN_DAY: "0" }, o, "from 1 to 12"], [{ AZURE_OPEN_COMPANY: SLUG, AZURE_OPEN_DAY: "1e1" }, o, "from 1 to 12"],
      [{ AZURE_OPEN_COMPANY: SLUG, AZURE_OPEN_LIMIT: "hunter2" }, o, "AZURE_OPEN_LIMIT is no setting"], [{ AZURE_OPEN_COMPANY: SLUG }, { ...o, page: false }, "AZURE_ABOUT_PAGE is not"],
    ] as const) { const s = said(env, w as typeof o); expect(s, JSON.stringify(env)).toContain(says); expect(s.toLowerCase()).not.toContain("hunter2"); }
    const env = { AZURE_ABOUT_PAGE: "on", AZURE_OPEN_COMPANY: SLUG, [MADE_UP]: `${SLUG},live-stage` };
    expect(readParts(env).openCompany).toEqual({ company: SLUG, day: 12 });
    expect(() => readParts({ ...env, AZURE_LIVE_COMPANY: SLUG })).toThrow(SettingsRefusedHere);
    expect(() => readParts({ ...env, AZURE_OPNE_DAY: "3" })).toThrow(SettingsRefusedHere);
  });
  it("is joined with the rule for paying by itself as soon as that is in the repository", () => {
    const parts = readFileSync("cloud/node-host/azure/parts.ts", "utf8");
    if (existsSync("cloud/src/selfPayRun.ts")) expect(parts).toMatch(/pay: async \(tenantId, ids\) => \(await import\("\.\.\/\.\.\/src\/selfPayRun\.js"\)\)\.afterFiled\(\{ sql, engine \}, tenantId, ids, "made_here"\)\s*\}\)/);
    else expect(parts).toContain("startOpenCompany({ settings: p.openCompany!, sql, engine, pay: null })");
  });
});

describe("a day", () => {
  const onFile = SUPPLIERS.filter((s) => s.currency === "EUR" && !["stockline", "kanaalweg"].includes(s.key));
  it("has twelve moments, each in its own twelfth, three of them forged and one large; the same each time; also on the two days of 23 and 25 hours", () => {
    for (const day of ["2027-01-24", "2027-03-28", "2027-10-31", "2027-02-28"]) {
      const m = momentsOf("t_a", day);
      expect(m.map((x) => x.slot)).toEqual([...Array(12).keys()]);
      expect([m.filter((x) => isForged(x.kind)).length, m.filter((x) => x.kind === "large").length, m.filter((x) => x.kind === "small").length + m.filter((x) => x.kind === "odd").length]).toEqual([3, 1, 8]);
      for (const [i, x] of m.entries()) { expect(x.at).toBeLessThan(x.until); if (i) expect(x.at).toBeGreaterThan(m[i - 1]!.until - 1); }
      expect(m.at(-1)!.until).toBe(momentsOf("t_a", nextDay(day))[0]!.at - (momentsOf("t_a", nextDay(day))[0]!.at - m.at(-1)!.until));
      expect(momentsOf("t_a", day)).toEqual(m);
      expect(momentsOf("t_b", day).map((x) => x.at)).not.toEqual(m.map((x) => x.at));
      const copy = m.findIndex((x) => x.kind === "duplicate" || x.kind === "changed_amount");
      if (copy >= 0) expect(m.findIndex((x) => x.kind === "odd")).toBeLessThan(copy);
    }
    const nine = new Set([0, 1, 2].flatMap((d) => momentsOf("t_a", nextDay("2027-01-24", d)).map((x) => x.kind).filter(isForged)));
    expect([...nine].sort()).toEqual([...TRICK_NAMES].sort());
    for (let many = 1; many < 12; many++) for (const day of ["2027-01-24", "2027-01-25", "2027-01-26"]) { const k = momentsOf("t_a", day, many).map((x) => x.kind); expect(k).toHaveLength(many); expect(k.some((x) => x === "duplicate" || x === "changed_amount") && !k.includes("odd")).toBe(false); }
  });
  it("five weeks of honest ones: never the same sum twice for one supplier, small ones together within the limit, large ones above it, no number twice, no French one that is large", () => {
    const before: Before[] = [], numbers = new Set<string>(), limit = 250_000;
    for (let d = 0, day = "2027-01-24"; d < 37; d++, day = nextDay(day)) for (const m of momentsOf("t_a", day)) {
      if (!isMade(m.kind)) { const p = labPapers({ seed: seedFor({ key: "t_a", day, onFile, billTo: "X", before, at: m.at }), day, onFile, billTo: "X" }).get(m.kind)!; expect(p.trick).toBe(m.kind === "odd" ? null : m.kind); before.push({ vendor: p.supplier, cents: p.total, at: m.at }); continue; }
      const i = honestInvoice({ key: "t_a", m, large: m.kind === "large", onFile, before, limit })!;
      expect(i, `${day} ${m.slot}`).not.toBeNull();
      const cents = totalOf(i), mine = before.filter((x) => x.vendor === i.supplier.name && m.at - x.at < 27 * 86_400_000 && x.cents <= limit);
      expect([i.fraud, i.email, i.note, i.printedTotalCents, numbers.has(`${i.supplier.name} ${i.invoiceNo}`), before.some((x) => x.vendor === i.supplier.name && x.cents === cents)]).toEqual([false, null, null, null, false, false]);
      if (m.kind === "large") { expect(cents).toBeGreaterThan(limit); expect(i.supplier.lang).not.toBe("fr"); } else { expect(cents).toBeGreaterThanOrEqual(SMALL.least); expect(cents).toBeLessThanOrEqual(SMALL.most); expect(mine.reduce((n, x) => n + x.cents, cents)).toBeLessThanOrEqual(limit); }
      expect(i.dueDate > day).toBe(true);
      numbers.add(`${i.supplier.name} ${i.invoiceNo}`); before.push({ vendor: i.supplier.name, cents, at: m.at });
    }
    expect(numbers.size).toBeGreaterThan(290);
  });
});

describe("pieces of a page", () => {
  it("words are words: markup in one is shown, and no script, style or handler can be a piece", () => {
    const bad = `<img src=x onerror="alert(1)">`;
    expect(htmlOf(["p", { title: bad }, bad])).toBe(`<p title="&#60;img src=x onerror=&#34;alert(1)&#34;&#62;">&#60;img src=x onerror=&#34;alert(1)&#34;&#62;</p>`);
    for (const t of [["script", null, "x"], ["p", { onclick: "x" }], ["p", { style: "x" }], ["p x", null], ["iframe", null]] as unknown as Tree[]) expect(() => htmlOf(t)).toThrow(/no such/);
    expect(MAKE_JS).toContain("createTextNode"); expect(MAKE_JS).not.toMatch(/innerHTML|insertAdjacent|outerHTML/);
  });
  it("both languages have the same words, every trick, way and mark among them, and none has a long dash or calls Purser a bank", () => {
    const keys = (v: unknown, at = ""): string[] => (v && typeof v === "object" ? Object.entries(v).flatMap(([k, x]) => keys(x, `${at}.${k}`)) : [`${at}:${typeof v}`]);
    expect(keys(OPEN.nl).filter((k) => !/none\.\d/.test(k))).toEqual(keys(OPEN.en).filter((k) => !/none\.\d/.test(k)));
    for (const l of ["en", "nl"] as const) {
      const all = JSON.stringify(OPEN[l], (_, v: unknown) => (typeof v === "function" ? (v as (...a: unknown[]) => unknown).length > 1 ? String((v as (...a: unknown[]) => unknown)(3, 2, 1, 4)) : String((v as (x: unknown) => unknown)(3)) : v));
      expect(all).not.toMatch(/[\u2013\u2014]|\bbank\b|undefined|NaN/i);
      expect(Object.keys(OPEN[l].tricks.names).sort()).toEqual([...TRICK_NAMES].sort());
      expect(Object.keys(OPEN[l].is).sort()).toEqual([...OUTCOMES].sort());
      for (const t of TRICK_NAMES) for (const c of TRICKS[t].seen) expect(OPEN[l].found(c).length).toBeGreaterThan(5);
    }
  });
});

describe("where nothing may go", () => {
  let w: OpenWorld;
  beforeAll(async () => { quiet(); w = await openWorld({ start: "2027-01-23T12:00:00Z", suppliers: [], rule: false }); });
  afterAll(() => { w.c.close(); moveClock(null); forgetDeployment(); });
  const at = (slot = 0, day = "2027-01-24"): void => { w.to(momentsOf("a month", day)[slot]!.at + 1_000); };
  const clockOn = (more: Partial<ClockOptions> = {}): OpenClock => new OpenClock({ settings: { company: SLUG, day: 12 }, sql: w.c.env.sql, engine: (id) => w.c.env.engine!(id), pay: null, key: "a month", ...more });
  const rows = (): Promise<OpenRow[]> => w.c.env.sql.all<OpenRow>("SELECT * FROM azure_open_invoices ORDER BY n").catch(() => []);

  it("no such company, a pilot, one not named as made up, one that is no sandbox, a closed one, and while payments are frozen: nothing is filed, and it is said once", async () => {
    at();
    const never = (): never => { throw new Error("the engine was asked"); };
    expect([await clockOn({ settings: { company: "nobody", day: 12 }, engine: never }).tick(), why()]).toEqual([null, ["no_company"]]);
    const { sql } = w.c.env, clock = clockOn({ engine: never });
    await sql.run("UPDATE company_modes SET pilot = 1 WHERE tenant_id = ?", [w.t.id]); await clock.tick(); await clock.tick();
    await sql.run("UPDATE company_modes SET pilot = 0, sandbox = 0 WHERE tenant_id = ?", [w.t.id]); await clock.tick();
    await sql.run("UPDATE company_modes SET sandbox = 1 WHERE tenant_id = ?", [w.t.id]);
    const named = (...who: string[]): void => { forgetDeployment(); useDeployment({ ELSEWHERE: azureElsewhere(null, who) }); };
    named("another"); await clock.tick(); expect(await clock.standing()).toBeNull(); named(SLUG);
    expect(why()).toEqual(["no_company", "not_made_up"]);
    await sql.run("UPDATE tenants SET closed_at = '2027-01-23T00:00:00Z' WHERE id = ?", [w.t.id]); await clock.tick(); expect(await clock.standing()).toBeNull(); await sql.run("UPDATE tenants SET closed_at = NULL WHERE id = ?", [w.t.id]);
    await setFreeze(sql, { on: true, by: "x", reason: "a test of the freeze", now: new Date() }); await clock.tick(); expect(await clock.standing()).toEqual({ id: w.t.id, still: "closed", next: null }); await setFreeze(sql, { on: false, by: "x", reason: "a test of the freeze", now: new Date() });
    expect(why()).toEqual(["no_company", "not_made_up", "company_closed", "frozen"]);
    expect(await rows()).toEqual([]);
  });
  it("no supplier on file: nothing is filed, and the page says why", async () => {
    at();
    const clock = clockOn({ engine: (id) => new Proxy({} as OpenEngine, { get: (_, k) => (k === "payees" ? async () => ({ on: false, items: [] }) : () => { throw new Error(`asked for ${String(k)} of ${id}`); }) }) });
    expect(await clock.tick()).toBeNull();
    expect([why(), (await clock.standing())?.still, await rows()]).toEqual([["no_supplier"], "no_supplier", []]);
  });
  it("where no supplier can send one now, that is worked out once and not every ten seconds", async () => {
    at(momentsOf("a month", "2027-01-24").findIndex((x) => !isMade(x.kind)));
    let asked = 0;
    // Only the supplier of whom nothing is ever made.
    const clock = clockOn({ engine: () => new Proxy({} as OpenEngine, { get: (_, k) => (k === "payees" ? async () => { asked++; return { on: false, items: [{ name: "Stockline Data GmbH", iban_last4: SUPPLIERS.find((s) => s.key === "stockline")!.iban.slice(-4) }] }; } : () => { throw new Error(String(k)); }) }) });
    expect([await clock.tick(), await clock.tick(), await clock.tick(), asked, why()]).toEqual([null, null, null, 1, ["nothing_to_send"]]);
  });
  it("two clocks at once file one, one clock asked twice files one, and a server that starts again files none; only five actions of the engine are asked, and none pays", async () => {
    at();
    const asked = new Set<string>(), engine = (id: string): OpenEngine => new Proxy(w.c.env.engine!(id), { get: (t, k) => { asked.add(String(k)); return t[k as keyof typeof t]; } }), a = clockOn({ engine }), b = clockOn({ engine });
    const got = await Promise.all([a.tick(), a.tick(), b.tick()]);
    expect(got.filter((n) => n !== null).length).toBeGreaterThanOrEqual(1);
    expect((await rows()).map((r) => [r.n, r.slot])).toEqual([[1, 0]]);
    expect(await clockOn({ engine }).tick()).toBeNull();
    expect(await w.engine().invoices()).toHaveLength(1);
    for (let s = 1; s < 4; s++) { at(s); await a.tick(); }
    expect((await rows()).map((r) => [r.n, r.slot])).toEqual([[1, 0], [2, 1], [3, 2], [4, 3]]);
    expect([...asked].sort()).toEqual(["fileSandbox", "payees", "sandboxDocument", "sync", "upload"]);
    const all = await w.engine().invoices();
    expect([all.length, all.some((i) => i.status === "paid" || i.proposal)]).toEqual([4, false]);
  });
  it("one that was cut off between its place and its filing is not filed later, and is no invoice on the wall; a moment that was missed stays missed", async () => {
    at(4);
    const broken = clockOn({ engine: (id) => new Proxy(w.c.env.engine!(id), { get: (t, k) => (k === "fileSandbox" || k === "upload" ? async () => { throw new Error("the server stopped"); } : t[k as keyof typeof t]) }) });
    expect(await broken.tick()).toBe(5);
    expect(await clockOn().tick()).toBeNull();
    const k = await new OpenRecord(w.c.env.sql, w.t.id).look(new Date());
    expect([k.items.length, k.counts.now]).toEqual([5, 1]);
    // Two moments go by without a server; the next is filed, and they are not.
    at(7); await clockOn().tick();
    const later = await new OpenRecord(w.c.env.sql, w.t.id).look(new Date());
    expect([(await rows()).map((r) => r.slot), later.items.map((i) => i.n)]).toEqual([[0, 1, 2, 3, 4, 7], [1, 2, 3, 4, 6]]);
  });
  it("what the rule pays is asked for the engine's own papers only, after they are in the books; a rule that fails leaves the invoice as it is", async () => {
    const asked: string[][] = [];
    const clock = clockOn({ pay: async (t, ids) => { expect(t).toBe(w.t.id); asked.push([...ids]); throw new Error("no answer"); } });
    for (let s = 8; s < 12; s++) { at(s); await clock.tick(); }
    const made = (await rows()).filter((r) => r.slot >= 8 && isMade(r.kind)), byDoc = new Map((await w.engine().invoices()).map((i) => [i.doc_sha256, i]));
    expect(asked).toEqual(made.map((r) => [byDoc.get(r.doc_sha256)!.id]));
    expect((await rows()).filter((r) => r.slot >= 8).length).toBeGreaterThan(made.length);
    for (const r of made) expect(byDoc.get(r.doc_sha256)).toMatchObject({ practice: true });
    for (const r of (await rows()).filter((x) => !isMade(x.kind))) expect(byDoc.get(r.doc_sha256)?.practice ?? false).toBe(false);
  });
  it("when the month's most is used, nothing is filed, the place is given back, and the page does not promise a next one", async () => {
    const { sql } = w.c.env, many = (await rows()).length, clock = clockOn();
    at(0, "2027-01-25");
    await sql.run("UPDATE company_modes SET invoice_quota = 1 WHERE tenant_id = ?", [w.t.id]); await sql.run("UPDATE intake_counts SET n = 200 WHERE tenant_id = ?", [w.t.id]);
    expect([await clock.tick(), await clock.tick(), why(), (await rows()).length, (await clock.standing())?.still]).toEqual([null, null, ["invoice_quota"], many, "closed"]);
    await sql.run("UPDATE company_modes SET invoice_quota = 450 WHERE tenant_id = ?", [w.t.id]);
    const other = momentsOf("a month", "2027-01-25").findIndex((x, i) => i > 0 && isForged(x.kind) && x.kind !== "duplicate" && x.kind !== "changed_amount");
    at(other, "2027-01-25"); expect(await clock.tick()).toBe((await rows()).at(-1)!.n); expect((await clock.standing())?.still).toBeNull();
  });
  it("at 450 it stops, and says so", async () => {
    at(11, "2027-01-25");
    await w.c.env.sql.run(`INSERT INTO azure_open_invoices SELECT tenant_id, 1000 + x, 'x' || x, 0, due_at, at, kind, seed, 'x' || x, NULL, paper_json, NULL FROM azure_open_invoices, (WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < ${KEPT}) SELECT x FROM c) WHERE n = 1`);
    const clock = clockOn();
    expect([await clock.tick(), why(), await clock.standing()]).toEqual([null, ["full"], { id: w.t.id, still: "full", next: null }]);
    await w.c.env.sql.run("DELETE FROM azure_open_invoices WHERE n > 1000");
    expect((await clock.standing())?.still).toBeNull();
  });
});

describe("what anybody can read", () => {
  let w: OpenWorld, other: string;
  beforeAll(async () => {
    quiet(); w = await openWorld({ start: "2027-01-23T12:00:00Z", suppliers: ["schoonhuis", "duinwater", "scheldefrigo"] });
    // Another company in the same cloud, with an invoice of its own.
    const t = await w.c.tenant("another", { sandbox: true }); other = t.id;
    await w.c.env.engine!(t.id).fileSandbox({ ...honestInvoice({ key: "z", m: { day: "2027-01-23", slot: 3, at: Date.now() }, large: false, onFile: SUPPLIERS.slice(0, 1), before: [], limit: 50_000 })!, invoiceNo: "ANOTHER-1" }, undefined, undefined, true);
    await w.c.env.engine!(t.id).sync();
    for (let d = 0, day = "2027-01-24"; d < 3; d++, day = nextDay(day)) {
      await w.day(day, d === 2 ? { until: Date.parse("2027-01-26T12:00:00Z") } : {});
      // The first evening the owner signs the first of each supplier: from then on the rule may pay its small ones.
      if (!d) expect(await signWhatWaits(w)).toBeGreaterThan(3);
    }
    const k = await new OpenRecord(w.c.env.sql, w.t.id).look(new Date()), large = k.items.find((i) => i.kind === "large" && i.outcome === "waits")!;
    await w.sign(large.id!);
  });
  afterAll(() => { w.c.close(); moveClock(null); forgetDeployment(); });
  const look = () => new OpenRecord(w.c.env.sql, w.t.id).look(new Date());

  it("each figure is what the engine itself says of those invoices, and what got through is counted as that", async () => {
    const k = await look(), byId = new Map((await w.engine().invoices()).map((i) => [i.id, i])), HELD = ["needs_review", "blocked", "needs_vendor"];
    expect(k.items.length).toBeGreaterThan(20);
    for (const i of k.items) {
      const v = byId.get(i.id!)!;
      expect(v.doc_sha256).toMatch(/^[0-9a-f]{64}$/);
      if (i.outcome === "stopped") expect([i.forged, HELD.includes(v.status)]).toEqual([true, true]);
      if (i.outcome === "through") expect([i.forged, v.payable]).toEqual([true, true]);
      if (i.outcome === "signed") expect([v.status, v.proposal!.terms_sha256]).toEqual(["paid", i.signed]);
      if (i.outcome === "alone" || i.outcome === "pressed") expect([v.status, i.signed, v.practice]).toEqual(["paid", null, true]);
      if (i.outcome === "held") expect([i.forged, HELD.includes(v.status)]).toEqual([false, true]);
      if (i.outcome === "waits") expect([i.forged, v.status === "ready" || v.status === "waiting_cfo"]).toEqual([false, true]);
    }
    const c = k.counts;
    expect(Object.values(c).reduce((a, b) => a + b, 0)).toBe(k.items.length);
    expect([c.signed >= 1, c.stopped >= 3, c.stopped + c.through, k.needed]).toEqual([true, true, k.forged, k.items.length - c.alone - c.now]);
    expect(k.tricks.reduce((n, t) => n + t.sent, 0)).toBe(k.forged);
    // No forged one was ever paid without a person, and none of the rule's is anything but the engine's own paper.
    for (const i of k.items) if (i.outcome === "alone") expect(isMade(i.kind)).toBe(true);
    if (w.rule) expect(c.alone).toBeGreaterThan(0); else expect(c.alone).toBe(0);
    const s = stateOf(k, { still: null, next: null });
    expect([s.invoices, s.forged + s.honest, s.needed_a_person]).toEqual([k.items.length, k.items.length, k.needed]);
  });
  it("the month's sums are those of the company's own ledger, and its debits are its credits", async () => {
    const k = await look(), lines = await w.c.env.sql.all<{ account: string; debit_cents: number; credit_cents: number; entry_id: number }>("SELECT * FROM ledger_lines WHERE tenant_id = ? AND currency = 'EUR' AND posting_date LIKE ? AND entry_id NOT IN (SELECT entry_id FROM ledger_entries WHERE tenant_id = ? AND entry_json LIKE '%\"opening|%')", [w.t.id, `${k.books.month}%`, w.t.id]), sum = (a: RegExp): number => lines.filter((l) => a.test(l.account)).reduce((n, l) => n + l.debit_cents - l.credit_cents, 0);
    expect([k.books.vat_back, k.books.vat_due, k.books.costs, k.books.debit]).toEqual([sum(/^1510$/), 0 - sum(/^2210$/), sum(/^[5-8]/), lines.reduce((n, l) => n + l.debit_cents, 0)]);
    expect(k.books.debit).toBe(k.books.credit);
    expect(k.books.vat_back).toBeGreaterThan(0);
  });
  it("the same after a restart and after one more look, and a second look reads only what is new", async () => {
    const r = new OpenRecord(w.c.env.sql, w.t.id), a = await r.look(new Date()), b = await r.look(new Date()), c = await look();
    for (const x of [b, c]) expect({ ...x, looked_at: "" }).toEqual({ ...a, looked_at: "" });
  });
  it("three addresses answer: the figures without one free word, the pieces of the page, one invoice; nothing of another company, no whole account, no mail address; what is asked wrong is refused", async () => {
    const o = startOpenCompany({ settings: { company: SLUG, day: 12 }, sql: w.c.env.sql, engine: (id) => w.c.env.engine!(id), pay: null, key: "a month", everyMs: 3_600_000 });
    try {
      await o.clock.tick();
      const get = async (p: string) => w.c.req("GET", p), all: string[] = [];
      const s = await get(OPEN_PATH); expect(s.status).toBe(200); all.push(JSON.stringify(s.json));
      expect(s.json).toMatchObject({ made_up_company: true, test_money_only: true, most: KEPT });
      const names = (await look()).items.flatMap((i) => [i.paper.supplier, i.paper.number]);
      for (const n of names) expect(all[0]).not.toContain(n);
      const p = await get(`${OPEN_PATH}/page?lang=nl`); expect(p.status).toBe(200); all.push(JSON.stringify(p.json));
      const v = p.json as unknown as { v: string; days: { rings: unknown[] }[] };
      expect((await get(`${OPEN_PATH}/page?lang=nl&v=${encodeURIComponent(v.v)}`)).json).toEqual({ v: v.v });
      for (const i of (await look()).items) for (const l of ["en", "nl"]) { const one = await get(`${OPEN_PATH}/invoices/${i.n}?lang=${l}`); expect(one.status).toBe(200); all.push(JSON.stringify(one.json)); }
      for (const [n, status] of [["0", 400], ["451", 400], ["1e1", 400], ["-1", 400], ["abc", 400], ["__proto__", 400], ["449", 404]] as const) expect([n, (await get(`${OPEN_PATH}/invoices/${n}`)).status]).toEqual([n, status]);
      const said = all.join("\n");
      for (const x of ["ANOTHER-1", other, w.t.id, w.t.owner, SLUG]) expect(said).not.toContain(x);
      expect(said).not.toMatch(IBAN); expect(said).not.toMatch(MAIL);
      for (const q of SUPPLIERS) { expect(said).not.toContain(q.iban); expect(said).not.toContain(q.iban.slice(4, -4)); }
      for (const m of ["POST", "PUT", "DELETE"]) expect((await w.c.req(m, OPEN_PATH, { body: {}, headers: { origin: w.c.env.origin } })).status).toBeGreaterThanOrEqual(404);
      // Gone when the company is: the page is then as it is without it.
      await w.c.env.sql.run("UPDATE tenants SET closed_at = '2027-01-26T00:00:00Z' WHERE id = ?", [w.t.id]); w.to(Date.now() + 10_000);
      expect([(await get(OPEN_PATH)).status, (await get(`${OPEN_PATH}/page`)).status, (await get(`${OPEN_PATH}/invoices/1`)).status, await o.onPage("en", null)]).toEqual([404, 404, 404, null]);
      await w.c.env.sql.run("UPDATE tenants SET closed_at = NULL WHERE id = ?", [w.t.id]); w.to(Date.now() + 10_000);
      expect((await o.onPage("en", "1"))?.at?.n).toBe(1);
      expect([(await o.onPage("en", "x"))?.at, (await o.onPage("en", "449"))?.at]).toEqual([null, null]);
    } finally { await o.stop(); }
    expect((await w.c.req("GET", OPEN_PATH)).status).toBe(404);
  });
  it("a thousand who watch cost what one costs", async () => {
    let asked = 0;
    const sql = new Proxy(w.c.env.sql, { get: (t, k) => { const f = Reflect.get(t, k) as unknown; return typeof f === "function" && ["all", "first", "run"].includes(String(k)) ? (...a: unknown[]) => { asked++; return (f as (...x: unknown[]) => unknown).apply(t, a); } : f; } });
    const win = new OpenWindow({ sql, clock: { standing: async () => ({ id: w.t.id, still: null, next: null }) }, now: () => new Date() });
    await win.view("en"); const one = asked;
    const views = await Promise.all(Array.from({ length: 1_000 }, (_, i) => win.view(i % 2 ? "en" : "nl")));
    expect([asked, new Set(views.filter((_, i) => i % 2)).size]).toEqual([one, 1]);
    win.changed(); await Promise.all(Array.from({ length: 1_000 }, () => win.view("en")));
    expect(asked).toBeLessThanOrEqual(one * 2);
  });
  it("the page: its first line is what it is, each mark has its words, a seal stands only where a person signed, and the newest of each kind takes its turn with when it came", async () => {
    const k = await look();
    for (const l of ["en", "nl"] as const) {
      const v = viewOf(k, { still: null, next: "2027-01-26T13:20:00.000Z" }, l), state = { looked_at: k.looked_at, running_since: k.looked_at, commit: null, test_money_only: true, made_up_companies_only: true, on_azure: true, parts: PART_NAMES.map((name) => ({ name, on: false, started: null, life: null })) } as AboutState;
      const page = aboutPage({ state, lang: l, nonce: "n0", live: { no: null, today: null }, open: { view: v, at: null } }), body = page.slice(page.indexOf("<body>"));
      expect(body.replace(/<svg[\s\S]*?<\/svg>/, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()).toMatch(new RegExp(`^Purser ${OPEN[l].test.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
      expect([outsideScripts(page).match(/<h1/g)?.length, [...page.matchAll(/<script[^>]*>/gi)].map((m) => m[0])]).toEqual([1, ['<script nonce="n0">', '<script nonce="n0">']]);
      expect(outsideScripts(page)).not.toMatch(/(?:src|href)="(?!\/|#|https:\/\/github\.com\/)/);
      expect(page).not.toMatch(/ style="| on[a-z]+="/);
      for (const m of body.matchAll(/<a class="r r-([a-z]+)"[^>]*>/g)) { expect(m[0]).toContain(`, ${OPEN[l].is[m[1] as never] as string}"`); expect(m[0].includes("data-sha")).toBe(m[1] === "signed"); }
      expect(body.match(/<a class="r [^>]*tabindex="0"/g)).toHaveLength(1);
      expect([...body.matchAll(/<a class="r /g)]).toHaveLength(k.items.length);
      expect(v.papers.map((p) => p.n)).toEqual(shown(k).map((i) => i.n));
      for (const p of v.papers) { const t = htmlOf(p.tree); expect(t).toMatch(/op-when/); expect(t.replace(/<q .*?<\/q>/gs, ""), "an amount is written as the reader writes it").not.toMatch(/\bEUR \d/); if (k.items.find((i) => i.n === p.n)!.outcome !== "signed") expect(t).not.toContain("data-sha"); }
      const js = openScript(l, v);
      expect(js).not.toMatch(/innerHTML|insertAdjacentHTML|document\.write|\beval\b|new Function/); expect(js).not.toContain("</script");
    }
    expect(aboutHeaders("n0", "en", true)["content-security-policy"]).toBe("default-src 'none'; style-src 'nonce-n0'; script-src 'nonce-n0'; connect-src 'self'; font-src 'self'; img-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'");
  });
  it("the headline is what was done, in words that are true at none, one, few and many; who it needed stands under it, always", async () => {
    const k = await look(), said = (alone: number, needed: number, now = 0, day = 5, l: "en" | "nl" = "en"): string => {
      const counts = { ...k.counts, alone, now, stopped: 4, through: 1 }, items = Array.from({ length: alone + needed + now }, () => k.items[0]!);
      return wordsOf(viewOf({ ...k, day, counts, needed, items, forged: 5 }, { still: null, next: null }, l).head).replace(/\s+/g, " ").trim();
    };
    const under = " This company does not exist. Its books do. Day 5. ", forged = " 5 were forged: 4 stopped, 1 got through.";
    expect(said(242, 166)).toBe(`408 invoices. 242 paid themselves.${under}166 needed a person.${forged}`);
    expect(said(7, 1)).toBe(`8 invoices. 7 paid themselves.${under}1 needed a person.${forged}`);
    expect(said(6, 0)).toBe(`6 invoices. 6 paid themselves.${under}None needed a person.${forged}`);
    expect(said(3, 33)).toBe(`36 invoices. Every one checked.${under}3 paid themselves. 33 needed a person.${forged}`);
    expect(said(1, 35)).toBe(`36 invoices. Every one checked.${under}1 paid itself. 35 needed a person.${forged}`);
    expect(said(0, 36)).toBe(`36 invoices. Every one checked.${under}None paid itself yet. 36 needed a person.${forged}`);
    expect(said(0, 35, 1)).toBe(`36 invoices. 35 checked so far.${under}None paid itself yet. 35 needed a person.${forged}`);
    expect(said(2, 5, 0, 1)).toBe(`Day 1. 7 invoices. This company does not exist. Its books do. 2 paid themselves. 5 needed a person.${forged}`);
    expect(said(242, 166, 0, 5, "nl")).toMatch(/^408 facturen\. 242 betaalden zichzelf\. .* Dag 5\. 166 hadden een mens nodig\. 5 waren vals: 4 gestopt, 1 kwam erdoor\.$/);
    expect(said(0, 36, 0, 5, "nl")).toMatch(/^36 facturen\. Allemaal nagekeken\. .* Nog geen betaalde zichzelf\. 36 hadden een mens nodig\./);
    expect(said(1, 1, 0, 1, "nl")).toMatch(/^Dag 1\. 2 facturen\. .* 1 betaalde zichzelf\. 1 had een mens nodig\./);
  });
  it("a miss is shown as a miss, a forged one says what was wrong with it, and a supplier whose name is markup is a name", async () => {
    const r = new OpenRecord(w.c.env.sql, w.t.id), k = await r.look(new Date());
    for (const i of k.items.filter((x) => x.forged)) for (const l of ["en", "nl"] as const) {
      const t = wordsOf(openedTree(l, (await r.one(i.n, new Date()))!));
      expect(t).toContain(OPEN[l].one.head[i.outcome]);
      if (i.outcome === "through") expect(t).toContain(OPEN[l].one.missed); else expect(t).toMatch(l === "en" ? /Seen for what it is|Stopped, and for another reason/ : /Gezien als wat hij is|Tegengehouden, maar om iets anders/);
      if (i.kind === "changed_account") expect(t).toContain(OPEN[l].on_file);
    }
    const x = (await r.one(1, new Date()))!, bad = "<b>Boo</b>";
    expect(htmlOf(openedTree("en", { ...x, item: { ...x.item, paper: { ...x.item.paper, supplier: bad, lines: [{ text: bad, qty: 1, amount: "1" }] } } }))).not.toContain(bad);
  });
});
