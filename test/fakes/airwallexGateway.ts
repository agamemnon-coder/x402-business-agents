// FakeAirwallexGateway: a stand-in for Airwallex's REST API behind Purser Cloud's AWX_GATEWAY binding (the GatewayPort
// of src/airwallex/gateway.ts), for tests that open the real engine (cloud/src/engine/hostWorker.ts openHost).
//
// Small on purpose: payees (schema, validate, create, list, verify_account), balances (EUR and USD 100,000) and transfers
// (create, GET by request_id, GET one). Every call it is asked is kept in `calls` ("POST /transfers/create", "GET /transfers?request_id=…"), so a
// test can say what was sent and what was not. Anything else answers 404 and is recorded too.
//
// `loseNextCreate()`: the next POST /transfers/create is accepted (the transfer exists here, status PROCESSING) and its
// answer lost (the gateway answers "ambiguous"), as when a connection resets after Airwallex accepted.
// `dieOnNextCreate()`: the next one is accepted and never answered (its promise never settles), as when the Durable
// Object dies inside the call: whatever its caller wrote before the call is all there is.
// `forget()`: the bank no longer knows any transfer (a request id it was never sent). Test money only; no network.
import type { GatewayAnswer, GatewayPort, GatewayRequest } from "../../src/airwallex/gateway.js";

interface Transfer { id: string; request_id: string; status: string; transfer_amount: string; transfer_currency: string; beneficiary_id: string; metadata?: unknown }

export class FakeAirwallexGateway implements GatewayPort {
  readonly calls: string[] = [];
  readonly transfers: Transfer[] = [];
  private readonly beneficiaries: { id: string; transfer_methods: string[]; beneficiary: Record<string, unknown> }[] = [];
  private lose = false;
  private die = false;
  private n = 0;

  loseNextCreate(): void { this.lose = true; }
  dieOnNextCreate(): void { this.die = true; }
  forget(): void { this.transfers.length = 0; }
  /** How many transfers were asked to be made (accepted or not). */
  get creates(): number { return this.calls.filter((c) => c === "POST /transfers/create").length; }

  async call(r: GatewayRequest): Promise<GatewayAnswer> {
    const q = r.query ? `?${new URLSearchParams(r.query).toString()}` : "";
    this.calls.push(`${r.method} ${r.path}${q}`);
    const ok = (json: unknown): GatewayAnswer => ({ ok: true, status: 200, json });
    const body = (r.body ?? {}) as Record<string, unknown>;
    switch (`${r.method} ${r.path}`) {
      case "POST /beneficiaries/schema": return ok({ schema: {} });
      case "POST /beneficiaries/validate": return ok({});
      case "POST /beneficiaries/verify_account": return ok({ code: "VERIFIED", details: { account_name_match_result: "FULL_MATCH", resolved_account_name: (body.bank_details as { account_name?: string } | undefined)?.account_name ?? null } });
      case "POST /beneficiaries/create": {
        const b = { id: `4b1e0000-0000-4000-8000-${String(++this.n).padStart(12, "0")}`, transfer_methods: (body.transfer_methods as string[]) ?? [], beneficiary: body.beneficiary as Record<string, unknown> };
        this.beneficiaries.push(b);
        return ok({ id: b.id });
      }
      case "GET /beneficiaries": return ok({ has_more: false, items: this.beneficiaries });
      // Enough test money in both currencies that no conversion is needed.
      case "GET /balances/current": return ok([{ currency: "EUR", available_amount: 100_000, pending_amount: 0, reserved_amount: 0 }, { currency: "USD", available_amount: 100_000, pending_amount: 0, reserved_amount: 0 }]);
      case "POST /transfers/create": {
        const t: Transfer = {
          id: `7a3f0000-0000-4000-8000-${String(++this.n).padStart(12, "0")}`, request_id: String(body.request_id), status: "PROCESSING",
          transfer_amount: String(body.transfer_amount), transfer_currency: String(body.transfer_currency), beneficiary_id: String(body.beneficiary_id), metadata: body.metadata,
        };
        this.transfers.push(t);
        if (this.die) { this.die = false; return new Promise<never>(() => undefined); }
        if (this.lose) { this.lose = false; return { ok: false, status: 504, code: null, trace_id: null, ambiguous: true }; }
        return ok(t);
      }
      case "GET /batch_transfers": return ok({ page_after: null, items: [] }); // no batch is ever made here
      case "GET /transfers": return ok({ has_more: false, items: this.transfers.filter((t) => t.request_id === r.query?.request_id) });
    }
    const payee = r.method === "GET" ? /^\/beneficiaries\/([^/]+)$/.exec(r.path) : null;
    const held = payee ? this.beneficiaries.find((x) => x.id === decodeURIComponent(payee[1]!)) : undefined;
    if (held) return ok(held);
    const one = /^\/transfers\/([^/]+)$/.exec(r.path);
    const t = r.method === "GET" && one ? this.transfers.find((x) => x.id === decodeURIComponent(one[1]!)) : undefined;
    if (t) return ok(t);
    return { ok: false, status: 404, code: "not_found", trace_id: null };
  }
}
