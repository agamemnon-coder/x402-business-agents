// A supplier's agent in a test (test/a2a-*.test.ts): its test data (published test IBANs), its invoices, and the key an
// owner makes for it.
import { stepUpHeaders, type TestCloud, type TestTenant } from "./cloud.js";

export const STOCKLINE = { name: "Stockline Data GmbH", iban: "DE02120300000000202051", bic: "BYLADEM1001", street: "Datenallee 12", city: "10115 Berlin", language: "en" as const };
export const testInvoice = (no: string, o: Record<string, unknown> = {}) => ({
  supplier: STOCKLINE, invoice_no: no, issue_date: "2026-11-02", due_date: "2026-12-02",
  lines: [{ description: "Stock data licence, monthly", quantity: 1, unit_price: "890.00" }], vat_rate: 0, vat_case: "reverse_charge", ...o,
});
export async function supplierKey(c: TestCloud, t: TestTenant, name: string): Promise<string> {
  const r = await c.req("POST", "/v1/a2a/counterparties", { key: t.session, body: { supplier_name: name }, headers: await stepUpHeaders(c, t.session, t.ownerPasskey) });
  if (r.status !== 201) throw new Error(JSON.stringify(r.json));
  return r.json.api_key as string;
}

export interface RpcAnswer { status: number; json: { id?: unknown; result?: Record<string, unknown>; error?: { code: number; message: string; data?: unknown } } }
export type RpcAsk = (version: string | null, key: string | null, method: string, params: unknown, o?: { path?: string; raw?: string }) => Promise<RpcAnswer>;
/** One JSON-RPC request over a fetch (./a2aNext.ts), in the version named (null: none, which is 0.3). */
export function rpcOver(go: (input: string, init: RequestInit) => Promise<Response>): RpcAsk {
  let n = 0;
  return async (version, key, method, params, o = {}) => {
    const r = await go(`https://cloud.test${o.path ?? "/v1/a2a"}`, { method: "POST", headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}), ...(version === null ? {} : { "A2A-Version": version }) }, body: o.raw ?? JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
    return { status: r.status, json: JSON.parse(await r.text()) as RpcAnswer["json"] };
  };
}
