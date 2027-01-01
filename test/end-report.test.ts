// The end report (28 Dec 2026, cloud/src/endReport.ts): every figure on it against a small made-up company whose records are
// known, counted by hand here. And what it must never say: a duration nobody measured, a person's waiting as Purser's time, two
// currencies in one sum, another company's rows, a month from practice invoices, a euro for Claude.
import { runInNewContext } from "node:vm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ENDS_PER_MINUTE, endFacts, ENOUGH_ID, subjectOf, timesOf, tookOf, type EndFacts } from "../cloud/src/endReport.js";
import { withOwn } from "../cloud/src/ownInvoice.js";
import { SECURITY_ROUTES } from "../cloud/src/securityAudit.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { PRICES_READ } from "../src/claude/pricing.js";
import { pdfText } from "../src/ap/pdfText.js";
import { ADMIN_TOKEN, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { consolePage } from "../cloud/src/console.js";
import { HUB_WORDS } from "../cloud/src/consolePilotHub.js";
import { REPORT_JS, REPORT_WORDS } from "../cloud/src/consoleReport.js";
import { TODAY_JS } from "../cloud/src/consoleToday.js";
import { OUTSIDE_JS } from "../cloud/src/consolePaidElsewhere.js";
import { endReportPdf, lastsOf, saysOf, usdOf } from "../cloud/src/endReportPdf.js";
import { PILOT_TERMS } from "../cloud/src/pilotAgreement.js";
import { PRIVACY_NOTICE } from "../cloud/src/privacy.js";
import { endFirm, FIVE, many, type EndBill } from "./support/endFirm.js";
import { runPage } from "./support/pageScript.js";

let c: TestCloud, k = 0;
beforeAll(() => { c = testCloud(); c.clock.now = new Date("2026-12-28T12:00:00Z"); });
afterAll(() => c.close());
const firm = async (bills: readonly EndBill[]) => { const t = await c.tenant(`end-${++k}`, { sandbox: true }); await endFirm(c, t, bills); return t; };
const get = async (t: TestTenant, key = t.session) => (await c.req("GET", "/v1/sandbox/end", { key })).json as unknown as EndFacts & { pilot: boolean };
/** Home's own count, by the page's script. */
const PAGE = runInNewContext(`const NL=false,isCn=()=>false,el=()=>null,S=null;${OUTSIDE_JS};${TODAY_JS};({homeCount})`) as { homeCount(m: object, items: object[]): { held: object[]; ready: object[]; fresh: object[] } };
const row = (f: EndFacts, id: string) => f.rows.find((r) => r.id === id)!;

describe("five practice invoices, counted by hand", () => {
  let A: TestTenant, f: EndFacts & { pilot: boolean };
  beforeAll(async () => { A = await firm(FIVE); await endFirm(c, await c.tenant("end-other", { sandbox: true }), many(9)); f = await get(A); });

  it("how many, and how each ended; every one is in exactly one of them", () => {
    expect(f.invoices).toEqual({ total: 5, own: 0, practice: 5, credits: 0, partial: false }); expect(f.pilot).toBe(false);
    expect(f.ended).toEqual({ alone: 3, signed: 1, stopped: 1, waiting: 0, ready: 0, unsure: 0, other: 0 });
    expect(Object.values(f.ended).reduce((a, b) => a + b, 0)).toBe(f.invoices.total);
  });
  it("amounts per currency, never added together", () => {
    expect(f.paid).toEqual({ n: 4, cents: { EUR: 24_000 + 12_500 + 684_000, GBP: 9_900 }, unread: 0 });
    expect(f.stopped).toEqual({ n: 1, cents: { EUR: 431_000 }, unread: 0 });
  });
  it("from coming in to checked: the log's own clock before claude_reads, and nothing for the one without a record", () => {
    expect(f.rows.map((r) => r.checked_ms)).toEqual([5_000, 4_000, 7_000, 6_000, null]);
    expect(f.time.checked).toEqual({ n: 4, middle_ms: 5_500, quickest_ms: 4_000 }); expect(f.time.unknown).toBe(1);
  });
  it("to paid: Purser's own work only; the wait for a person stands apart and is never in it", () => {
    // AP-1: 5 s checked, 3 s its Payer, 0.2 s its code's decision, 0.6 s to pay; it stood 12 s before anybody pressed.
    expect(row(f, "AP-1")).toMatchObject({ work_ms: 8_800, waited_ms: 12_000, pay_ms: 600, held_ms: 0, signed_at: null });
    // AP-3: checked in 7 s, signed after 90 s, paid 2 s later: 9 s of Purser and 83 s of a person.
    expect(row(f, "AP-3")).toMatchObject({ work_ms: 9_000, waited_ms: 83_000, pay_ms: 2_000, signed_at: "2026-12-28T09:11:30.000Z" });
    // AP-5 was paid, and nobody measured its checks: no total for it, and it counts for nothing.
    expect(row(f, "AP-5")).toMatchObject({ work_ms: null, waited_ms: null, pay_ms: 1_000 });
    expect(f.time.paid).toEqual({ n: 3, middle_ms: 8_800, quickest_ms: 4_500 }); expect(f.time.waited).toEqual({ n: 1, middle_ms: 83_000, quickest_ms: 83_000 });
    expect(row(f, "AP-4")).toMatchObject({ how: "stopped", work_ms: null, waited_ms: null, pay_ms: null });
  });
  it("Claude: tokens, calls and dollars in total, per invoice and on average, with the day of the price", () => {
    expect(row(f, "AP-1").claude).toEqual({ calls: 6, input: 6_900, output: 640, cost_usd_micros: 11_460 }); expect(row(f, "AP-1").read_ms).toBe(1_900);
    expect(row(f, "AP-5").claude).toEqual({ calls: 0, input: 0, output: 0, cost_usd_micros: 0 }); expect(row(f, "AP-5").read_ms).toBeNull();
    expect(f.claude).toMatchObject({ calls: 9, input: 13_000, output: 1_520, cost_usd_micros: 12_520, invoices: 4, each_usd_micros: 3_130, rest: { calls: 0 }, prices_read: PRICES_READ, partial: false, models: ["claude-haiku-5-5", "claude-sonnet-5-5"] });
    expect(f.rows.reduce((n, r) => n + r.claude.cost_usd_micros, 0) + f.claude.rest.cost_usd_micros).toBe(f.claude.cost_usd_micros);
  });
  it("why the stopped one was stopped, by the portal's own rule", () => { expect(row(f, "AP-4")).toMatchObject({ why: "w_bank", of: "" }); expect(row(f, "AP-1").why).toBeNull(); });
  it("time saved: nothing before the two answers; after them the test's own minutes, and never a month from practice invoices", async () => {
    expect(f.saved).toEqual({ told: null, by_hand_minutes: null, own_minutes: null, practice_minutes: null, month_minutes: null });
    const told = { invoices: 60, invoices_per: "month", hours: 10, hours_per: "month" };
    expect((await c.req("POST", "/v1/sandbox/time", { key: A.session, body: told })).status).toBe(200);
    // Ten minutes each: three paid alone save all of it, the signed one all but a minute, the stopped one nothing.
    expect((await get(A)).saved).toEqual({ told, by_hand_minutes: 10, own_minutes: null, practice_minutes: 39, month_minutes: null });
  });
});

describe("other months", () => {
  it("nothing came in: every figure is none or null, and nothing is divided by it", async () => {
    const f = await get(await firm([]));
    expect(f).toMatchObject({ from: null, invoices: { total: 0 }, ended: { alone: 0, signed: 0, stopped: 0, waiting: 0, ready: 0, unsure: 0, other: 0 }, time: { checked: null, paid: null, waited: null, unknown: 0 }, claude: { calls: 0, cost_usd_micros: 0, invoices: 0, each_usd_micros: null }, rows: [], more: 0 });
  });
  it("only stopped ones: checked has a time, paid has none", async () => {
    const f = await get(await firm([FIVE[3]!, { ...FIVE[3]!, id: "AP-9", checked: 8 }]));
    expect(f.ended).toMatchObject({ alone: 0, stopped: 2 }); expect(f.time).toMatchObject({ checked: { n: 2, middle_ms: 7_000, quickest_ms: 6_000 }, paid: null, waited: null }); expect(f.paid).toEqual({ n: 0, cents: {}, unread: 0 });
  });
  it("own and practice are counted apart, a credit note is no invoice, one that waits is not stopped", async () => {
    const f = await get(await firm([{ ...FIVE[0]!, own: true }, FIVE[1]!, { id: "AP-7", supplier: "Zadelmakerij Ibers", cents: 5_000, end: "credit", checked: 3, calls: [{ what: "read", input: 10, output: 5, micros: 7, ms: 100, at: 1 }] }, { id: "AP-8", supplier: "Nieuw B.V.", cents: 7_000, end: "waiting", checked: 3, own: true, finding: { code: "new_supplier", level: "wait" } }, { id: "AP-6", supplier: "Klaar B.V.", cents: 7_000, end: "ready", checked: 2 }]));
    expect(f.invoices).toMatchObject({ total: 4, own: 2, practice: 2, credits: 1 }); expect(f.ended).toEqual({ alone: 2, signed: 0, stopped: 0, waiting: 1, ready: 1, unsure: 0, other: 0 }); expect(row(f, "AP-8")).toMatchObject({ why: "w_new", own: true });
    // What Claude read of the credit note is in the total, and under no invoice.
    expect(f.claude.rest).toEqual({ calls: 1, input: 10, output: 5, cost_usd_micros: 7 });
  });
  // 29 Dec 2026: Home said eight were stopped and the report six, for the same company; and six ready ones were "something else".
  it("the counts agree with Home's, in the report and on paper: what is stopped, what can be paid now, and nothing without a name", async () => {
    const check = (id: string, code: string, own = false): EndBill => ({ id, supplier: `Leverancier ${id}`, cents: 7_000, end: "stopped", checked: 2, own, finding: { code, level: "review" } });
    const t = await firm([FIVE[2]!, FIVE[3]!, check("AP-6", "no_text"), check("AP-7", "sum_mismatch"), check("AP-8", "sandbox_real_iban", true), check("AP-9", "sandbox_real_iban", true), { id: "AP-10", supplier: "Klaar B.V.", cents: 7_000, end: "ready", checked: 2 }, { id: "AP-11", supplier: "Kopie B.V.", cents: 7_000, end: "ready", checked: 2 }, { id: "AP-12", supplier: "Nieuw B.V.", cents: 7_000, end: "waiting", checked: 3, finding: { code: "new_supplier", level: "wait" } }]);
    const { sql } = c.env, copy = () => sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, 900000, '2026-12-28T10:00:00.000Z', 'human', 'ap.practice_copy', 'AP-11', ?, ?, ?)", [t.id, JSON.stringify({ of: "AP-9", by: "x" }), "a".repeat(64), "b".repeat(64)]);
    const home = async () => { const items = (await c.req("GET", "/v1/invoices?limit=200", { key: t.session })).json.items as object[]; return PAGE.homeCount({ scopes: ["admin", "ap"], approves: true }, items); };
    // Purser looked at it, and only its supplier is not on the list yet: no hold of its own.
    const set = (patch: object) => sql.run("UPDATE invoices SET body_json = json_patch(body_json, ?) WHERE tenant_id = ? AND id = 'AP-9'", [JSON.stringify(patch), t.id]);
    await sql.run("UPDATE invoices SET body_json = json_set(body_json, '$.own_checked', json('true'), '$.own_debit', json('null')) WHERE tenant_id = ? AND id = 'AP-9'", [t.id]);
    for (const made of [false, true]) {
      if (made) await copy();
      // AP-9 has a practice copy then, ready to be paid with test money: the copy speaks for it, on both.
      const f = await get(t), h = await home();
      expect(f.ended).toEqual({ alone: 0, signed: 1, stopped: made ? 4 : 5, waiting: 1, ready: 2, unsure: 0, other: 0 });
      expect({ stopped: h.held.length, ready: h.ready.length, fresh: h.fresh.length }).toEqual({ stopped: f.ended.stopped, ready: 2, fresh: f.ended.waiting });
      expect(Object.values(f.ended).reduce((a, b) => a + b, 0)).toBe(f.invoices.total); expect(row(f, "AP-8")).toMatchObject({ how: "stopped", why: "w_not_checked" });
      expect(saysOf(f, "en")).toBe(`9 invoices. You signed 1, ${made ? 4 : 5} were stopped, 1 waits for you and 2 are ready to pay.`.replace("9 ", made ? "8 " : "9 ")); expect(saysOf(f, "nl")).toContain("2 zijn klaar om te betalen");
    }
    // Later a second one comes in: the invoice itself is held now, and no copy speaks for that. Both stand there, on Home and in the report.
    await set({ findings: [{ code: "sandbox_real_iban", level: "review", detail: "made up" }, { code: "duplicate", level: "review", detail: "the same bill as AP-8" }] });
    const f = await get(t), h = await home();
    expect(h.held.map((i) => (i as { id: string }).id)).toContain("AP-9"); expect(row(f, "AP-9").how).toBe("stopped"); expect(row(f, "AP-11").how).toBe("ready");
    expect(f.ended).toEqual({ alone: 0, signed: 1, stopped: 5, waiting: 1, ready: 2, unsure: 0, other: 0 }); expect({ stopped: h.held.length, ready: h.ready.length }).toEqual({ stopped: 5, ready: 2 }); expect(f.invoices.total).toBe(9);
  });
  it("a company with more than a hundred practice copies: asked for in parts, as D1 takes 100 values a statement", async () => {
    const own = (id: string): EndBill => ({ id, supplier: `Leverancier ${id}`, cents: 7_000, end: "stopped", checked: 2, own: true, finding: { code: "sandbox_real_iban", level: "review" } }), n = 205;
    const t = await firm([own("AP-1"), own("AP-2"), ...Array.from({ length: n }, (_, i): EndBill => ({ id: `C-${i}`, supplier: "Kopie B.V.", cents: 7_000, end: "ready", checked: 2 }))]), { sql } = c.env;
    for (let i = 0; i < n; i++) await sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, '2026-12-28T10:00:00.000Z', 'human', 'ap.practice_copy', ?, ?, ?, ?)", [t.id, 900_000 + i, `C-${i}`, JSON.stringify({ of: "AP-1", by: "x" }), "a".repeat(64), "b".repeat(64)]);
    let most = 0;
    const counting = new Proxy(sql, { get: (o, k) => { const f = Reflect.get(o, k) as unknown; return typeof f !== "function" ? f : (q: unknown, p?: unknown) => { if (Array.isArray(p)) most = Math.max(most, p.length); return (f as (...a: unknown[]) => unknown).call(o, q, p); }; } });
    const items = (await c.req("GET", "/v1/invoices?limit=200", { key: t.session })).json.items as { id: string; status: string }[], mine = ["AP-1", "AP-2"].map((id) => items.find((i) => i.id === id) ?? { id, status: "blocked", findings: [{ code: "sandbox_real_iban", level: "review" }] });
    const said = await withOwn(new TenantDb(counting, t.id), mine);
    expect(said.map((i) => i.own?.copied)).toEqual([true, undefined]); expect(most).toBeGreaterThan(80); expect(most).toBeLessThanOrEqual(100);
  });
  it("a payment that lay still after the signature lay still: not Purser's work, and not the person's either", async () => {
    const f = await get(await firm([{ ...FIVE[2]!, begun: 690, paid: 691 }]));
    expect(row(f, "AP-3")).toMatchObject({ held_ms: 600_000, pay_ms: 1_000, work_ms: 8_000, waited_ms: 83_000 });
  });
  it("of more than it lists, the newest are listed and all are counted", async () => {
    const f = await get(await firm(many(230))); expect(f.invoices.total).toBe(230); expect(f.rows).toHaveLength(200); expect(f.more).toBe(30); expect(f.rows.at(-1)!.id).toBe("AP-230");
  });
});

describe("the small rules", () => {
  it("the middle of an even number lies between the two, and nothing measured is nothing", () => { expect(tookOf([4, null, 8, 2, 6])).toEqual({ n: 4, middle_ms: 5, quickest_ms: 2 }); expect(tookOf([null])).toBeNull(); });
  it("a row of Claude's names its document or its invoice", () => {
    for (const [s, k] of [["ap.read:0123456789abcdef", "0123456789abcdef"], ["ap.scan:second:0123456789abcdef:again", "0123456789abcdef"], ["ap.check.0123456789abcdef", "0123456789abcdef"], ["ap.code.AP-0001", "AP-0001"], ["ap.review:AP-0001", "AP-0001"]] as const) expect(subjectOf(s), s).toBe(k);
    for (const s of [null, "", "ask.company", "P-0001"]) expect(subjectOf(s)).toBeNull();
  });
  it("a paid day without a time is no duration, and a clock that ran backwards is none either", () => {
    const r = { how: "alone" as const, received_at: "2026-12-28T09:00:00.000Z", asked_at: "2026-12-28T09:00:05.000Z", paid_at: "2026-12-28", decided: { by: "code" as const, name: "", method: "policy", at: "2026-12-28T09:00:05.000Z", limit: null } };
    expect(timesOf(r, 1_000, null, [])).toMatchObject({ checked_ms: 1_000, work_ms: null, waited_ms: null }); expect(timesOf({ ...r, paid_at: "2026-12-28T09:00:04.000Z" }, 1_000, null, []).work_ms).toBeNull();
  });
});

describe("who may read it, and what the owner of Purser hears", () => {
  it("another company's rows are never in it", async () => {
    const [a, b] = [await firm(FIVE.slice(0, 1)), await firm(FIVE)], text = JSON.stringify(await get(a));
    expect(text).not.toContain("Norrvik"); expect((await get(a)).claude.calls).toBe(6); expect((await get(b)).invoices.total).toBe(5);
    expect((await endFacts(new TenantDb(c.env.sql, a.id), c.env.sql, c.clock.now)).invoices.total).toBe(1);
  });
  it("refused for a company that is not a sandbox, for a key without read and for nobody at all", async () => {
    const plain = await c.tenant("end-plain"), a = await firm(FIVE), { json } = await c.req("POST", "/v1/keys", { key: a.session, body: { name: "sync only", scopes: ["sync"] } });
    for (const path of ["/v1/sandbox/end", "/v1/sandbox/end.pdf"]) {
      const no = await c.req("GET", path, { key: plain.session }); expect(no.status).toBe(403); expect(no.json.code).toBe("not_sandbox");
      expect((await c.req("GET", path, { key: json.api_key as string })).status).toBe(403); expect((await c.req("GET", path)).status).toBe(401);
    }
    expect((await c.req("GET", "/v1/sandbox/end", { key: a.key })).status).toBe(200);
    expect(SECURITY_ROUTES["GET /v1/sandbox/end.pdf"]).toBe("data.export");
  });
  it("somebody with the pilot key alone, before any passkey, reads it and says it", async () => {
    const t = await c.tenant("end-look", { sandbox: true, bare: true }), s = await c.req("POST", "/v1/auth/starter", { key: t.starter, body: { terms: PILOT_TERMS.version, privacy_notice: PRIVACY_NOTICE.version } }), key = s.json.session as string;
    expect(s.status).toBe(201); await endFirm(c, t, FIVE); expect((await get(t, key)).ended).toMatchObject({ alone: 3, stopped: 1 }); expect((await c.req("POST", "/v1/feedback", { key, body: { kind: "enough", text: "seen" } })).status).toBe(201);
  });
  it("counted a limited number of times a minute", async () => {
    const a = await firm([]), at = []; c.clock.now = new Date(c.clock.now.getTime() + 60_000);
    for (let i = 0; i <= ENDS_PER_MINUTE; i++) at.push((await c.req("GET", "/v1/sandbox/end", { key: a.session })).status);
    expect(at.filter((s) => s === 200)).toHaveLength(ENDS_PER_MINUTE); expect(at.at(-1)).toBe(429);
  });
  it("'I have seen enough' is kept once and rings once; the owner sees it at that company, the company sees no note of its own", async () => {
    const a = await firm(FIVE), other = await firm([]), rang: string[] = [], had = { out: c.env.outbound, ntfy: c.env.operatorNtfy }, say = (text = "seen", key = a.session) => c.req("POST", "/v1/feedback", { key, body: { kind: "enough", text } });
    c.env.outbound = async (_u: string, i?: RequestInit) => { rang.push(String(i?.body)); return new Response("{}"); }; c.env.operatorNtfy = { url: "https://ntfy.sh/made-up" } as never;
    try {
      expect((await say("yes")).status).toBe(400);
      const [x, y] = await Promise.all([say(), say()]); expect([x.status, y.status].sort()).toEqual([200, 201]); c.clock.now = new Date(c.clock.now.getTime() + 86_400_000 * 2); expect((await say("seen", a.key)).status).toBe(200);
    } finally { c.env.outbound = had.out!; c.env.operatorNtfy = had.ntfy!; }
    expect(rang).toHaveLength(1); expect(rang[0]).toContain("seen enough");
    expect(await c.env.sql.all("SELECT id, text FROM pilot_feedback WHERE tenant_id = ?", [a.id])).toEqual([{ id: ENOUGH_ID, text: "[enough] seen" }]);
    const seen = (await c.req("GET", "/v1/admin/progress", { key: ADMIN_TOKEN })).json.companies as { id: string; enough_at: string | null }[];
    expect(seen.find((r) => r.id === a.id)!.enough_at).toMatch(/^2026-12-28T12/); expect(seen.find((r) => r.id === other.id)!.enough_at).toBeNull();
    expect(((await c.req("GET", `/v1/admin/progress/${a.id}`, { key: ADMIN_TOKEN })).json.steps as { what: string }[]).map((s) => s.what)).toContain("enough");
    // Nothing ended: the company still works, and asks nobody for an answer.
    expect(await c.env.sql.all("SELECT id FROM pilot_next WHERE tenant_id = ?", [a.id])).toEqual([]); expect((await get(a, a.key)).invoices.total).toBe(5);
    const plain = await c.tenant("end-plain-2"), no = await say("seen", plain.session); expect(no.status).toBe(403); expect(no.json.code).toBe("not_sandbox");
  });
});

describe("the page and the paper", () => {
  const html = consolePage("n", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "", engine: true });
  const f = async (bills: readonly EndBill[]) => { const t = await firm(bills); return endFacts(new TenantDb(c.env.sql, t.id), c.env.sql, c.clock.now); };
  const paper = async (x: EndFacts, lang: "en" | "nl") => { const got = await pdfText(new Uint8Array(await endReportPdf(x, lang))); return { text: got.text.replace(/\s+/g, " "), pages: got.pages }; };

  it("the same words in both languages with the same blanks, short, and none of what may not be said", () => {
    const { en, nl } = REPORT_WORDS, all = [...Object.values(en), ...Object.values(nl), ...["en_b", "en_h", "en_p"].flatMap((w) => [HUB_WORDS.en[w as "en_b"], HUB_WORDS.nl[w as "en_b"]])].join("\n");
    expect(Object.keys(nl)).toEqual(Object.keys(en));
    for (const w of Object.keys(en) as (keyof typeof en)[]) { const blanks = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(); expect(nl[w].length, w).toBeGreaterThan(0); expect(blanks(nl[w]), w).toEqual(blanks(en[w])); }
    expect(all).not.toMatch(/€|\u2014|euro|cookie|certified|partner|guarantee|garantie|echt geld|real money/i);
    // The dollars are Claude's; what Purser will cost is not set, and the page says so.
    expect(en.ai_p).toContain("not what Purser will cost"); expect(nl.ai_p).toContain("niet wat Purser gaat kosten"); expect(HUB_WORDS.en.en_p).toContain("Nothing ends"); expect(HUB_WORDS.nl.en_p).toContain("Er stopt niets");
    expect(REPORT_JS).not.toMatch(/innerHTML|insertAdjacentHTML|setAttribute\('style'/);
  });
  it("a company made with a pilot key is led here from the two pages that have nothing for it, and three screens lead here", () => {
    expect(html).toContain("'/report':reportView"); expect(html.match(/history\.replaceState\(null,'','#\/report'\);return route\(\)/g)).toHaveLength(2);
    expect(html).toContain("sgAside(huw('en_b'),seenEnough,'wl-enough')"); expect(html).toContain("done>=3?hubEnough():null"); expect(html).toContain("[hubEnough(),el('h2','hu-h'");
  });
  it("says a time, a cost and the sentence by one rule on the page and on paper", async () => {
    const x = await f(FIVE), empty = await f([]);
    for (const lang of ["en", "nl"] as const) {
      const p = runPage<{ rpLasts: (n: number) => string; rpUsd: (n: number) => string; rpSays: (r: object) => string }>(html, "({rpLasts,rpUsd,rpSays})", { origin: "https://cloud.test", meta: "purser-cloud", stored: { "purser.cloud.language": lang } });
      for (const ms of [0, 1, 49, 600, 1_949, 5_500, 9_949, 9_950, 59_400, 59_600, 60_000, 83_000, 3_599_600, 3_600_000, 7_500_000, 172_000_000, 200_000_000, 864_000_000]) expect(p.rpLasts(ms), `${ms}`).toBe(lastsOf(ms, lang));
      for (const m of [0, 1, 99, 100, 101, 12_520, 999_999, 1_000_000, 1_234_567]) expect(p.rpUsd(m), `${m}`).toBe(usdOf(m, lang));
      for (const r of [x, empty, { ...x, ended: { ...x.ended, alone: 0, waiting: 1 } }]) expect(p.rpSays(r)).toBe(saysOf(r, lang));
    }
    expect([lastsOf(600, "nl"), lastsOf(83_000, "en"), usdOf(1, "en"), usdOf(1_230_001, "nl")]).toEqual(["0,6 s", "1 min 23 s", "$0.0001", "$1,24"]);
    expect(saysOf(x, "en")).toBe("5 invoices. Purser paid 3 by itself, you signed 1 and 1 was stopped."); expect(saysOf(x, "nl")).toBe("5 facturen. Purser betaalde er 3 zelf, jij tekende er 1 en 1 is tegengehouden."); expect(saysOf(empty, "en")).toBe("0 invoices. Nothing was paid or stopped yet.");
  });
  it("the paper: one page for five, two for thirty and for two hundred, each figure of the route on it, no euro for Claude", async () => {
    const x = await f(FIVE), p = await paper(x, "en");
    expect(p.pages).toBe(1); for (const w of ["5 invoices. Purser paid 3 by itself", "5 practice invoices", "€7,205.00 · £99.00", "5.5 s", "8.8 s", "1 min 23 s", "$0.0126", "$0.0032 per invoice", "13,000", "1,520", "30 October 2026", "One invoice has no time on record", "Bank account differs from the one on file."]) expect(p.text, w).toContain(w);
    // Nobody answered the two questions: the paper does not name what it saves.
    expect(p.text).not.toContain("saves you"); expect(p.text).not.toMatch(/a month|per maand/);
    for (const n of [30, 230]) { const y = await f(many(n)), q = await paper(y, "nl"); expect(q.pages, `${n}`).toBe(2); expect(q.text).toContain(`${n} facturen.`); if (n === 230) expect(q.text).toMatch(/Nog \d+ facturen zijn hierboven geteld/); }
    expect((await paper(await f([]), "nl")).pages).toBe(1);
  });
  it("the PDF comes through the route, in the language asked for", async () => {
    const a = await firm(FIVE), r = await c.req("GET", "/v1/sandbox/end.pdf?lang=nl", { key: a.session }); expect(r.status).toBe(200); expect(r.res.headers.get("content-type")).toBe("application/pdf"); expect((await pdfText(new Uint8Array(await r.res.arrayBuffer()))).text).toContain("Elke factuur");
  });
});
