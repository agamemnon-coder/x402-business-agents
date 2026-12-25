// Two agents and one person around one paying company, for the end-to-end A2A tests (24 Dec 2026): the supplier's agent
// (an A2A key an owner made for that one supplier), the buyer's agent (an API key that reads and proposes) and the
// person who signs with a passkey. Everything runs in this process: the stand-in bank, test money, no network, no model.
import "./fieldSealKey.js";
import { FakeAuthenticator } from "../../src/redteam/authenticator.js";
import { ORIGIN, RP, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./cloud.js";

export type Json = Record<string, unknown>;
export interface A2aTask { kind: string; id: string; contextId: string; status: { state: string; timestamp: string; message: { messageId: string; parts: { text: string }[] } }; artifacts?: { parts: { data: Json }[] }[]; metadata: Json }
export interface RpcAnswer { jsonrpc: string; id: number | string | null; result?: A2aTask & Json; error?: { code: number; message: string; data?: Json & { code: string } } }
export interface Proposal { id: string; status: string; terms_sha256: string; challenge: string; [k: string]: unknown }

/** One passkey of a signed-in person on the engine: enrolled, then signing one proposal's exact terms. */
export interface Signer { sign(proposal: string, o?: { terms_sha256?: string; key?: string }): Promise<{ status: number; json: Json & { error?: string } }>; phone: FakeAuthenticator }

export interface TwoAgents {
  c: TestCloud;
  A: TestTenant;
  /** read + propose: the buyer's agent. */
  buyerKey: string;
  person: Signer;
  /** A supplier's agent key, made by the owner with their passkey. */
  supplierKey(name: string, t?: TestTenant): Promise<string>;
  /** One JSON-RPC call to an address of the cloud (its path), with a key or none. */
  rpc(key: string | null, method: string, params: unknown, path?: string): Promise<{ status: number; json: RpcAnswer; res: Response }>;
  submit(key: string, invoice: unknown, messageId: string): Promise<RpcAnswer>;
  /** The company's own view of its invoices, as its agent reads them. */
  invoices(): Promise<(Json & { id: string; invoice_no: string; status: string; proposal: string | null })[]>;
  /** The buyer's agent proposes one invoice's payment. */
  propose(id: string): Promise<{ status: number; json: Json & { error?: string } }>;
  proposal(id: string): Promise<Proposal>;
  /** Payouts written down for the company: what reached the bank. */
  paidCount(): Promise<number>;
}

/** An invoice as a supplier's agent sends it: one line at the price given, test IBAN, no VAT due. */
export const invoiceOf = (supplier: { name: string; iban: string; bic?: string }, no: string, price: string, o: Json = {}): Json => ({
  supplier, invoice_no: no, issue_date: "2026-11-02", due_date: "2026-12-02",
  lines: [{ description: "Monthly service", quantity: 1, unit_price: price }], vat_rate: 0, vat_case: "reverse_charge", ...o,
});

let seq = 0;
export async function twoAgents(slug: string, o: { cloud?: TestCloud } = {}): Promise<TwoAgents> {
  const c = o.cloud ?? testCloud({ engine: true });
  const A = await c.tenant(slug, { pilot: true });
  const phone = new FakeAuthenticator("platform");
  let counter = 0;
  const start = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
  const fin = await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: start.json.code, credential: phone.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
  if (fin.status !== 200 && fin.status !== 201) throw new Error(`engine passkey: ${JSON.stringify(fin.json)}`);
  const k = await c.req("POST", "/v1/keys", { key: A.session, body: { name: "the buyer's agent", scopes: ["read", "propose"] }, headers: await stepUpHeaders(c, A.session, A.ownerPasskey) });
  if (k.status !== 201) throw new Error(`key: ${JSON.stringify(k.json)}`);
  const buyerKey = k.json.api_key as string;
  const proposal = async (id: string) => (await c.req("GET", `/v1/engine/proposals/${id}`, { key: A.session })).json.proposal as Proposal;
  const rpc: TwoAgents["rpc"] = async (key, method, params, path = "/v1/a2a") => {
    const r = await c.req("POST", path, { key, body: { jsonrpc: "2.0", id: ++seq, method, params }, headers: { origin: "null-omit" } });
    return { status: r.status, json: r.json as unknown as RpcAnswer, res: r.res };
  };
  return {
    c, A, buyerKey, rpc, proposal,
    person: { phone, sign: async (id, s = {}) => {
      const p = await proposal(id);
      const terms_sha256 = s.terms_sha256 ?? p.terms_sha256;
      return c.req("POST", `/v1/engine/proposals/${id}/approve`, { key: s.key ?? A.session, body: { terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
    } },
    supplierKey: async (name, t = A) => {
      const r = await c.req("POST", "/v1/a2a/counterparties", { key: t.session, body: { supplier_name: name }, headers: await stepUpHeaders(c, t.session, t.ownerPasskey) });
      if (r.status !== 201) throw new Error(`supplier key: ${JSON.stringify(r.json)}`);
      return r.json.api_key as string;
    },
    submit: async (key, invoice, messageId) => (await rpc(key, "message/send", { message: { role: "user", messageId, kind: "message", parts: [{ kind: "data", data: { skill: "invoice_submit", invoice } }] } })).json,
    invoices: async () => (await c.env.engine!(A.id).invoices()) as unknown as Awaited<ReturnType<TwoAgents["invoices"]>>,
    propose: (id) => c.req("POST", `/v1/engine/invoices/${id}/pay`, { key: buyerKey, headers: { origin: "null-omit" } }),
    paidCount: async () => (await c.env.engine!(A.id).invoices()).filter((v) => v.status === "paid").length,
  };
}
