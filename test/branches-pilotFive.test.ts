// The free trial's refusals (cloud/src/try/pilotFive.ts): what cannot be made, continued, copied, noted or shared is
// refused with its code and leaves no row behind; an engine's answer that is empty or a refusal is never taken for a
// filed copy; and a share link opens only its own live, readable report. Sandbox only, no network.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { identityHash, sealPilotTicket } from "../src/business/pilotTicket.js";
import type { InvoiceView } from "../src/engine/host.js";
import type { EngineApi } from "../cloud/src/engine/api.js";
import { fileStandin, notePilotPay, openShareToken, PILOT_FIVE_STARTS, pilotFiveState, sharedReport, shareReport, shareToken, verdictOf } from "../cloud/src/try/pilotFive.js";
import { ADMIN_TOKEN, testCloud, type TestCloud } from "./support/cloud.js";

const TICKET_KEY = "pilot-ticket-key-for-tests-only-0123456789";
const SHARE_KEY = "pilot-share-key-for-tests-only-9876543210ab";
const SHA = "a".repeat(64);
let c: TestCloud, ip = 0;
const ticket = (account: string) => sealPilotTicket(TICKET_KEY, { provider: "google", subject: account, now: c.clock.now.getTime(), terms: null });
const start = async (account: string, extra: Record<string, unknown> = {}) => c.req("POST", "/v1/pilot/start", { body: { ticket: await ticket(account), company: "Example Bikes", limit_cents: 50_000, ...extra }, headers: { "cf-connecting-ip": `198.51.100.${++ip}` } });
const trial = async (account: string, extra: Record<string, unknown> = {}) => {
  const r = await start(account, extra);
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return r.json as unknown as { tenant: string; session: string; reader: string };
};
const count = async (table: string, tenant: string) => (await c.env.sql.first<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE tenant_id = ?`, [tenant]))!.n;

const inv = (o: Partial<InvoiceView> = {}): InvoiceView => ({ id: "AP-1", status: "ready", status_words: "", payable: true, vendor: "Example Supplies BV", invoice_no: "EX-1", currency: "EUR", total: "300.00", due_date: null, read_by: "parser", findings: [], doc_sha256: SHA, proposal: null, ...o }) as InvoiceView;
const SUPPLIER = { key: "bergtex", name: "Bergtex Textil GmbH", iban: "DE89370400440532013000", bic: "COBADEFFXXX" };
/** An engine that holds these invoices and answers a copy with `compose`, in order (the last again after that). */
const engine = (invoices: InvoiceView[], o: { compose?: unknown[]; suppliers?: unknown[]; terms?: unknown; events?: { items: { event: string; subject: string | null }[]; next: number } } = {}) => {
  const composed: { invoice_no: string }[] = [];
  const e = {
    invoices: async () => invoices, invoice: async (id: string) => invoices.find((i) => i.id === id) ?? null, suppliers: async () => o.suppliers ?? [SUPPLIER],
    terms: async () => o.terms ?? null, events: async () => o.events ?? { items: [], next: 0 }, sync: async () => undefined,
    compose: async (x: { invoice_no: string }) => { composed.push(x); const a = o.compose ?? []; return a[Math.min(composed.length, a.length) - 1]; },
  } as unknown as EngineApi;
  return { e, composed };
};

beforeAll(async () => {
  c = testCloud({ engine: true, tryIt: { claude: false, pilotTicketKey: TICKET_KEY, pilotShareKey: SHARE_KEY } });
  expect((await c.req("POST", "/v1/try/admin", { key: ADMIN_TOKEN, body: { op: "set", key: "pilot_five", value: "on" } })).status).toBe(200);
});
afterAll(() => c.close());

describe("a start that is refused makes nothing", () => {
  it("the day's trials are all taken: 429, no company, and the ticket is not spent", async () => {
    const day = Math.floor(c.clock.now.getTime() / 86_400_000) * 86_400;
    const had = await c.env.sql.first<{ count: number }>("SELECT count FROM rate_hits WHERE bucket = 'pilot5-day' AND window_start = ?", [day]);
    await c.env.sql.run("INSERT INTO rate_hits (bucket, window_start, count) VALUES ('pilot5-day', ?, ?) ON CONFLICT(bucket, window_start) DO UPDATE SET count = excluded.count", [day, PILOT_FIVE_STARTS.per_day]);
    const t = await ticket("full-day"), full = await start("full-day", { ticket: t });
    expect([full.status, full.json.code]).toEqual([429, "limit"]);
    expect(await c.env.sql.first("SELECT 1 FROM pilot_five WHERE identity_sha256 = ?", [await identityHash(TICKET_KEY, "google", "full-day")])).toBeFalsy();
    await c.env.sql.run("UPDATE rate_hits SET count = ? WHERE bucket = 'pilot5-day' AND window_start = ?", [had?.count ?? 0, day]);
    expect((await start("full-day", { ticket: t })).status).toBe(201);
  });

  it("two starts of one account at the same moment: the second is refused whole, with no half-made company", async () => {
    // The other start's row, written after this one looked for a running trial: the account's unique row decides.
    await c.env.sql.run("INSERT INTO pilot_five (tenant_id, identity_sha256, company, limit_cents, created_at, expires_at) VALUES ('t_try_abcdefabcdefabcd', ?, 'Example', 50000, '2026-11-08', '2026-11-15')", [await identityHash(TICKET_KEY, "google", "twice-at-once")]);
    const before = await c.env.sql.first("SELECT (SELECT COUNT(*) FROM tenants) AS a, (SELECT COUNT(*) FROM users) AS b, (SELECT COUNT(*) FROM try_companies) AS c");
    const r = await start("twice-at-once");
    expect([r.status, r.json.code]).toEqual([409, "pilot_exists"]);
    expect(await c.env.sql.first("SELECT (SELECT COUNT(*) FROM tenants) AS a, (SELECT COUNT(*) FROM users) AS b, (SELECT COUNT(*) FROM try_companies) AS c")).toEqual(before);
  });

  it("continuing a trial whose person was erased is refused (410): no session is made", async () => {
    const A = await trial("erased-owner");
    await c.env.sql.run("UPDATE users SET erased_at = '2026-11-08T12:00:00Z' WHERE tenant_id = ?", [A.tenant]);
    const r = await start("erased-owner", { resume: true });
    expect([r.status, r.json.code, r.json.session]).toEqual([410, "gone", undefined]);
  });

  it("a trial read without Claude stays so when it is continued, and can be switched before anything is filed", async () => {
    const A = await trial("no-claude", { claude: false });
    expect(A.reader).toBe("parser");
    const again = await trial("no-claude", { resume: true });
    expect(again).toMatchObject({ tenant: A.tenant, reader: "parser" });
    for (const claude of [true, false]) expect((await c.req("POST", "/v1/pilot/reader", { key: again.session, body: { claude } })).json).toEqual({ reader: claude ? "claude" : "parser" });
    expect(await c.env.sql.first("SELECT claude FROM company_claude WHERE tenant_id = ?", [A.tenant])).toEqual({ claude: "off" });
  });
});

describe("the verdict, from the engine's status and codes only", () => {
  const would = (route: string, code: string | null) => inv({ status: "blocked", would: { route, code, reason: "pay now" } } as Partial<InvoiceView>);
  it("says would pay only where the engine would; an unreadable total is never within the limit", () => {
    expect(verdictOf(would("pay_alone", null), 50_000)).toEqual({ verdict: "would_pay", why: "Under your €500 limit, all checks passed", code: null });
    expect(verdictOf(would("ask_cfo", null), 50_050)).toEqual({ verdict: "needs_you", why: "Above your €500.50 limit", code: null });
    expect(verdictOf(would("ask_cfo", "read_from_scan"), 50_000)).toMatchObject({ verdict: "needs_you", code: "read_from_scan" });
    expect(verdictOf(would("block", null), 50_000)).toEqual({ verdict: "held", why: "A check asks a person to look first", code: null });
    for (const total of ["", "NaN", "1e2", "300"]) expect(verdictOf(inv({ total }), 50_000).verdict, total).toBe("needs_you");
    expect(verdictOf(inv({ status: "paid" }), 50_000)).toMatchObject({ verdict: "paid_sandbox", why: expect.stringContaining("test money") as string });
  });

  it("a held invoice names the hold a person acts on first; a new supplier alone goes on to the limit", () => {
    const f = (code: string, level: string) => ({ code, level, message: "" });
    const held = (status: string, findings: unknown[]) => verdictOf(inv({ status, findings } as Partial<InvoiceView>), 50_000);
    expect(held("needs_review", [f("zzz_b", "review"), f("zzz_a", "block"), f("zzz_c", "odd")]).code).toBe("zzz_a");
    expect(held("needs_review", [f("zzz_a", "block"), f("duplicate", "review")]).code).toBe("duplicate");
    expect(held("rejected", [])).toEqual({ verdict: "held", why: "A check asks a person to look first", code: null });
    expect(held("needs_vendor", [f("new_supplier", "wait")])).toMatchObject({ verdict: "would_pay", code: "new_supplier" });
    expect(held("needs_vendor", [f("no_bank_details", "wait")])).toMatchObject({ verdict: "held", code: "no_bank_details" });
    expect(held("needs_review", [f("new_supplier", "review")])).toMatchObject({ verdict: "held", why: expect.stringMatching(/^First invoice from this supplier/) as string });
  });
});

describe("a test copy that cannot be made", () => {
  let tenant = "";
  beforeAll(async () => { tenant = (await trial("copies")).tenant; });
  const copy = (e: EngineApi) => fileStandin(c.env.sql, e, tenant, "AP-1", c.clock.now);

  it("another currency, no supplier on file, or an engine that refuses or files nothing: refused, no link kept", async () => {
    await expect(copy(engine([inv({ currency: "GBP" })]).e)).rejects.toMatchObject({ status: 409, code: "standin_currency" });
    await expect(copy(engine([inv()], { suppliers: [] }).e)).rejects.toMatchObject({ status: 503, code: "no_supplier" });
    const no = engine([inv()], { compose: [{ refused: { field: "amount", message: "The amount is not taken." } }] });
    await expect(copy(no.e)).rejects.toMatchObject({ status: 409, code: "standin_refused", message: "The amount is not taken." });
    expect(no.composed).toHaveLength(1);
    await expect(copy(engine([inv()], { compose: [{ kind: "duplicate_file", invoice: null }] }).e)).rejects.toMatchObject({ status: 409, code: "standin_refused" });
    expect(await count("pilot_five_standins", tenant)).toBe(0);
  });

  it("a number the engine refuses is tried once more under a number of its own, then the copy is linked", async () => {
    const made = inv({ id: "AP-2", invoice_no: "T-AP11" });
    const e = engine([inv()], { compose: [{ refused: { field: "invoice_no", message: "taken" } }, { kind: "invoice", invoice: made }] });
    expect(await copy(e.e)).toMatchObject({ standin: { id: "AP-2" }, original_id: "AP-1", again: false, due_date_moved: true });
    expect(new Set(e.composed.map((x) => x.invoice_no)).size).toBe(2);
    expect(await count("pilot_five_standins", tenant)).toBe(1);
  });
});

describe("the signed copy, in the state", () => {
  it("only a post-quantum signature the engine recorded for that payment counts; a copy the engine no longer has is left out", async () => {
    const { tenant } = await trial("state");
    const link = (o: string, s: string) => c.env.sql.run("INSERT INTO pilot_five_standins (tenant_id, original_id, standin_id, created_at) VALUES (?, ?, ?, '2026-11-08')", [tenant, o, s]);
    await link("AP-1", "AP-2"); await link("AP-3", "AP-9");
    const copy = inv({ id: "AP-2", status: "paid", proposal: { id: "P-1", signed_note: null } } as unknown as Partial<InvoiceView>);
    const own = [inv(), inv({ id: "AP-3", total: "" })];
    // Paid within the limit, by code: no signature is claimed.
    const alone = await pilotFiveState(c.env.sql, engine([...own, copy], { terms: { approved: true } }).e, tenant);
    expect(alone.standins).toEqual([expect.objectContaining({ id: "AP-2", approved_by: "limit", alone: true, signatures: null, paid: null })]);
    expect(alone.totals.needs_you).toEqual({ count: 1, cents: 0 });
    // The page says it sent a post-quantum signature (pq true); the engine recorded one for another payment only.
    await notePilotPay(c.env.sql, tenant, "P-1", { outcome: "paid", changed: [], signed_sha256: SHA, sent_sha256: SHA }, c.clock.now, true);
    const signed = (subject: string) => pilotFiveState(c.env.sql, engine([...own, copy], { terms: { approved: true }, events: { items: [{ event: "pq_leg.signed", subject }], next: 1 } }).e, tenant);
    const other = await signed("P-2");
    expect(other.standins[0]!.signatures).toBe("passkey");
    expect(other.invoices[0]).toMatchObject({ verdict: "signed", why: "You signed a test copy, paid on the simulated bank" });
    expect((await signed("P-1")).standins[0]!.signatures).toBe("passkey_and_pq");
  });
});

describe("the note of a payment", () => {
  it("one cent is one cent: another amount, an amount that is no amount, or another company leaves no note", async () => {
    const { tenant } = await trial("notes");
    const plain = await c.tenant("not-a-trial");
    const refused = { outcome: "refused", changed: ["amount"] };
    const note = (t: string, signed: unknown, sent: unknown, out = refused) => notePilotPay(c.env.sql, t, "P-1", out, c.clock.now, false, async () => ({ signed, sent }));
    await note(tenant, "300.00", "300.02");
    await note(tenant, 300, 300.01);
    await note(tenant, "300.00", "abc");
    await note(tenant, "300.00", "300.01", { outcome: "refused", changed: ["amount", "iban_last4"] });
    await note(plain.id, "300.00", "300.01");
    await notePilotPay(c.env.sql, tenant, "P-1", { bad: "terms" }, c.clock.now);
    expect(await c.env.sql.first("SELECT COUNT(*) AS n FROM pilot_five_events WHERE tenant_id IN (?, ?)", [tenant, plain.id])).toEqual({ n: 0 });
    await note(tenant, "300.00", "300.01");
    expect(await c.env.sql.all("SELECT kind, outcome, signed_sha256, sent_sha256, pq FROM pilot_five_events WHERE tenant_id = ?", [tenant])).toEqual([{ kind: "one_cent", outcome: "refused", signed_sha256: null, sent_sha256: null, pq: 0 }]);
  });
});

describe("the shared report", () => {
  it("no key: no link is made and none opens", async () => {
    const { tenant } = await trial("share-no-key");
    for (const key of [undefined, "short"]) {
      await expect(shareReport(c.env.sql, engine([]).e, key, tenant, c.clock.now)).rejects.toMatchObject({ status: 503, code: "not_set_up" });
      expect(await openShareToken(key, await shareToken(SHARE_KEY, "0".repeat(32), 4_000_000_000), c.clock.now)).toBeNull();
    }
    expect(await count("pilot_five_reports", tenant)).toBe(0);
  });

  it("a report its page could not show is refused, and the link before it stays as it was", async () => {
    const { tenant } = await trial("share-unreadable");
    const good = await shareReport(c.env.sql, engine([inv()]).e, SHARE_KEY, tenant, c.clock.now);
    await expect(shareReport(c.env.sql, engine([inv({ currency: "euro" })]).e, SHARE_KEY, tenant, c.clock.now)).rejects.toMatchObject({ status: 409, code: "report_unreadable" });
    const token = good.path.replace("/pilot/r/", "");
    const seen = await sharedReport(c.env.sql, SHARE_KEY, token, c.clock.now);
    expect(seen!.body.invoices).toEqual([expect.objectContaining({ label: "Invoice 1", total: "300.00" })]);
    // Neither the supplier nor the invoice's own number is in it.
    expect(JSON.stringify(seen)).not.toMatch(/Example Supplies|EX-1/);
    // A row that no longer fits is no report, whatever its link says.
    for (const body of ['{"v":2}', "{broken"]) {
      await c.env.sql.run("UPDATE pilot_five_reports SET body_json = ? WHERE tenant_id = ?", [body, tenant]);
      expect(await sharedReport(c.env.sql, SHARE_KEY, token, c.clock.now)).toBeNull();
    }
  });
});
