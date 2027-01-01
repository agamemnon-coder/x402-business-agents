// The lost-answer check (src/proof/awxLostAnswer.ts) against an in-memory Airwallex: no network, no keys. And the
// committed record of its live run (docs/runs/2026-12-02-airwallex-lost-answer.json), read offline: its shape, its
// claims, and the run log written from it.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { endpointOf } from "../src/airwallex/callBudget.js";
import { MANUFACTURER } from "../src/config/payees.js";
import { notingFetch, type HttpLine } from "../src/proof/awxCoverageLive.js";
import { losingFetch, lostAnswerMarkdown, lostAnswerPassed, runLostAnswer, type LostAnswerRecord } from "../src/proof/awxLostAnswer.js";

const j = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Airwallex in memory: one transfer per request_id; a repeat answers `dup`, or (with `echo`) a second transfer is made. */
function fakeAwx(o: { dup?: { status: number; code: string }; second?: boolean; listLags?: boolean } = {}) {
  const transfers: { id: string; request_id: string; transfer_amount: number; transfer_currency: string; status: string; beneficiary_id: string }[] = [];
  let n = 0;
  const id = () => `0000000${++n}-0000-4000-8000-000000000000`.slice(-36);
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const key = `${(init?.method ?? "GET").toUpperCase()} ${endpointOf(url.href)}`;
    const b = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
    switch (key) {
      case "POST /authentication/login": return j(201, { token: "t", expires_at: "2099-01-01T00:00:00Z" });
      case "GET /beneficiaries": return j(200, { has_more: false, items: [{ id: "ben-1", beneficiary: { company_name: MANUFACTURER.name, bank_details: { iban: MANUFACTURER.iban, swift_code: MANUFACTURER.bic, account_currency: "EUR" } } }] });
      // The read right before a create (src/policy/payeeAtBank.ts).
      case "GET /beneficiaries/ben-1": return j(200, { id: "ben-1", transfer_methods: ["SWIFT"], beneficiary: { company_name: MANUFACTURER.name, bank_details: { iban: MANUFACTURER.iban, swift_code: MANUFACTURER.bic, account_currency: "EUR" } } });
      case "GET /balances/current": return j(200, [{ currency: "EUR", available_amount: 50_000, pending_amount: 0, reserved_amount: 0 }, { currency: "USD", available_amount: 0 }]);
      case "POST /transfers/create": {
        const rid = String(b.request_id);
        if (transfers.some((t) => t.request_id === rid) && !o.second) return j(o.dup?.status ?? 400, { code: o.dup?.code ?? "duplicate_request_id" });
        const t = { id: id(), request_id: rid, transfer_amount: Number(b.transfer_amount), transfer_currency: "EUR", status: "PROCESSING", beneficiary_id: String(b.beneficiary_id) };
        transfers.push(t);
        return j(201, t);
      }
      case "GET /transfers": return j(200, { items: o.listLags ? [] : transfers.filter((t) => t.request_id === url.searchParams.get("request_id")), has_more: false });
      case "GET /transfers/{id}": return j(200, transfers.find((x) => url.pathname.endsWith(x.id)));
      case "POST /simulation/transfers/{id}/transition": {
        const t = transfers.find((x) => url.pathname.includes(x.id))!;
        t.status = String(b.next_status);
        return j(200, t);
      }
      default: return j(404, { code: "not_in_fake", message: key });
    }
  }) as typeof fetch;
  return { fetch: f, transfers };
}

async function run(o: Parameters<typeof fakeAwx>[0] = {}) {
  const lines: HttpLine[] = [];
  const awx = fakeAwx(o);
  const body = await runLostAnswer({
    cfg: { clientId: "fake", apiKey: "fake", fetchImpl: notingFetch(awx.fetch, lines), minGapMs: 0, sleep: async () => undefined },
    lines, runId: "20261202000000", log: () => undefined, feeRetry: { delaysMs: [], sleep: async () => undefined },
  });
  const rec: LostAnswerRecord = { ...body, run: "x", ran_at: "2026-12-02T00:00:00Z", finished_at: "2026-12-02T00:01:00Z", made_by: "test", budget: { approved: 30, used: lines.length } };
  return { body, lines, rec, awx };
}

describe("the lost-answer check, in memory", () => {
  it("the answer lost: the row stays SUBMITTING, the retry adopts the one transfer, the repeat is refused", async () => {
    const { body, rec, awx } = await run();
    expect(body.errors).toEqual([]);
    expect(body.payment.request_id_derived).toBe(true);
    expect(body.first_attempt).toMatchObject({ create_http: 201, proposal_status: "FAILED", row: { status: "SUBMITTING", transfer_id: null } });
    expect(body.first_attempt.create_reported_as).toMatch(/^AirwallexAmbiguous: Airwallex \/transfers\/create: no answer; outcome unknown/);
    expect(body.first_attempt.stopped_by_outage.length).toBeGreaterThan(0);
    expect(new Set(body.first_attempt.stopped_by_outage)).toEqual(new Set(["GET /transfers"]));
    expect(body.retry).toMatchObject({ outcome: "finished", adopted: true, same_as_withheld: true, status: "PAID", proposal_status: "EXECUTED", row: { status: "PAID" } });
    expect(body.events.map((e) => e.event)).toContain("transfer.adopted");
    expect(body.events.map((e) => e.event)).not.toContain("transfer.created");
    expect(body.repeat).toMatchObject({ http: 400, code: "duplicate_request_id" });
    expect(body.summary).toEqual({
      creates_sent: 2, creates_accepted: 1, creates_by_purser: 1, transfers_under_request_id: 1, row_submitting_after_first_attempt: true,
      adopted_on_retry: true, paid_once: true, repeat_refused: true, repeat_code: "duplicate_request_id",
    });
    expect(awx.transfers.map((t) => t.status)).toEqual(["PAID"]);
    expect(lostAnswerPassed(rec)).toBe(true);
    // The calls the outage stopped never reached Airwallex: none of them is noted.
    // Since 10 Dec (P07-023) the first send is preceded by the look-ahead at the bill's next 3 attempts' request ids.
    // Since 1 Jan 2027, where no host keeps a record of what was sent, by one of the payment's own id.
    expect(body.calls.filter((c) => c.phase === "first attempt").map((c) => `${c.method} ${c.endpoint}`)).toEqual(["GET /balances/current", "GET /transfers", "GET /transfers", "GET /transfers", "GET /transfers", "GET /beneficiaries/ben-1", "POST /transfers/create"]);
  });

  it("a rail that would make a second transfer under the request id is not shown as paid once", async () => {
    const { body, rec } = await run({ second: true });
    expect(body.summary).toMatchObject({ creates_accepted: 2, transfers_under_request_id: 2, paid_once: false, repeat_refused: false });
    expect(lostAnswerPassed(rec)).toBe(false);
    expect(lostAnswerMarkdown(rec, "2026-12-02")).toContain("**Not shown by this run.**");
  });

  it("a list that does not show the transfer yet: the retry adopts nothing and the record says so", async () => {
    const { body, rec } = await run({ listLags: true });
    expect(body.retry.adopted).toBe(false);
    expect(body.summary.adopted_on_retry).toBe(false);
    expect(lostAnswerPassed(rec)).toBe(false);
  });

  it("losingFetch: only the first create's answer is withheld, and nothing is sent during the outage", async () => {
    const sent: string[] = [];
    const inner = (async (i: RequestInfo | URL, init?: RequestInit) => { sent.push(`${init?.method ?? "GET"} ${endpointOf(String(i))}`); return j(201, { id: "tr-1" }); }) as typeof fetch;
    const l = losingFetch(inner);
    const base = "https://api.sandbox.airwallex.com/api/v1";
    await expect(l.fetch(`${base}/transfers/create`, { method: "POST" })).rejects.toThrow(/answer was lost/);
    await expect(l.fetch(`${base}/transfers?request_id=x`)).rejects.toThrow(/network to Airwallex is down/);
    l.restore();
    expect((await l.fetch(`${base}/transfers/create`, { method: "POST" })).status).toBe(201);
    expect(sent).toEqual(["POST /transfers/create", "POST /transfers/create"]);
    expect(l.state).toMatchObject({ lost: true, lostStatus: 201, lostTransferId: "tr-1", dropped: ["GET /transfers"] });
  });

  it("writes the run log from the record, with no key or token in it", async () => {
    const { rec } = await run();
    const md = lostAnswerMarkdown(rec, "2026-12-02");
    expect(md).toContain("**Yes, on this run.**");
    expect(md).toContain("| Paid once (one transfer, the first create's, PAID by the sandbox's simulation) | yes |");
    expect(md).not.toMatch(/fake|"t"/);
  });
});

// The committed record of the live run, read offline (no network): its claims hold together and its page is its own.
const RECORD = resolve(import.meta.dirname, "../docs/runs/2026-12-02-airwallex-lost-answer.json");
describe.runIf(existsSync(RECORD))("the live run's record (docs/runs/2026-12-02-airwallex-lost-answer.json)", () => {
  const rec = existsSync(RECORD) ? (JSON.parse(readFileSync(RECORD, "utf8")) as LostAnswerRecord) : (null as unknown as LostAnswerRecord);

  it("is a sandbox run with test money, within its approved budget, every call to an Airwallex endpoint", () => {
    expect(rec).toMatchObject({ run: "2026-12-02-airwallex-lost-answer", sandbox: true, test_money: true });
    expect(rec.budget.approved).not.toBeNull();
    expect(rec.budget.approved!).toBeLessThanOrEqual(30);
    expect(rec.budget.used).toBeLessThanOrEqual(rec.budget.approved!);
    expect(rec.calls.length).toBeLessThanOrEqual(rec.budget.used);
    for (const c of rec.calls) expect(c.endpoint).toMatch(/^\/[a-z_/{}]+$/);
  });

  it("its summary is what its calls and findings show", () => {
    const creates = rec.calls.filter((c) => c.method === "POST" && c.endpoint === "/transfers/create");
    expect(rec.summary.creates_sent).toBe(creates.length);
    expect(rec.summary.creates_accepted).toBe(creates.filter((c) => c.status >= 200 && c.status < 300).length);
    expect(rec.summary.creates_by_purser).toBe(creates.filter((c) => c.phase === "first attempt" || c.phase === "retry").length);
    expect(rec.summary.transfers_under_request_id).toBe(rec.lookup.listed);
    expect(rec.summary.repeat_code).toBe(rec.repeat.code);
    expect(rec.summary.adopted_on_retry).toBe(rec.retry.adopted && rec.retry.same_as_withheld);
  });

  it("shows the claim: one create by Purser, accepted, the row left SUBMITTING, adopted on retry, one transfer PAID, the repeat refused", () => {
    expect(rec.errors).toEqual([]);
    expect(rec.payment).toMatchObject({ amount: "1.00", currency: "EUR", request_id_derived: true });
    expect(rec.calls.filter((c) => c.phase === "retry" && c.method === "POST" && c.endpoint === "/transfers/create")).toHaveLength(0);
    expect(rec.first_attempt.create_reported_as).toMatch(/^AirwallexAmbiguous/);
    expect(rec.first_attempt.row).toEqual({ status: "SUBMITTING", transfer_id: null });
    expect(rec.first_attempt.withheld_transfer_id).toBe(rec.retry.transfer_id);
    expect(rec.lookup).toMatchObject({ listed: 1, id: rec.retry.transfer_id, amount: "1.00", status: "PAID" });
    expect(rec.repeat.http).toBeGreaterThanOrEqual(400);
    expect(rec.events.map((e) => e.event)).toContain("transfer.adopted");
    expect(rec.events.map((e) => e.event)).not.toContain("transfer.created");
    expect(lostAnswerPassed(rec)).toBe(true);
  });

  it("its page is written from it, and neither holds a key or a token", () => {
    const md = readFileSync(RECORD.replace(/\.json$/, ".md"), "utf8");
    expect(md).toBe(lostAnswerMarkdown(rec, "2026-12-02"));
    for (const text of [md, readFileSync(RECORD, "utf8")]) expect(text).not.toMatch(/authorization|bearer|x-api-key|x-client-id|"token"/i);
  });
});
