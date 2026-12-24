// What a pilot leaves on the desk (cloud/src/keepsFacts.ts, keepsReport.ts, keepsAccountant.ts): every figure in the
// papers is counted again here, straight from the rows the engine's feed wrote, for a good month, for four invoices and
// for a month where Purser held too much. And what they must never do: name a saving, call the pilot's own rule fraud,
// count a practice copy twice, show another company's rows, or draw a seal for a payment nobody signed.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { accountantPage } from "../cloud/src/keepsAccountant.js";
import { bookedExample, HOWS, keepFacts, momentsOf, PAID, type KeepFacts } from "../cloud/src/keepsFacts.js";
import { sealRadius, sealRings, type Ring } from "../cloud/src/keepsPage.js";
import { pilotReport, reportHash } from "../cloud/src/keepsReport.js";
import { amountOf as printed, KEEP_WORDS } from "../cloud/src/keepsWords.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { pdfText } from "../src/ap/pdfText.js";
import { SEAL_RINGS_JS } from "../src/ui/seal.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { FIRMS, REPORT_AT, seedFirm, type Bill, type FirmId } from "./support/keepsFirms.js";

/** An amount as the page prints it; the text read back from a PDF has plain spaces. */
const amountOf: typeof printed = (...a) => printed(...a).replace(/\u00a0/g, " ");

const IDS = ["good", "small", "held"] as const, LANGS = ["en", "nl"] as const;
let c: TestCloud;
const of = {} as Record<FirmId, { t: TestTenant; db: TenantDb; f: KeepFacts }>;
const text: Record<string, string> = {}, files: Record<string, Buffer> = {};
const read = async (pdf: Buffer) => (await pdfText(new Uint8Array(pdf))).text.replace(/\s+/g, " ");
const facts = async (t: TestTenant, now = REPORT_AT) => keepFacts(new TenantDb(c.env.sql, t.id), c.env.sql, now);

beforeAll(async () => {
  c = testCloud({ secureDefaults: true });
  for (const id of IDS) {
    const t = await seedFirm(c, id), db = new TenantDb(c.env.sql, t.id), f = await keepFacts(db, c.env.sql, REPORT_AT), books = await bookedExample(db, f);
    of[id] = { t, db, f };
    for (const l of LANGS) {
      text[`${id}-${l}`] = await read(files[`${id}-${l}`] = await pilotReport(f, l));
      text[`a-${id}-${l}`] = await read(files[`a-${id}-${l}`] = await accountantPage(f, books, l));
    }
  }
}, 60_000);
afterAll(() => c.close());

/** Counted on its own, from the stored rows alone: nothing of keepsFacts.ts is used. */
async function counted(id: FirmId) {
  const T = of[id].t.id, { sql } = c.env;
  const inv = await sql.all<{ id: string; invoice_no: string; total: string; status: string; received_at: string; body_json: string }>("SELECT id, invoice_no, total, status, received_at, body_json FROM invoices WHERE tenant_id = ?", [T]);
  const made = new Set((await sql.all<{ invoice_id: string }>("SELECT invoice_id FROM sandbox_generated WHERE tenant_id = ? UNION SELECT invoice_id FROM pilot_releases WHERE tenant_id = ?", [T, T])).map((x) => x.invoice_id));
  const log = await sql.all<{ event: string; subject: string; payload_json: string }>("SELECT event, subject, payload_json FROM audit_rows WHERE tenant_id = ?", [T]);
  const has = (event: string, subject: string) => log.some((a) => a.event === event && a.subject === subject);
  const copy = new Map(log.filter((a) => a.event === "ap.practice_copy").map((a) => [(JSON.parse(a.payload_json) as { of: string }).of, a.subject]));
  const cents = (t: string) => Math.round(Number(t) * 100), tally: Record<string, { n: number; cents: number }> = {};
  for (const i of inv.filter((x) => !made.has(x.id))) {
    const paid = i.status === "paid" ? i : inv.find((x) => x.id === copy.get(i.id) && x.status === "paid"), codes = (JSON.parse(i.body_json) as { findings: { code: string }[] }).findings.map((x) => x.code);
    const prop = paid ? (JSON.parse(paid.body_json) as { proposal_id: string }).proposal_id : "";
    const how = paid ? (has("ap.hold_cleared", i.id) ? "cleared" : has("proposal.within_limit", prop) ? "alone" : "signed")
      : ["possible_fraud", "duplicate", "hidden_text"].some((x) => codes.includes(x)) ? "stopped" : i.status === "rejected" ? "refused" : codes.join() === "sandbox_real_iban" ? "checked" : "waiting";
    const k = tally[how] ??= { n: 0, cents: 0 }; k.n++; k.cents += cents(i.total);
    const all = tally.all ??= { n: 0, cents: 0 }; all.n++; all.cents += cents(i.total);
  }
  return tally;
}

describe("the figures", () => {
  it.each(IDS)("%s: each kind is what the rows say, the kinds add up to all, and the made-up month agrees", async (id) => {
    const { f } = of[id], mine = await counted(id);
    for (const h of HOWS) expect({ n: f.by[h].n, cents: f.by[h].cents.EUR ?? 0 }, h).toEqual(mine[h] ?? { n: 0, cents: 0 });
    expect({ n: f.all.n, cents: f.all.cents.EUR }).toEqual(mine.all);
    expect(HOWS.reduce((a, h) => a + f.by[h].n, 0)).toBe(f.all.n);
    expect(f.all.n).toBe(FIRMS[id].bills.length);
    expect(f.all.cents.EUR).toBe(FIRMS[id].bills.reduce((a, b) => a + b.cents, 0));
    expect(f.late).toBe(FIRMS[id].bills.filter((b) => b.late).length);
    expect(f.corrected).toBe(FIRMS[id].bills.filter((b) => b.corrected).length);
    expect(f.for_nothing.map((r) => r.id).sort()).toEqual(FIRMS[id].bills.filter((b) => b.outcome === "cleared").map((b) => b.id).sort());
    const planted = FIRMS[id].planted;
    expect(f.planted).toEqual(planted ? { sent: planted.sent, missed: Array.from({ length: planted.missed }, () => "changed_iban"), paid: 0, person: 0, released: 0, unknown: 0, idle: 0 } : null);
  });

  it.each(IDS.flatMap((id) => LANGS.map((l) => [id, l] as const)))("%s, %s: the page prints each kind's count and sum, and every invoice with its amount", (id, l) => {
    const { f } = of[id], t = text[`${id}-${l}`]!;
    for (const h of HOWS) if (f.by[h].n) expect(t, h).toContain(`${f.by[h].n} ${amountOf(f.by[h].cents.EUR!, "EUR", l)}`);
    expect(t).toContain(`${f.all.n} ${amountOf(f.all.cents.EUR!, "EUR", l)}`);
    for (const r of f.rows) { expect(t).toContain(r.invoice_no); expect(t).toContain(amountOf(r.cents!, "EUR", l)); }
    // Every payment's fingerprint, whole: never cut to fit.
    for (const r of f.rows.filter((x) => PAID.has(x.how))) expect(t).toContain(r.terms_sha256!);
    expect(t).toContain(reportHash(f)); expect(t).not.toContain("undefined"); expect(t).not.toContain("NaN");
  });

  it.each(IDS.flatMap((id) => LANGS.map((l) => [id, l] as const)))("%s, %s: every amount on the paper is one invoice's, one sum's or a limit on record", (id, l) => {
    const { f } = of[id], allowed = new Set<string>();
    const add = (n: number) => allowed.add(amountOf(n, "EUR", l).replace(/[^\d.,]/g, ""));
    for (const r of f.rows) if (r.cents !== null) add(r.cents);
    for (const h of HOWS) if (f.by[h].cents.EUR !== undefined) add(f.by[h].cents.EUR!);
    add(f.all.cents.EUR!); add(Math.round(Number(FIRMS[id].limit.slice(4)) * 100));
    const said = [...text[`${id}-${l}`]!.matchAll(/€ ?(\d[\d.,]*\d)/g)].map((m) => m[1]!);
    expect(said.length).toBeGreaterThan(f.rows.length);
    expect([...new Set(said)].filter((x) => !allowed.has(x))).toEqual([]);
  });

  it("the time is what they said, with no saving in it; not said, it is not there", () => {
    expect(text["good-en"]).toContain("You told us that 50 invoices a month take you 6 hours a month.");
    expect(text["good-en"]).toContain(`${of.good.f.by.alone.n} of these ${of.good.f.all.n}`);
    for (const l of LANGS) expect(text[`small-${l}`]).not.toMatch(/You told us|Je vertelde ons/);
    for (const id of IDS) for (const l of LANGS) expect(text[`${id}-${l}`], id).not.toMatch(/\bsav(ed|es|ing)|bespaar|besparing|per ?cent|%|guarantee|garantie|partner|revolution/i);
  });

  it("the third firm's paper says first what went wrong, and leaves none of it out", () => {
    const t = text["held-en"]!, n = of.held.f.for_nothing.length;
    expect(t.split("Purser missed 1 of 6 planted frauds.")).toHaveLength(3); // on page 1, and first of what went wrong
    expect(t).toMatch(new RegExp(`Purser held \\d+, and ${n} were fine`));
    expect(t).toContain(`Purser held ${n} invoices that turned out to be fine.`);
    for (const x of ["put them right", "after the due date, all after Purser had held them", "Purser missed 1 of 6 planted frauds.", "What got past: a changed bank account.", `All ${n} that were held but fine were signed`]) expect(t).toContain(x);
    // Not tested is said too: no fraud planted is no proof of anything.
    expect(text["good-en"]).toContain("cannot say what it would have missed");
  });
});

describe("what the papers never do", () => {
  it("the pilot's own rule about real accounts is never called fraud, and is not a hold", () => {
    const r = of.small.f.rows.find((x) => x.id === "AP-SMALL-4")!;
    expect(r).toMatchObject({ how: "checked", code: null });
    expect(of.small.f.by.stopped.n).toBe(0);
    expect(text["small-en"]).toContain("names a real bank account");
  });
  it("an invoice paid by its practice copy is one invoice, paid once, under its own amount", () => {
    const r = of.good.f.rows.filter((x) => x.id.startsWith("AP-GOOD-S5"));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ how: "signed", cents: 171_233, copy: { id: "AP-GOOD-S5-COPY" } });
  });
  it("a payment with no decision on record says so: not 'alone', no name, no fingerprint", async () => {
    const t = await seedFirm(c, "small", { slug: "keeps-unsaid" });
    await c.env.sql.run("DELETE FROM audit_rows WHERE tenant_id = ? AND event IN ('proposal.within_limit', 'proposal.approved', 'payment.rationale')", [t.id]);
    const f = await facts(t);
    expect(f.by.unsaid.n).toBe(3); expect(f.by.alone.n).toBe(0); expect(f.by.signed.n).toBe(0);
    for (const r of f.rows.filter((x) => x.how === "unsaid")) expect(r).toMatchObject({ decided: null, terms_sha256: null });
    expect(momentsOf(f).some((m) => m.kind === "signed")).toBe(false);
    expect(await read(await pilotReport(f, "en"))).not.toContain(KEEP_WORDS.en.seal);
  });
  it("reads the log to its end: more than one read's rows before the first decision change nothing", async () => {
    const t = await seedFirm(c, "small", { slug: "keeps-long" }), before = await facts(t);
    await c.env.sql.batch(Array.from({ length: 1200 }, (_, i) => ({ sql: "INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, '2026-11-02T00:00:00.000Z', 'x', 'proposal.created', ?, '{}', ?, ?)", params: [t.id, -1300 + i, `P-X${i}`, "0".repeat(64), "0".repeat(64)] })));
    const after = await facts(t);
    expect(after.by).toEqual(before.by); expect(after.rows).toEqual(before.rows);
  });
  it("the worst month still fits: page 2 stays one page, and every reason for a hold is counted in it", async () => {
    const codes = ["possible_duplicate", "read_from_scan", "totals_mismatch", "new_supplier", "missing_fields", "iban_invalid", "no_text", "sender_unverified"], base = FIRMS.held.bills.filter((b) => b.outcome !== "cleared");
    const bills: Bill[] = [...base, ...codes.flatMap((code, i) => Array.from({ length: 2 }, (_, k): Bill => ({ id: `AP-W-${i}${k}`, supplier: `Handelsonderneming Langenaam ${i} B.V.`, no: `W-${i}${k}-2026-LANG`, cents: 90_000 + i, day: 3 + i, outcome: "cleared", code, after: 200, late: 2, corrected: true })))];
    const t = await seedFirm(c, "held", { slug: "keeps-worst", bills, planted: { sent: 6, missed: 6 } }), f = await facts(t);
    for (const l of LANGS) {
      const pages = (await pdfText(new Uint8Array(await pilotReport(f, l)))), w = KEEP_WORDS[l], s = pages.text.replace(/\s+/g, " "), part = s.slice(s.indexOf(w.wrong_why), s.indexOf(`${w.on} `, s.indexOf(w.wrong_why)));
      const counts = [...part.matchAll(/ (\d+) \d+ (?:days|dagen|hours|uur)/g)].map((m) => Number(m[1]));
      expect(counts.reduce((a, n) => a + n, 0), l).toBe(16);
      expect(part).toContain(w.other_reasons);
    }
  });
  it("another company's rows are in neither the figures nor the words", () => {
    for (const r of of.held.f.rows) expect(text["good-en"]).not.toContain(r.terms_sha256 ?? "AP-HELD");
    expect(text["good-en"]).not.toContain(FIRMS.held.name); expect(text["a-good-en"]).not.toContain(FIRMS.held.name);
  });
  it("a supplier's words stay words, and any name, amount or empty month still gives a paper", async () => {
    const odd: Bill[] = [{ id: "AP-ODD-1", supplier: "\u202EEvil\u0000 <b>pay now</b> 漢字 ".repeat(12), no: "=HYPERLINK(1)\n".repeat(6), cents: 999_999_999_99, day: 3, outcome: "signed", after: 700 }, { id: "AP-ODD-2", supplier: "", no: "", cents: 0, day: 3, outcome: "alone" }];
    const t = await seedFirm(c, "small", { slug: "keeps-odd", name: "\u202E", bills: odd }), e = await seedFirm(c, "small", { slug: "keeps-empty", bills: [] });
    for (const x of [t, e]) for (const l of LANGS) {
      const f = await facts(x), db = new TenantDb(c.env.sql, x.id);
      expect(await read(await pilotReport(f, l))).not.toMatch(/[\u202A-\u202E]|undefined|NaN|Infinity/);
      expect(await read(await accountantPage(f, await bookedExample(db, f), l))).not.toMatch(/[\u202A-\u202E]|undefined|NaN/);
    }
  });
});

describe("page 1 is short", () => {
  it.each(LANGS)("(%s) the held ones of the headline add up, and every stopped invoice is named on page 2", (l) => {
    const w = KEEP_WORDS[l], { f } = of.held, waits = f.rows.filter((r) => r.how === "waiting" && r.code).length;
    expect(text[`held-${l}`]).toContain(w.held_of(f.for_nothing.length + f.by.stopped.n + waits, f.for_nothing.length, f.by.stopped.n, waits));
    expect(text[`good-${l}`]).not.toContain(l === "en" ? "Of the" : "Van die");
    const page2 = text[`good-${l}`]!.slice(text[`good-${l}`]!.indexOf(w.moments[3]!), text[`good-${l}`]!.indexOf(w.wrong));
    for (const r of of.good.f.rows.filter((x) => x.how === "stopped")) expect(page2).toContain(r.invoice_no);
  });
  it.each(LANGS)("(%s) says one line about the accounts; what is behind it stands in the annex, and no hold was \"for nothing\"", async (l) => {
    const w = KEEP_WORDS[l], t = text[`good-${l}`]!;
    expect(t).toContain(`${w.to_test} ${w.pay_real}`); expect(t.indexOf(w.to_test)).toBeLessThan(t.indexOf(w.c_who));
    expect(t.indexOf(w.copied(1, 43).slice(0, 40))).toBeGreaterThan(t.indexOf(w.c_who));
    for (const id of IDS) for (const p of [text[`${id}-${l}`]!, text[`a-${id}-${l}`]!]) expect(p).not.toMatch(/for nothing|voor niets/i);
  });
});

describe("the accountant's page", () => {
  it("says what is not in the books: every open invoice without an entry, counted again from the rows", async () => {
    for (const id of IDS) {
      const { db, f, t } = of[id], keys = (await c.env.sql.all<{ entry_json: string }>("SELECT entry_json FROM ledger_entries WHERE tenant_id = ?", [t.id])).map((e) => (JSON.parse(e.entry_json) as { source_key: string }).source_key);
      const out = f.rows.filter((r) => !PAID.has(r.how) && !keys.includes(`ap-accrual|${r.id}`)), unbooked = (await bookedExample(db, f)).shelf!.unbooked;
      expect(unbooked!.n).toBe(out.length); expect(unbooked!.down).toBe(out.filter((r) => r.turned_down).length); expect(unbooked!.cents.EUR ?? 0).toBe(out.reduce((a, r) => a + r.cents!, 0));
      if (out.length) expect(text[`a-${id}-en`]).toContain(amountOf(unbooked!.cents.EUR!, "EUR", "en"));
    }
  });
  it.each(LANGS)("(%s) gives the example its own date and VAT code, and the box of the return for a reverse charge", async (l) => {
    const { db, f } = of.good, { example } = await bookedExample(db, f), page = text[`a-good-${l}`]!;
    const row = (await c.env.sql.first<{ body_json: string }>("SELECT body_json FROM invoices WHERE tenant_id = ? AND id = ?", [of.good.t.id, example!.row.id]))!;
    expect(example!.row.issue_date).toBe((JSON.parse(row.body_json) as { issue_date: string }).issue_date);
    expect(page).toContain(l === "en" ? "7 November 2026" : "7 november 2026");
    expect(example!.entries[0]!.lines.map((x) => x.vat_code).filter(Boolean)).toEqual(["PRC_EU"]);
    expect(page).toMatch(/PRC_EU: .*4b.*5b/);
    expect(example!.entries[0]!.date).toBe(example!.row.issue_date);
    // What is booked and still owed, counted again from the rows.
    const { unpaid } = (await bookedExample(db, f)).shelf!, waits = f.rows.filter((r) => r.how === "waiting");
    expect(unpaid).toEqual({ n: waits.length, cents: { EUR: waits.reduce((a, r) => a + r.cents!, 0) }, unread: 0 });
    expect(page).toContain(amountOf(unpaid!.cents.EUR!, "EUR", l));
    const { settled } = (await bookedExample(db, f)).shelf!, paid = f.rows.filter((r) => PAID.has(r.how)), bank = (await c.env.sql.first<{ s: number }>("SELECT SUM(credit_cents) AS s FROM ledger_lines WHERE tenant_id = ? AND account = '1200'", [of.good.t.id]))!.s;
    expect(settled).toEqual({ n: paid.length, cents: { EUR: bank }, unread: 0 }); expect(page).toContain(amountOf(bank, "EUR", l));
    // A Dutch bill has no reverse charge, so none is told.
    expect(text[`a-small-${l}`]).toContain("P21"); expect(text[`a-small-${l}`]).not.toMatch(/(box|rubriek) 4b/);
  });
  it.each(LANGS)("(%s) shows one invoice as this company's ledger has it: the entries' own numbers, both sides equal", async (l) => {
    const { db, f, t } = of.good, { entries, example } = await bookedExample(db, f), page = text[`a-good-${l}`]!;
    expect(entries).toBe((await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM ledger_entries WHERE tenant_id = ?", [t.id]))!.n);
    for (const e of example!.entries) {
      const row = await c.env.sql.first<{ entry_hash: string }>("SELECT entry_hash FROM ledger_entries WHERE tenant_id = ? AND entry_id = ?", [t.id, e.id]);
      expect(e.hash).toBe(row!.entry_hash);
      const lines = await c.env.sql.all<{ account: string; debit_cents: number; credit_cents: number }>("SELECT account, debit_cents, credit_cents FROM ledger_lines WHERE tenant_id = ? AND entry_id = ? ORDER BY line_no", [t.id, e.id]);
      expect(e.lines.map((x) => [x.account, x.debit, x.credit])).toEqual(lines.map((x) => [x.account, x.debit_cents, x.credit_cents]));
      expect(e.lines.reduce((a, x) => a + x.debit - x.credit, 0)).toBe(0);
      for (const x of e.lines) { expect(page).toContain(x.account); expect(page).toContain(amountOf(x.debit || x.credit, "EUR", l).replace(/[^\d.,]/g, "")); }
    }
  });
});

describe("the file", () => {
  it("is tagged, in its own letters, has a language and a title, is small, and is the same bytes for the same figures", async () => {
    for (const [k, pdf] of Object.entries(files)) {
      const raw = pdf.toString("latin1");
      for (const x of ["/StructTreeRoot", "/Marked true", "/Lang", "/DisplayDocTitle true", "+PurserText", "+PurserStrong"]) expect(raw, `${k} ${x}`).toContain(x);
      expect(raw, k).not.toMatch(/\/JavaScript|\/URI|\/Launch|\/Helvetica/);
      expect(pdf.length, k).toBeLessThan(k.startsWith("a-") ? 60_000 : 400_000);
    }
    expect((await pilotReport(of.held.f, "nl")).equals(files["held-nl"]!)).toBe(true);
    expect((await pdfText(new Uint8Array(files["a-good-en"]!))).pages).toBe(1);
  });
  it("the report's own fingerprint changes with any figure in it", () => {
    const { f } = of.small, one = { ...f, rows: f.rows.map((r, i) => (i ? r : { ...r, cents: r.cents! + 1 })) };
    expect(reportHash(one)).not.toBe(reportHash(f)); expect(reportHash({ ...f })).toBe(reportHash(f));
  });
  it("its seal is the one the portal draws from the same hash", () => {
    const portal = new Function(`const TAU = Math.PI * 2;\n${SEAL_RINGS_JS}\nreturn { bytes, rings, radius };`)() as { bytes: (h: string) => number[]; rings: (h: number[], which: string) => (Ring & { ink: string })[]; radius: (g: Ring, i: number, t: number) => number }, sha = of.good.f.rows.find((r) => r.id === "AP-GOOD-S1")!.terms_sha256!;
    const mine = sealRings(sha), theirs = portal.rings(portal.bytes(sha), "a");
    expect(mine).toEqual(theirs.map(({ ink: _, ...g }) => g));
    mine.forEach((g, k) => { for (const t of [0, 1.1, 4.7]) for (const i of [0, 7, 21]) expect(sealRadius(g, i, t)).toBeCloseTo(portal.radius(theirs[k]!, i, t), 12); });
  });
  it("a company downloads its own two papers, in its language, and a live company or a stranger none", async () => {
    const live = await c.tenant("keeps-live"), { t } = of.small;
    for (const p of ["report", "accountant"] as const) {
      const r = await c.req("GET", `/v1/sandbox/${p}.pdf?lang=en`, { key: t.session });
      expect(r.status).toBe(200); expect(r.res.headers.get("content-type")).toBe("application/pdf"); expect(r.res.headers.get("cache-control")).toBe("no-store");
      expect((await c.req("GET", `/v1/sandbox/${p}.pdf`, { key: live.session })).status).toBe(403);
      expect((await c.req("GET", `/v1/sandbox/${p}.pdf`)).status).toBe(401);
    }
  });
});
