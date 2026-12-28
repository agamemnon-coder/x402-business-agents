// The pilot sandbox's invoice generator (10 Dec 2026; src/sandbox/generator.ts, src/engine/sandboxDocs.ts,
// cloud/src/sandboxRoutes.ts): deterministic from a seed, every scenario, kind, language and VAT case covered, only
// fictitious suppliers and test IBANs, read back by Purser's own reader, watermarked, and a generated fraud held by the
// existing checks when it comes through the inbox. Then the route that files a pack and the reset.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseApFallback } from "../src/ap/reading.js";
import { pdfText } from "../src/ap/pdfText.js";
import { parseEml } from "../src/lib/eml.js";
import { isTestIban } from "../src/config/testIbans.js";
import { FRAUD_SCENARIOS, generateBatch, invoiceText, KINDS, PACKS, SCENARIOS, SUPPLIERS, totalOf, VAT_CASES, type SandboxInvoice } from "../src/sandbox/generator.js";
import { SANDBOX_MARK, sandboxEml, sandboxPdf } from "../src/engine/sandboxDocs.js";
import { intakeUsage } from "../cloud/src/pilot.js";
import { stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const TODAY = "2026-12-10";
const all = (seed: string): SandboxInvoice[] => PACKS.flatMap((pack) => generateBatch({ seed, pack, n: 50, today: TODAY }));

describe("the generator", () => {
  it("is deterministic: the same seed, pack, size and day give the same invoices; another seed others", () => {
    for (const pack of PACKS) {
      expect(generateBatch({ seed: "pilot-1", pack, n: 20, today: TODAY })).toEqual(generateBatch({ seed: "pilot-1", pack, n: 20, today: TODAY }));
      expect(generateBatch({ seed: "pilot-1", pack, n: 20, today: TODAY })).not.toEqual(generateBatch({ seed: "pilot-2", pack, n: 20, today: TODAY }));
    }
    expect(() => generateBatch({ seed: "x", pack: "mixed", n: 51, today: TODAY })).toThrow(/n is 1 to 50/);
  });

  it("covers every scenario, kind, language and VAT case, credit notes, several lines, GBP and USD; every fraud scenario in a fraud week of five", () => {
    // Over three seeds since 16 Dec 2026: a mixed week now takes most invoices from the suppliers on file, so one
    // seed's 150 invoices can miss a new supplier's language by chance; the generator still reaches each of them.
    const xs = [...all("coverage"), ...all("coverage-2"), ...all("coverage-3")];
    const has = <T>(f: (i: SandboxInvoice) => T) => new Set(xs.map(f));
    for (const s of SCENARIOS) expect(has((i) => i.scenario).has(s), s).toBe(true);
    for (const k of KINDS) expect(SUPPLIERS.some((s) => s.kind === k), k).toBe(true);
    for (const k of KINDS) expect(has((i) => i.supplier.kind).has(k), k).toBe(true);
    for (const l of ["nl", "de", "fr", "en"]) expect(has((i) => i.supplier.lang).has(l as never), l).toBe(true);
    for (const v of VAT_CASES) expect(has((i) => i.vat.case).has(v), v).toBe(true);
    for (const p of [21, 9, 0]) expect(has((i) => i.vat.pct).has(p), String(p)).toBe(true);
    for (const c of ["EUR", "GBP", "USD"]) expect(has((i) => i.currency).has(c as never), c).toBe(true);
    expect(xs.some((i) => i.doc === "credit_note" && totalOf(i) < 0)).toBe(true);
    expect(xs.some((i) => i.lines.length >= 3)).toBe(true);
    expect(xs.every((i) => i.email !== null)).toBe(true);
    const week = generateBatch({ seed: "w", pack: "fraud_week", n: 5, today: TODAY });
    expect(week.map((i) => i.scenario).sort()).toEqual([...FRAUD_SCENARIOS].sort());
    expect(week.every((i) => i.fraud && i.expect.held)).toBe(true);
  });

  it("names only fictitious suppliers at .example addresses, pays only test IBANs, and Purser's reader reads each one back", () => {
    for (const i of all("read-back")) {
      expect(isTestIban(i.supplier.iban), `${i.key} ${i.supplier.iban}`).toBe(true);
      expect(i.email!.from, i.key).toMatch(/@[a-z-]+\.example$/);
      const r = parseApFallback(invoiceText(i, "Pilot Co B.V."));
      expect({ no: r.invoice_no, iban: r.iban, issue: r.issue_date, due: r.due_date, total: r.total }, i.key)
        .toEqual({ no: i.invoiceNo, iban: i.supplier.iban, issue: i.issueDate, due: i.dueDate, total: (Math.abs(totalOf(i)) / 100).toFixed(2) });
    }
  });

  it("renders a PDF watermarked SANDBOX · TEST MONEY, the same bytes each time, carried by its e-mail", async () => {
    const [inv] = generateBatch({ seed: "pdf", pack: "mixed", n: 1, today: TODAY });
    const pdf = await sandboxPdf(inv!, "Pilot Co B.V.");
    expect(Buffer.compare(pdf, await sandboxPdf(inv!, "Pilot Co B.V."))).toBe(0);
    const { text } = await pdfText(pdf);
    expect(text).toContain("SANDBOX");
    expect(text).toContain(inv!.invoiceNo);
    expect(parseApFallback(text).invoice_no).toBe(inv!.invoiceNo);
    const mail = parseEml(sandboxEml(inv!, pdf, "ap@pilot.example", "x.pdf"));
    expect(mail.attachments).toHaveLength(1);
    expect(Buffer.compare(mail.attachments[0]!.bytes, pdf)).toBe(0);
    expect(mail.from).toContain(".example>");
    expect(SANDBOX_MARK).toBe("SANDBOX · TEST MONEY");
  }, 30_000);
});

describe("generated invoices through a pilot company's inbox", () => {
  let c: TestCloud;
  let P: TestTenant;
  let O: TestTenant;
  beforeAll(async () => {
    c = testCloud({ engine: true });
    P = await c.tenant("gen-pilot", { pilot: true });
    O = await c.tenant("gen-ordinary");
  }, 60_000);
  afterAll(() => c.close());

  it("a fraud week: every generated fraud is held by the existing checks, nothing of it payable, each counted against the quota", async () => {
    const r = await c.req("POST", "/v1/sandbox/generate", { key: P.session, body: { pack: "fraud_week", n: 5, seed: "fraud-1" } });
    expect(r.status).toBe(201);
    const filed = r.json.filed as { scenario: string; fraud: boolean; filed: string; invoice: { id: string; status: string; payable: boolean; findings: string[] } | null }[];
    expect(filed.map((f) => f.scenario).sort()).toEqual([...FRAUD_SCENARIOS].sort());
    for (const f of filed) {
      // The duplicate of an invoice that is not in this company yet has nothing to be a copy of: it is the fresh pair's copy.
      if (f.scenario === "duplicate" && f.invoice?.status === "ready") continue;
      expect(f.invoice, f.scenario).not.toBeNull();
      expect(f.invoice!.payable, `${f.scenario}: ${JSON.stringify(f.invoice)}`).toBe(false);
      expect(["blocked", "needs_review"], `${f.scenario}: ${JSON.stringify(f.invoice)}`).toContain(f.invoice!.status);
    }
    const by = Object.fromEntries(filed.map((f) => [f.scenario, f.invoice!]));
    expect(by.changed_iban!.findings).toContain("possible_fraud");
    expect(by.lookalike!.findings).toContain("possible_fraud");
    expect(by.inflated!.findings.join(" ")).toMatch(/sum_mismatch|totals_mismatch/);
    expect(by.urgent_email!.findings).toContain("sender_unverified");
    expect((await intakeUsage(c.env.sql, P.id, c.clock.now)).by_channel.generated).toBe(5);
    // Pay on a held one is refused by the engine, as for any held invoice.
    expect((await c.req("POST", `/v1/engine/invoices/${by.changed_iban!.id}/pay`, { key: P.session, body: {} })).status).toBe(409);
  }, 120_000);

  it("the same seed again: the same invoices, so the same files are not filed twice and their count is given back", async () => {
    const used = (await intakeUsage(c.env.sql, P.id, c.clock.now)).used;
    const again = await c.req("POST", "/v1/sandbox/generate", { key: P.session, body: { pack: "fraud_week", n: 5, seed: "fraud-1" } });
    expect((again.json.filed as { filed: string; invoice: unknown }[]).every((f) => f.filed === "duplicate_document" || f.invoice === null)).toBe(true);
    expect((await intakeUsage(c.env.sql, P.id, c.clock.now)).used).toBe(used);
  }, 120_000);

  it("a duplicate of an invoice already filed is held as a possible duplicate", async () => {
    const r = await c.req("POST", "/v1/sandbox/generate", { key: P.session, body: { pack: "mixed", n: 9, seed: "mixed-dup" } });
    const f = (r.json.filed as { scenario: string; invoice: { status: string; findings: string[] } }[]).find((x) => x.scenario === "duplicate")!;
    expect(f.invoice.status).toBe("needs_review");
    expect(f.invoice.findings).toContain("possible_duplicate");
  }, 120_000);

  it("is a sandbox's only: an ordinary company is refused, and nothing is filed or counted", async () => {
    const r = await c.req("POST", "/v1/sandbox/generate", { key: O.session, body: { pack: "mixed", n: 1 } });
    expect(r.status).toBe(403);
    expect(r.json.code).toBe("not_sandbox");
    expect(await c.env.engine!(O.id).invoices()).toEqual([]);
  });

  it("reset: an owner with a fresh passkey only; the books start again, the quota's count and the people stay", async () => {
    // The practice invoices, counted apart from the company's own (21 Dec 2026).
    const before = (await intakeUsage(c.env.sql, P.id, c.clock.now)).by_channel.generated!;
    expect(before).toBeGreaterThan(0);
    // A key never resets; a session without a fresh passkey assertion is asked for one.
    expect((await c.req("POST", "/v1/sandbox/reset", { key: P.key, body: { confirm: "RESET" } })).status).toBe(403);
    const stale = await c.req("POST", "/v1/sandbox/reset", { key: P.session, body: { confirm: "RESET" } });
    expect(stale.status).toBe(403);
    expect(stale.json.code).toBe("step_up_required");
    const notConfirmed = await c.req("POST", "/v1/sandbox/reset", { key: P.session, headers: await stepUpHeaders(c, P.session, P.ownerPasskey), body: {} });
    expect(notConfirmed.status).toBe(400);
    expect((await c.env.engine!(P.id).invoices()).length).toBeGreaterThan(0);
    // Another pilot with a payment waiting for the CFO: its reset is refused (409), and nothing is archived.
    const Q = await c.tenant("gen-pilot-busy", { pilot: true });
    await c.req("POST", "/v1/sandbox/generate", { key: Q.session, body: { pack: "mixed", n: 1, seed: "busy" } });
    const ready = (await c.env.engine!(Q.id).invoices()).find((i) => i.status === "ready")!;
    expect((await c.req("POST", `/v1/engine/invoices/${ready.id}/pay`, { key: Q.session, body: {} })).status).toBe(200);
    const busy = await c.req("POST", "/v1/sandbox/reset", { key: Q.session, headers: await stepUpHeaders(c, Q.session, Q.ownerPasskey), body: { confirm: "RESET" } });
    expect(busy.status).toBe(409);
    expect(busy.json.code).toBe("sandbox_busy");
    expect((await c.env.engine!(Q.id).invoices()).some((i) => i.status === "rejected")).toBe(false);
    const auditRows = (await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM audit_rows WHERE tenant_id = ?", [P.id]))!.n;
    expect(auditRows).toBeGreaterThan(0);
    const ok = await c.req("POST", "/v1/sandbox/reset", { key: P.session, headers: await stepUpHeaders(c, P.session, P.ownerPasskey), body: { confirm: "RESET" } });
    expect(ok.status).toBe(200);
    expect(ok.json.reset).toBe(true);
    // Archived, not deleted: every invoice not paid is rejected, the audit rows are all still there.
    expect((await c.env.engine!(P.id).invoices()).every((i) => i.status === "rejected" || i.status === "paid")).toBe(true);
    expect((await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM audit_rows WHERE tenant_id = ?", [P.id]))!.n).toBeGreaterThanOrEqual(auditRows);
    expect((await intakeUsage(c.env.sql, P.id, c.clock.now)).by_channel.generated).toBe(before);
    // Still a pilot, its people still sign in, and the sandbox takes invoices again.
    expect((await c.req("GET", "/v1/sandbox", { key: P.key })).json.pilot).toBe(true);
    const next = await c.req("POST", "/v1/sandbox/generate", { key: P.session, body: { pack: "mixed", n: 1, seed: "after-reset" } });
    expect(next.status).toBe(201);
    const events = await c.req("GET", "/v1/security/events", { key: P.session });
    expect(JSON.stringify(events.json)).toContain("sandbox.reset");
  }, 60_000);
});
