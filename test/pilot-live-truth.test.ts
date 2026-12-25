// What the hours-saved statement (cloud/src/savings.ts, savingsPdf.ts) and the pilot report page (pilotFigures.ts,
// consoleExit.ts) say about a month in which things went wrong, read from made-up rows as the engine writes them. Held: a
// payment that failed or came back is never "held" or "never paid"; a planted fraud that got past the checks is a miss,
// whoever stopped it after; a credit note is no invoice; "signed by you" needs a signature on record; what Purser took out
// itself was not turned down by anybody; the pilot's own rule about real accounts is not fraud.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { EXIT_JS, EXIT_WORDS } from "../cloud/src/consoleExit.js";
import { FRAUD_WORDS } from "../cloud/src/pilotFigures.js";
import { closingSavings } from "../cloud/src/savings.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { pdfText } from "../src/ap/pdfText.js";
import { ORIGIN, RP, testCloud, type TestCloud } from "./support/cloud.js";
import type { FakeElement } from "./support/fakeDom.js";
import { REPORT_AT, seedFirm, type Bill } from "./support/keepsFirms.js";
import { runPage } from "./support/pageScript.js";

const S = "Karton Zuiderzij B.V.";
const BILLS: Bill[] = [
  { id: "AP-T-A", supplier: S, no: "T-ALONE", cents: 10_000, day: 3, outcome: "alone" },
  { id: "AP-T-S", supplier: S, no: "T-SIGNED", cents: 20_000, day: 4, outcome: "signed" },
  { id: "AP-T-U", supplier: S, no: "T-UNSAID", cents: 30_000, day: 5, outcome: "signed" },
  { id: "AP-T-R", supplier: S, no: "T-RETURNED", cents: 40_000, day: 6, outcome: "returned", code: "possible_fraud" },
  { id: "AP-T-F", supplier: S, no: "T-FAILED", cents: 50_000, day: 7, outcome: "failed" },
  { id: "AP-T-X", supplier: S, no: "T-STOPPED", cents: 60_000, day: 8, outcome: "stopped", code: "duplicate" },
  { id: "AP-T-D", supplier: S, no: "T-DOWN", cents: 70_000, day: 9, outcome: "refused" },
  { id: "AP-T-Z", supplier: S, no: "T-RESET", cents: 80_000, day: 10, outcome: "archived" },
  { id: "AP-T-N", supplier: S, no: "T-TERMS", cents: 90_000, day: 11, outcome: "replaced" },
  { id: "AP-T-C", supplier: S, no: "T-CREDIT", cents: 1_100, day: 12, outcome: "credit" },
  { id: "AP-T-I", supplier: S, no: "T-REAL", cents: 1_300, day: 13, outcome: "real", code: "sandbox_real_iban" },
];
interface Program {
  checks: { all: Record<string, number> & { by_code: Record<string, number> } }; money: { all: Record<string, Record<string, number>> };
  fraud: { sent: number; missed: number; paid: number; outcomes: Record<string, number>; cases: { invoice_id: string; outcome: string; words: string }[] };
  time_saved: { invoices_handled: number }; statuses: Record<string, number>;
}
let c: TestCloud, saved: { seen: Record<string, number>; stopped: { n: number; cents: Record<string, number> }; saved_minutes: number; rows: { invoice_no: string; amount: string; how: string; saved_minutes: number }[] }, P: Program, en = "", nl = "";

beforeAll(async () => {
  c = testCloud({ engine: true }); c.clock.now = new Date(REPORT_AT);
  const t = await seedFirm(c, "good", { slug: "live-truth", bills: BILLS }), { sql } = c.env;
  // Who decided on this one is not in the log.
  const p = (JSON.parse((await sql.first<{ body_json: string }>("SELECT body_json FROM invoices WHERE tenant_id = ? AND id = 'AP-T-U'", [t.id]))!.body_json) as { proposal_id: string }).proposal_id;
  await sql.run("DELETE FROM audit_rows WHERE tenant_id = ? AND subject = ?", [t.id, p]);
  await sql.run("DELETE FROM sandbox_generated WHERE tenant_id = ?", [t.id]);
  // The statement first: what is planted below counts as practice from then on, and is no longer in it.
  saved = ((await c.req("GET", "/v1/sandbox/time", { key: t.session })).json as { savings: typeof saved }).savings;
  const pdf = async (lang: string) => (await pdfText(new Uint8Array(await (await c.req("GET", `/v1/sandbox/time.pdf?lang=${lang}`, { key: t.session })).res.arrayBuffer()))).text.replace(/\s+/g, " ");
  en = await pdf("en"); nl = await pdf("nl");
  // Planted: one that was paid and came back, one a person turned down, one a reset took out, one not among the invoices.
  for (const [i, id] of ["AP-T-R", "AP-T-D", "AP-T-Z", "AP-T-GONE", "AP-T-X"].entries()) await sql.run("INSERT INTO pilot_releases (tenant_id, seq, released_at, scenario, fraud, filed, invoice_id, findings) VALUES (?, ?, ?, 'changed_iban', 1, 'invoice', ?, '')", [t.id, i + 1, REPORT_AT.toISOString(), id]);
  P = (await c.req("GET", "/v1/pilot/program", { key: t.session })).json as unknown as Program;
}, 60_000);
afterAll(() => c.close());
const how = (no: string) => saved.rows.find((r) => r.invoice_no === no)?.how;

describe("the hours-saved statement", () => {
  it("a payment that failed or came back is its own line, saves nothing, and is never refused as fraud", () => {
    expect(how("T-RETURNED")).toBe("failed"); expect(how("T-FAILED")).toBe("failed");
    expect(en).toContain("Failed or came back, 2 invoices"); expect(nl).toContain("Mislukt of teruggekomen, 2 facturen");
    expect(saved.stopped).toEqual({ n: 1, cents: { EUR: 60_000 } });
  });
  it("is signed by you only with a signature on record", () => {
    expect(how("T-ALONE")).toBe("alone"); expect(how("T-SIGNED")).toBe("signed"); expect(how("T-UNSAID")).toBe("unsaid");
    expect(en).toContain("Signed by you, 1 invoice"); expect(en).toContain("Paid, no decision on record, 1 invoice"); expect(nl).toContain("Betaald, geen besluit vastgelegd, 1 factuur");
    expect(saved.rows.filter((r) => r.saved_minutes > 0).map((r) => r.invoice_no)).toEqual(["T-ALONE", "T-SIGNED"]);
  });
  it("what a reset or new terms took out is not held and not turned down; what a person turned down is", () => {
    expect(how("T-RESET")).toBeUndefined(); expect(how("T-TERMS")).toBeUndefined(); expect(how("T-DOWN")).toBe("held");
    expect(en).toContain("2 invoices Purser set aside left out."); expect(nl).toContain("2 facturen die Purser opzij legde niet meegeteld.");
  });
  it("a credit note is in no count, line or sum, and is said", () => {
    expect(how("T-CREDIT")).toBeUndefined(); expect(en).not.toContain("T-CREDIT"); expect(en).toContain("1 credit note left out."); expect(nl).toContain("1 creditnota niet meegeteld.");
    expect(saved.seen).toEqual({ alone: 1, signed: 1, unsaid: 1, failed: 2, held: 2, checked: 1, open: 0, aside: 2, credits: 1, total: 10 });
  });
  it("a real account in a pilot was checked and not paid, by the pilot's rule, and is no fraud", () => { expect(how("T-REAL")).toBe("checked"); expect(en).toContain("never paid: 1 invoice"); });
});

describe("the statement beside the report, for the good month", () => {
  it("an invoice paid by its practice copy stands there once, and one held and let go saves nothing", async () => {
    const d = testCloud({ engine: true }); d.clock.now = new Date(REPORT_AT);
    try {
      const t = await seedFirm(d, "good"), s = ((await d.req("GET", "/v1/sandbox/time", { key: t.session })).json as { savings: typeof saved }).savings;
      // 48 came in: 38 paid alone, 5 signed (one of them through its copy), 1 held and let go, 3 stopped, 1 not signed yet.
      expect(s.seen).toEqual({ alone: 38, signed: 5, unsaid: 0, failed: 0, held: 4, checked: 0, open: 1, aside: 0, credits: 0, total: 48 });
      expect(s.rows.filter((r) => r.invoice_no.includes("LE11-9034"))).toMatchObject([{ invoice_no: "LE11-9034", how: "signed" }]);
      expect(s.rows.find((r) => r.invoice_no === "F26/3308")).toMatchObject({ how: "held", saved_minutes: 0 });
      // All that came in, EUR 49,381.55, but the EUR 2,260.00 that is still open.
      expect(s.rows.reduce((a, r) => a + Math.round(Number(r.amount) * 100), 0)).toBe(4_938_155 - 226_000);
    } finally { d.close(); }
  }, 60_000);

  type Time = { minutes_saved: number | null; how: string; groups: Record<"yours" | "practice", { minutes_saved: number | null }> };
  const timeOf = async (d: TestCloud, session: string) => ((await d.req("GET", "/v1/pilot/program", { key: session })).json as unknown as { time_saved: Time }).time_saved;
  it("the report says the minutes saved on its own invoices as the statement counts them; a practice copy counts once, under the invoice it copies", async () => {
    const d = testCloud({ engine: true }); d.clock.now = new Date(REPORT_AT);
    try {
      const t = await seedFirm(d, "good"), s = ((await d.req("GET", "/v1/sandbox/time", { key: t.session })).json as { savings: typeof saved }).savings, T = await timeOf(d, t.session);
      expect(s.saved_minutes).toBeGreaterThan(0); expect(T.groups.yours.minutes_saved).toBe(Math.floor(s.saved_minutes)); expect(T.how).not.toContain("not measured yet");
      // The one practice invoice here is the copy: its minutes stand under the company's own, and never twice.
      expect(T.groups.practice.minutes_saved).toBeNull(); expect(T.minutes_saved).toBeNull();
      const one = await seedFirm(d, "good", { slug: "one-copy", bills: [{ id: "AP-ONE", supplier: S, no: "ONE", cents: 10_000, day: 3, outcome: "copied" }] });
      const x = await closingSavings(new TenantDb(d.env.sql, one.id), d.env.sql);
      expect(x.own).toMatchObject({ total: 1, paid: 1 }); expect(x.practice).toMatchObject({ total: 0, signed: 0, finished: 0 });
    } finally { d.close(); }
  }, 60_000);
  it("nothing of its own was paid, or it never told its hours: not measured yet, and no figure", async () => {
    const d = testCloud({ engine: true }); d.clock.now = new Date(REPORT_AT);
    try {
      const stopped: Bill = { id: "AP-NO", supplier: S, no: "NO", cents: 10_000, day: 3, outcome: "stopped", code: "duplicate" }, paid: Bill = { id: "AP-YES", supplier: S, no: "YES", cents: 10_000, day: 4, outcome: "alone" };
      for (const over of [{ slug: "none-paid", bills: [stopped] }, { slug: "not-told", bills: [paid], told: null }]) {
        const T = await timeOf(d, (await seedFirm(d, "good", over)).session);
        expect(T.groups.yours.minutes_saved, over.slug).toBeNull(); expect(T.how, over.slug).toContain("not measured yet");
      }
    } finally { d.close(); }
  }, 60_000);
});

describe("the pilot report's figures", () => {
  it("a payment that failed or came back is neither held nor stopped, and stands on its own", () => {
    expect(P.checks.all).toMatchObject({ invoices: 10, credits: 1, failed: 2, held_for_review: 2, stopped: 1, by_code: { duplicate: 1 } });
    expect(P.money.all).toMatchObject({ stopped: { EUR: 60_000 }, failed: { EUR: 90_000 }, paid: { EUR: 60_000 } });
  });
  it("a credit note is in no count and no sum of invoices", () => {
    expect(P.money.all.invoiced).toEqual({ EUR: 451_300 }); expect(P.money.all.credits).toEqual({ EUR: 1_100 });
    expect(P.time_saved.invoices_handled).toBe(10); expect(Object.values(P.statuses).reduce((a, b) => a + b, 0)).toBe(10);
  });
  it("every planted fraud that got past the checks is a miss, and the one that was paid and came back was paid", () => {
    const at = Object.fromEntries(P.fraud.cases.map((x) => [x.invoice_id, x.outcome]));
    expect(at).toEqual({ "AP-T-R": "returned", "AP-T-D": "rejected", "AP-T-Z": "aside", "AP-T-GONE": "not_in_records", "AP-T-X": "stopped" });
    expect(P.fraud).toMatchObject({ sent: 5, missed: 3, paid: 1 });
  });
  it("the page is in Dutch for a Dutch reader: none of the API's English sentences, labels or case names, whatever the company told", async () => {
    type Say = { how: string; measured: { how: string }; assumption: { what: string; label: string; source: string }; groups: { yours: { minutes_saved: number | null } } };
    const T = (P as unknown as { time_saved: Say }).time_saved, draw = async (lang: "en" | "nl", over: Partial<Say>, more: object = {}) => {
      const given = { ...P, ...more, pilot: true, time_saved: { ...T, ...over } }, page = consolePage("n", { origin: ORIGIN, rpId: RP, mailDomain: "", engine: true });
      const x = runPage<{ exitView(): Promise<void>; view(): FakeElement }>(page, "({exitView,view})", { origin: ORIGIN, meta: "purser-cloud", stored: { "purser.cloud.language": lang, "purser.cloud.session": JSON.stringify({ token: "t", exp: Date.now() + 3_600_000, slug: "a" }) },
        answer: (_m, path) => (path.startsWith("/v1/pilot/program") ? { status: 200, json: given } : { status: 404, json: { error: "x" } }) });
      await x.exitView(); return x.view().textContent;
    };
    const assumed = { ...T.assumption, source: "assumption", label: "assumption, change it", what: "Minutes a person takes per invoice by hand: entry" }, none = { ...T.groups, yours: { ...T.groups.yours, minutes_saved: null } };
    expect(P.fraud.cases.length).toBeGreaterThan(0);
    for (const over of [{}, { groups: none }, { assumption: assumed, groups: none }]) {
      const nl = await draw("nl", over), a = over.assumption ?? T.assumption;
      expect(nl).toContain(EXIT_WORDS.nl.method_h);
      for (const s of [T.how, T.measured.how, a.what, a.label, "changed iban", ...P.fraud.cases.map((x) => x.words)]) expect(nl, s).not.toContain(s);
      expect(nl).not.toMatch(/\b(invoice|minutes|measured|checks|paid|nobody|because)\b/i);
      expect(nl.includes(EXIT_WORDS.nl.how_own0)).toBe(!!over.groups);
      expect(await draw("en", over)).toMatch(over.assumption ? /assumption, change it/ : /You told us|you told us/);
    }
    expect(await draw("nl", {}, { copies_paid: 1 })).toContain(EXIT_WORDS.nl.how_copy);
  });
  it("the page has words for each, in both languages, and draws every case it was sent", () => {
    const keys = Object.keys(FRAUD_WORDS);
    for (const k of keys) for (const w of [EXIT_WORDS.en, EXIT_WORDS.nl]) for (const one of ["", "_1"]) expect((w as Record<string, string>)[`o_${k}${one}`], k).toBeTruthy();
    const listed = /const XR_OUTCOMES=(\[[^\]]*\])/.exec(EXIT_JS)![1]!.replace(/'/g, '"'), bar = /vxBar\(\[\[F\.outcomes\.stopped,'ok'\],\[([^\]]*),'quiet'\],\[F\.missed,'warn'\]\]/.exec(EXIT_JS)![1]!;
    expect((JSON.parse(listed) as string[]).sort()).toEqual([...keys].sort());
    // What is not stopped and not missed is the quiet part: together, all that was sent.
    expect(bar.split("+").map((x) => x.replace("F.outcomes.", "")).sort()).toEqual(["held_other", "no_original", "not_in_records", "refused", "released", "same_document"]);
    expect(EXIT_JS).toContain("mrow(xrw('m_failed'),'failed')"); expect(EXIT_JS).toContain("xrw('m_credits'");
  });
});
