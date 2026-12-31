// The console's value pages and their reads (cloud/src/valueRoutes.ts; cloud/src/consoleShadow.ts, consoleExit.ts,
// consoleRegister.ts, consoleSuppliers.ts): Shadow mode (what Purser would have decided beside what the company did),
// the approvals register (who, when, the terms hash, the amount, the outcome) and the suppliers (counts, totals per
// currency in integer cents, last invoice, status). Each from the company's own rows only: another company's rows are
// never read, a caller without a sign-in is refused, and a supplier's text that is not data stays text.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { REGISTER_CSV_COLUMNS, REGISTER_JS } from "../cloud/src/consoleRegister.js";
import { EXIT_JS } from "../cloud/src/consoleExit.js";
import { aloneLimitOf, shadowOf, toCents, PRACTICE_LIMIT_OFF, PRACTICE_LIMIT_ON } from "../cloud/src/valueRoutes.js";
import { PRACTICE_LIMIT_OFF as ENGINE_OFF, PRACTICE_LIMIT_ON as ENGINE_ON } from "../src/policy/practiceAlone.js";
import { addPerson, ORIGIN, RP, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant, B: TestTenant;
const seq: Record<string, number> = {};
beforeEach(async () => { c = testCloud(); A = await c.tenant("alpha"); B = await c.tenant("bravo"); seq[A.id] = 0; seq[B.id] = 0; });
afterEach(() => { c.close(); });

const H = (ch: string) => ch.repeat(64);
async function invoice(t: TestTenant, id: string, o: { vendor: string; no: string; currency?: string; total: string; status: string; at: string; proposal?: string; findings?: { code: string; level: string }[] }): Promise<void> {
  const body = { id, vendor: o.vendor, invoice_no: o.no, currency: o.currency ?? "EUR", total: o.total, status: o.status, proposal_id: o.proposal ?? null, findings: o.findings ?? [], received_at: o.at };
  await c.env.sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, ?, '2026-12-31', ?, ?, ?, ?, ?, ?, 1, ?, 'x')",
    [t.id, id, o.vendor, o.no, o.currency ?? "EUR", o.total, o.status, H("d"), o.at, o.at, JSON.stringify(body)]);
}
async function audit(t: TestTenant, ts: string, actor: string, event: string, subject: string | null, payload: unknown): Promise<number> {
  const n = ++seq[t.id]!;
  await c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [t.id, n, ts, actor, event, subject, typeof payload === "string" ? payload : JSON.stringify(payload), `h${n - 1}`, `h${n}`]);
  return n;
}
async function vendor(t: TestTenant, id: string, name: string, status: string): Promise<void> {
  await c.env.sql.run("INSERT INTO vendors (tenant_id, id, name, status, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, ?, '2026-11-01T00:00:00Z', 1, ?, 'x')", [t.id, id, name, status, JSON.stringify({ name, status })]);
}
async function authorityMap(t: TestTenant, perPayment: string): Promise<void> {
  const body = { generated_at: "2026-11-01T00:00:00Z", policy_sha256: H("a"), agents: [{ agent: "treasury", name: "Treasury", status: "working", identity: { rails: [], currencies: [], payees: [], expires_at: null }, rows: [{ what: "Supplier invoices, alone", rail: "Airwallex payout", per_payment: perPayment, in_all: "-", from: "-", to: "-", when: "-", under: "ap.alone_eur", needs_cfo: "-" }] }] };
  await c.env.sql.run("INSERT INTO authority_maps (tenant_id, id, at, policy_sha256, body_json, body_sha256, received_at) VALUES (?, 'm1', '2026-11-01T00:00:00Z', ?, ?, 'x', '2026-11-01T00:00:00Z')", [t.id, H("a"), JSON.stringify(body)]);
}

/** Company A's month: a payment within the limit, one the CFO signed, one rejected, a fraud case held and one paid anyway, one open. */
async function seedA(): Promise<void> {
  await authorityMap(A, "EUR 250.00 (signed by the CFO)");
  await vendor(A, "ben_1", "Bergtex GmbH", "APPROVED");
  await invoice(A, "AP-0001", { vendor: "Bergtex GmbH", no: "BT-1", total: "120.00", status: "paid", at: "2026-11-02T09:00:00Z", proposal: "P-0001" });
  await invoice(A, "AP-0002", { vendor: "Bergtex GmbH", no: "BT-2", total: "1309.50", status: "paid", at: "2026-11-03T09:00:00Z", proposal: "P-0002" });
  await invoice(A, "AP-0003", { vendor: "Nordlicht AB", no: "NL-7", currency: "SEK", total: "5000.00", status: "rejected", at: "2026-11-04T09:00:00Z", proposal: "P-0003" });
  await invoice(A, "AP-0004", { vendor: "=HYPERLINK(\"http://evil.example\")", no: "X-1", total: "999.00", status: "blocked", at: "2026-11-05T09:00:00Z", findings: [{ code: "NOT A CODE <b>", level: "block" }, { code: "possible_fraud", level: "block" }] });
  await invoice(A, "AP-0005", { vendor: "Nordlicht AB", no: "NL-8", currency: "SEK", total: "75.25", status: "paid", at: "2026-11-06T09:00:00Z", proposal: "P-0005", findings: [{ code: "possible_duplicate", level: "review" }] });
  await invoice(A, "AP-0006", { vendor: "<img src=x onerror=alert(1)>", no: "Z-9", total: "not a number", status: "ready", at: "2026-11-07T09:00:00Z" });
  await audit(A, "2026-11-02T10:00:00Z", "system", "proposal.created", "P-0001", { kind: "invoice_payment", terms_sha256: H("1") });
  await audit(A, "2026-11-02T10:01:00Z", "system", "proposal.within_limit", "P-0001", { terms_sha256: H("1"), approver: "Purser's code", method: "policy", amount: "120.00", currency: "EUR", policy_version: 3 });
  await audit(A, "2026-11-03T10:00:00Z", "human", "proposal.approved", "P-0002", { terms_sha256: H("2"), approver: "Max (CFO)", method: "passkey", policy_version: 3 });
  await audit(A, "2026-11-04T10:00:00Z", "human", "proposal.rejected", "P-0003", { terms_sha256: H("3"), approver: "Max (CFO)", method: "passkey", note: "not ours" });
  await audit(A, "2026-11-06T10:00:00Z", "human", "proposal.approved", "P-0005", { terms_sha256: "not-a-hash", approver: "@SUM(1+1)", method: "passkey" });
  await audit(A, "2026-11-06T11:00:00Z", "system", "ap.status", "AP-0005", { from: "needs_review", to: "ready" });
}

describe("Shadow mode: GET /v1/shadow/decisions", () => {
  it("puts Purser's decision beside the company's, from A's records only", async () => {
    await seedA();
    await invoice(B, "AP-B1", { vendor: "Bravo only", no: "B-1", total: "10.00", status: "paid", at: "2026-11-02T09:00:00Z" });
    const r = await c.req("GET", "/v1/shadow/decisions", { key: A.session });
    expect(r.status).toBe(200);
    const d = r.json as unknown as { items: { invoice_id: string; would: string; did: string; match: string; why: string; vendor: string; total_cents: number | null }[]; summary: Record<string, unknown>; limit: { currency: string; amount: string } | null };
    const by = Object.fromEntries(d.items.map((i) => [i.invoice_id, i]));
    expect(Object.keys(by).sort()).toEqual(["AP-0001", "AP-0002", "AP-0003", "AP-0004", "AP-0005", "AP-0006"]);
    expect(d.limit).toMatchObject({ currency: "EUR", amount: "250.00" });
    // Paid by Purser's code within the CFO's limit: no person decided, so it is no agreement (12 Dec, the pilot's logic).
    expect(by["AP-0001"]).toMatchObject({ would: "payable", did: "paid_alone", match: "pending", total_cents: 12000 });
    expect(by["AP-0002"]).toMatchObject({ would: "needs_cfo", did: "paid_signed", match: "agree", total_cents: 130950 });
    expect(by["AP-0003"]).toMatchObject({ would: "needs_cfo", did: "rejected", match: "agree" });
    // Held by Purser's checks and nobody decided yet: Purser's own hold is not the company agreeing with Purser.
    expect(by["AP-0004"]).toMatchObject({ would: "held", did: "held", match: "pending" });
    expect(by["AP-0004"]!.why).toContain("possible_fraud");
    // Held by Purser's checks, paid after a person cleared it: the company did otherwise.
    expect(by["AP-0005"]).toMatchObject({ would: "held", did: "paid_signed", match: "differs" });
    // Not a plain amount: no cents guessed; not decided yet.
    expect(by["AP-0006"]).toMatchObject({ did: "open", match: "pending", total_cents: null, vendor: "<img src=x onerror=alert(1)>" });
    expect(d.summary).toMatchObject({ invoices: 6, agree: 2, differs: 1, pending: 3, would: { payable: 1, held: 2, needs_cfo: 3 } });
    // B sees its own invoice only.
    const b = (await c.req("GET", "/v1/shadow/decisions", { key: B.key })).json as unknown as { items: { invoice_id: string }[] };
    expect(b.items.map((i) => i.invoice_id)).toEqual(["AP-B1"]);
  });

  it("the practice limit, once it is on, covers a small practice invoice that no check notes anything about, and no other", async () => {
    expect([PRACTICE_LIMIT_ON, PRACTICE_LIMIT_OFF]).toEqual([ENGINE_ON, ENGINE_OFF]);
    const add = async (id: string, total: string, practice: boolean, findings: { code: string; level: string }[] = []) => {
      await invoice(B, id, { vendor: "Bergtex GmbH", no: id, total, status: "ready", at: "2026-11-02T09:00:00Z", findings });
      if (practice) await c.env.sql.run("INSERT INTO sandbox_generated (tenant_id, invoice_id, scenario, fraud, at) VALUES (?, ?, 'clean', 0, '2026-11-01T00:00:00Z')", [B.id, id]);
    };
    await add("AP-B2", "499.00", true); await add("AP-B3", "501.00", true); await add("AP-B4", "10.00", false); await add("AP-B5", "10.00", true, [{ code: "possible_split", level: "warn" }]);
    const would = async () => Object.fromEntries(((await c.req("GET", "/v1/shadow/decisions", { key: B.key })).json as unknown as { items: { invoice_id: string; would: string }[] }).items.map((i) => [i.invoice_id, i.would]));
    expect(new Set(Object.values(await would()))).toEqual(new Set(["needs_cfo"]));
    await audit(B, "2026-11-03T10:00:00Z", "human", PRACTICE_LIMIT_ON, "practice", { by: "x" });
    expect(await would()).toMatchObject({ "AP-B2": "payable", "AP-B3": "needs_cfo", "AP-B4": "needs_cfo", "AP-B5": "needs_cfo" });
    await audit(B, "2026-11-03T11:00:00Z", "human", PRACTICE_LIMIT_OFF, "practice", { by: "x" });
    expect((await would())["AP-B2"]).toBe("needs_cfo");
  });

  it("refuses a caller without a sign-in, and a key of another company reads none of A's", async () => {
    await seedA();
    expect((await c.req("GET", "/v1/shadow/decisions")).status).toBe(401);
    expect((await c.req("GET", "/v1/shadow/decisions", { key: "pck_kAAAAAAAAAAAA_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" })).status).toBe(401);
    const b = await c.req("GET", "/v1/shadow/decisions", { key: B.session });
    expect(b.status).toBe(200);
    expect(b.json).toMatchObject({ items: [], summary: { invoices: 0 }, limit: null });
  });

  it("decides from the findings and the recorded decisions, and states no limit it has not got", () => {
    const none = new Set<string>();
    expect(shadowOf({ status: "ready", currency: "EUR", total: "10.00", unsure: false }, null, none, null)).toMatchObject({ would: "needs_cfo", did: "open", match: "pending" });
    expect(shadowOf({ status: "ready", currency: "EUR", total: "10.00", unsure: false }, null, none, null).why).toMatch(/no limit/);
    expect(shadowOf({ status: "ready", currency: "USD", total: "10.00", unsure: false }, null, none, { currency: "EUR", cents: 25000 })).toMatchObject({ would: "needs_cfo" });
    expect(shadowOf({ status: "needs_vendor", currency: "EUR", total: "10.00", unsure: false }, null, none, { currency: "EUR", cents: 25000 })).toMatchObject({ would: "held", did: "held", match: "pending" });
    // Payable within the limit, but held by a person: the company did otherwise.
    expect(shadowOf({ status: "needs_review", currency: "EUR", total: "10.00", unsure: false }, { findings: [{ code: "x", level: "warn" }] }, new Set(["proposal.within_limit"]), null)).toMatchObject({ would: "held" });
    // A malformed finding beside a good one: the good one still holds the invoice and is named.
    const held = shadowOf({ status: "paid", currency: "EUR", total: "10.00", unsure: false }, { findings: [{ code: "", level: undefined }, { code: "possible_fraud", level: "block" }] }, new Set(["proposal.approved"]), null);
    expect(held).toMatchObject({ would: "held", did: "paid_signed", match: "differs" });
    expect(held.why).toBe("checks: possible_fraud");
    expect(aloneLimitOf({ agents: [{ rows: [{ per_payment: "none: no limit to pay alone is in force, so the CFO signs every invoice", under: "ap.alone_eur" }] }] })).toBeNull();
    expect(aloneLimitOf("{not json")).toBeNull();
    expect([toCents("1309.5"), toCents("12"), toCents("-3.07"), toCents("1e3"), toCents("12.345"), toCents(null)]).toEqual([130950, 1200, -307, null, null, null]);
  });
});

describe("the approvals register: GET /v1/approvals/register", () => {
  it("lists every decision newest first with who, when, the terms hash, the amount and the outcome", async () => {
    await seedA();
    const r = await c.req("GET", "/v1/approvals/register", { key: A.session });
    expect(r.status).toBe(200);
    const items = (r.json as unknown as { items: Record<string, unknown>[] }).items;
    expect(items.map((i) => i.outcome)).toEqual(["approved", "rejected", "approved", "within_limit"]);
    const [five, three, two, one] = items;
    expect(one).toMatchObject({ proposal_id: "P-0001", who: "Purser's code", method: "policy", terms_sha256: H("1"), currency: "EUR", amount_cents: 12000, amount: "120.00", invoice_id: "AP-0001", policy_version: 3 });
    expect(two).toMatchObject({ proposal_id: "P-0002", who: "Max (CFO)", method: "passkey", terms_sha256: H("2"), amount_cents: 130950, invoice_no: "BT-2", vendor: "Bergtex GmbH", at: "2026-11-03T10:00:00Z", row_hash: "h3" });
    expect(three).toMatchObject({ outcome: "rejected", currency: "SEK", amount_cents: 500000 });
    // A hash that is not one is not passed on as one; the approver's text stays text.
    expect(five).toMatchObject({ terms_sha256: null, who: "@SUM(1+1)", amount_cents: 7525 });
    // Not an approval decision: not in the register.
    expect(items.some((i) => i.event === "ap.status" || i.event === "proposal.created")).toBe(false);
  });

  it("a decision whose invoice names another request says whom it pays and how much, from what was filed under the same terms", async () => {
    const row = (event: string, subject: string, payload: object) => audit(A, "2026-11-08T10:00:00Z", "human", event, subject, payload);
    await row("proposal.created", "P-0011", { kind: "invoice_payment", terms_sha256: H("4"), payees: ["Stockline Data GmbH"], eur: "240.00" });
    await row("proposal.approved", "P-0011", { terms_sha256: H("4"), approver: "Max (CFO)", method: "passkey" });
    // A batch: its lines say whom, its own row how much together.
    await row("proposal.created", "P-0012", { kind: "invoice_payment", terms_sha256: H("5"), payees: ["Bergtex GmbH"], eur: "10.00" });
    await row("proposal.created", "P-0013", { kind: "payment_batch", terms_sha256: H("6"), payees: [] });
    await row("batch.filed", "P-0013", { terms_sha256: H("6"), count: "2", totals: { EUR: "250.00" }, lines: [{ proposal_id: "P-0011", terms_sha256: H("4") }, { proposal_id: "P-0012", terms_sha256: H("5") }] });
    await row("proposal.approved", "P-0013", { terms_sha256: H("6"), approver: "Max (CFO)", method: "passkey" });
    // A change of the rules pays nobody: its kind is said. Terms that are not the ones filed: nothing is claimed of them.
    await row("proposal.created", "P-0014", { kind: "policy_change", terms_sha256: H("7") });
    await row("proposal.approved", "P-0014", { terms_sha256: H("7"), approver: "Max (CFO)", method: "passkey" });
    await row("proposal.created", "P-0015", { kind: "invoice_payment", terms_sha256: H("8"), payees: ["Bergtex GmbH"], eur: "10.00" });
    await row("proposal.approved", "P-0015", { terms_sha256: H("9"), approver: "Max (CFO)", method: "passkey" });
    const items = ((await c.req("GET", "/v1/approvals/register", { key: A.session })).json as unknown as { items: Record<string, unknown>[] }).items, of = (id: string) => items.find((i) => i.proposal_id === id);
    expect(of("P-0011")).toMatchObject({ vendor: "Stockline Data GmbH", currency: "EUR", amount: "240.00", amount_source: "filed", invoice_id: null });
    expect(of("P-0013")).toMatchObject({ vendor: "Stockline Data GmbH, Bergtex GmbH", payments: 2, amount: "250.00", kind: "payment_batch" });
    expect(of("P-0014")).toMatchObject({ vendor: null, amount: null, kind: "policy_change" });
    expect(of("P-0015")).toMatchObject({ vendor: null, amount: null, amount_source: null, kind: null });
    // Another company's rows under the same number are never read.
    await audit(B, "2026-11-08T10:00:00Z", "human", "proposal.approved", "P-0011", { terms_sha256: H("4"), approver: "B", method: "passkey" });
    expect(((await c.req("GET", "/v1/approvals/register", { key: B.key })).json as unknown as { items: Record<string, unknown>[] }).items[0]).toMatchObject({ proposal_id: "P-0011", vendor: null, amount: null });
  });

  it("pages by before, refuses a malformed one, and reads only the caller's company", async () => {
    await seedA();
    const p1 = (await c.req("GET", "/v1/approvals/register?limit=2", { key: A.key })).json as unknown as { items: { seq: number }[]; more: boolean; next_before: number };
    expect(p1.items).toHaveLength(2);
    expect(p1.more).toBe(true);
    const p2 = (await c.req("GET", `/v1/approvals/register?limit=2&before=${p1.next_before}`, { key: A.key })).json as unknown as { items: { seq: number }[]; more: boolean; next_before: number | null };
    expect(p2.items.map((i) => i.seq)).toEqual([3, 2]);
    expect(p2).toMatchObject({ more: false, next_before: null });
    expect((await c.req("GET", "/v1/approvals/register?before=1;DROP", { key: A.key })).status).toBe(400);
    expect((await c.req("GET", "/v1/approvals/register?limit=-1", { key: A.key })).status).toBe(400);
    expect((await c.req("GET", "/v1/approvals/register")).status).toBe(401);
    const b = await c.req("GET", "/v1/approvals/register", { key: B.key });
    expect(b.status).toBe(200);
    expect(b.json).toMatchObject({ items: [], more: false });
  });

  it("exports CSV in the browser with every cell quoted and a formula made inert", () => {
    const js = REGISTER_JS;
    const cell = /const csvQuoted=(\(v\)=>\{[^\n]+\});\n/.exec(js)![1]!;
    const csvQuoted = new Function(`return ${cell}`)() as (v: unknown) => string;
    expect(csvQuoted("=HYPERLINK(\"x\")")).toBe("\"'=HYPERLINK(\"\"x\"\")\"");
    expect(csvQuoted("@SUM(1+1)")).toBe("\"'@SUM(1+1)\"");
    expect(csvQuoted("-2")).toBe("\"-2\"");
    expect(csvQuoted("Bergtex GmbH")).toBe("\"Bergtex GmbH\"");
    expect(csvQuoted(null)).toBe("\"\"");
    expect(REGISTER_CSV_COLUMNS).toEqual(expect.arrayContaining(["at", "who", "terms_sha256", "amount", "outcome"]));
    expect(js).toContain("saveFile(new Blob([rgCsv(all)]");
  });
});

describe("suppliers: GET /v1/suppliers/summary", () => {
  it("counts each supplier's invoices and totals them per currency in cents, on file or not, and searches by name", async () => {
    await seedA();
    const r = await c.req("GET", "/v1/suppliers/summary", { key: A.session });
    expect(r.status).toBe(200);
    const d = r.json as unknown as { items: { name: string; on_file: boolean; status: string; invoices: number; held: number; paid: number; unreadable_totals: number; totals: { currency: string; cents: number; count: number }[]; last_invoice: { invoice_id: string } | null }[]; total: number };
    const by = Object.fromEntries(d.items.map((s) => [s.name, s]));
    expect(d.total).toBe(4);
    expect(by["Bergtex GmbH"]).toMatchObject({ on_file: true, status: "approved", invoices: 2, paid: 2, totals: [{ currency: "EUR", cents: 142950, count: 2 }], last_invoice: { invoice_id: "AP-0002" } });
    expect(by["Nordlicht AB"]).toMatchObject({ on_file: false, status: "not_on_file", invoices: 2, paid: 1, totals: [{ currency: "SEK", cents: 507525, count: 2 }], last_invoice: { invoice_id: "AP-0005" } });
    expect(by["=HYPERLINK(\"http://evil.example\")"]).toMatchObject({ held: 1, totals: [{ currency: "EUR", cents: 99900 }] });
    expect(by["<img src=x onerror=alert(1)>"]).toMatchObject({ unreadable_totals: 1, totals: [] });
    // The most recent first.
    expect(d.items[0]!.name).toBe("<img src=x onerror=alert(1)>");
    const q = (await c.req("GET", "/v1/suppliers/summary?q=nord", { key: A.key })).json as unknown as { items: { name: string }[] };
    expect(q.items.map((s) => s.name)).toEqual(["Nordlicht AB"]);
    expect((await c.req("GET", `/v1/suppliers/summary?q=${"x".repeat(81)}`, { key: A.key })).status).toBe(400);
  });

  it("refuses a caller without a sign-in, and another company's key reads none of A's suppliers", async () => {
    await seedA();
    expect((await c.req("GET", "/v1/suppliers/summary")).status).toBe(401);
    const b = await c.req("GET", "/v1/suppliers/summary?q=bergtex", { key: B.session });
    expect(b.status).toBe(200);
    expect(b.json).toMatchObject({ items: [], total: 0 });
  });
});

describe("the console's value pages", () => {
  const html = consolePage("n0nce", { origin: ORIGIN, rpId: RP, mailDomain: "" });
  it("route each page, name it in the menu, and show the pilot report only to a pilot company", () => {
    for (const [path, fn] of [["/shadow", "shadowView"], ["/register", "registerView"], ["/suppliers", "suppliersView"], ["/exit", "exitView"]]) {
      expect(html).toContain(`'${path}':${fn}`);
      expect(html).toContain(`async function ${fn}(`);
    }
    expect(html).toContain("show('exit',pilot);");
  });

  it("the exit report shows only the pilot's own figures, and labels the baseline an assumption", () => {
    for (const f of ["G.yours.invoices_handled", "G.practice.invoices_handled", "R.used", "F.outcomes.stopped", "C[g].held_for_review", "C[g].stopped", "m.median_ms", "gcol(g).minutes_saved", "A.manual_minutes_per_invoice", "A.label", "vxPeriod(P.period)"]) expect(EXIT_JS).toContain(f);
    expect(EXIT_JS).toContain("vxPill(xrw('assumption'),'warn')");
    expect(EXIT_JS).toContain("window.print()");
    expect(html).toMatch(/@media print \{\s*body\.w-xr/);
  });

  it("answers the exit report's figures for a pilot company from its records", async () => {
    const P = await c.tenant("pilotco", { sandbox: true, pilot: true });
    const r = await c.req("GET", "/v1/pilot/program", { key: P.session });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ pilot: true, started: false, claude: { reads: { used: 0, allowance: 100 } }, time_saved: { invoices_handled: 0, minutes_saved: null, assumption: { label: "assumption, change it" } } });
    expect((await c.req("GET", "/v1/pilot/program")).status).toBe(401);
    // A non-pilot company is told it is not one; the report says so rather than showing figures.
    expect((await c.req("GET", "/v1/pilot/program", { key: A.key })).json).toMatchObject({ pilot: false });
  });
});

describe("what the records cannot show is not counted as agreement (money-path review)", () => {
  it("a payment that needed the CFO, paid with no approval on record, cannot be told; nor an invoice held only by its status", () => {
    const limit = { currency: "EUR", cents: 25000 };
    expect(shadowOf({ status: "paid", currency: "EUR", total: "5000.00", unsure: false }, null, new Set(), limit)).toMatchObject({ would: "needs_cfo", did: "paid", match: "unverified" });
    expect(shadowOf({ status: "paid", currency: "EUR", total: "5000.00", unsure: false }, null, new Set(["proposal.approved"]), limit)).toMatchObject({ did: "paid_signed", match: "agree" });
    expect(shadowOf({ status: "needs_vendor", currency: "EUR", total: "10.00", unsure: false }, null, new Set(), limit)).toMatchObject({ would: "held", did: "held", match: "pending" });
    // Held only by its status, and a person decided: what was held is read from the same records, so it cannot be told.
    expect(shadowOf({ status: "needs_vendor", currency: "EUR", total: "10.00", unsure: false }, null, new Set(), limit, { mark: "rejected" })).toMatchObject({ did: "marked_rejected", match: "unverified" });
  });

  it("counts them apart in the summary and says when the rows read were capped", async () => {
    await authorityMap(A, "EUR 250.00 (signed by the CFO)");
    await invoice(A, "AP-9001", { vendor: "Bergtex GmbH", no: "BT-9", total: "5000.00", status: "paid", at: "2026-11-02T09:00:00Z", proposal: "P-9001" });
    const d = (await c.req("GET", "/v1/shadow/decisions", { key: A.session })).json as unknown as { summary: Record<string, number>; read_rows: { partial: boolean; cap: number } };
    expect(d.summary).toMatchObject({ invoices: 1, agree: 0, differs: 0, unverified: 1 });
    expect(d.read_rows).toMatchObject({ partial: false, cap: 1000 });
  });

  it("labels an amount taken from the invoice total, never as the amount signed, and keeps the signed one when the row has it", async () => {
    await invoice(A, "AP-7001", { vendor: "Bergtex GmbH", no: "BT-70", total: "1000.00", status: "paid", at: "2026-11-02T09:00:00Z", proposal: "P-7001" });
    await invoice(A, "AP-7002", { vendor: "Bergtex GmbH", no: "BT-71", total: "1000.00", status: "paid", at: "2026-11-03T09:00:00Z", proposal: "P-7002" });
    await audit(A, "2026-11-02T10:00:00Z", "human", "proposal.approved", "P-7001", { terms_sha256: H("7"), approver: "CFO", method: "passkey" });
    await audit(A, "2026-11-03T10:00:00Z", "human", "proposal.approved", "P-7002", { terms_sha256: H("8"), approver: "CFO", method: "passkey", amount: "980.00", currency: "EUR" });
    const items = ((await c.req("GET", "/v1/approvals/register", { key: A.session })).json as unknown as { items: Record<string, unknown>[] }).items;
    const by = Object.fromEntries(items.map((i) => [i.proposal_id, i]));
    expect(by["P-7001"]).toMatchObject({ amount_cents: 100000, amount_source: "invoice_total" });
    expect(by["P-7002"]).toMatchObject({ amount_cents: 98000, amount_source: "terms" });
    expect(REGISTER_CSV_COLUMNS).toContain("amount_source");
  });

  it("refuses a key without the read scope on all three routes; a viewer and a clerk read them", async () => {
    const sync = (await c.req("POST", "/v1/keys", { key: A.session, body: { name: "runner", scopes: ["sync"] } })).json.api_key as string;
    const viewer = await addPerson(c, "alpha", A.session, "viewer");
    const clerk = await addPerson(c, "alpha", A.session, "clerk");
    for (const path of ["/v1/shadow/decisions", "/v1/approvals/register", "/v1/suppliers/summary"]) {
      expect((await c.req("GET", path, { key: sync })).status, path).toBe(403);
      expect((await c.req("GET", path, { key: viewer.session })).status, path).toBe(200);
      expect((await c.req("GET", path, { key: clerk.session })).status, path).toBe(200);
    }
  });
});
