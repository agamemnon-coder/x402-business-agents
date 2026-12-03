// A stand-in for Purser Cloud's API as purser-client's payment guard (sdk/typescript/src/adapters/) calls it: who is
// calling (/v1/me), the engine's invoices, filing an invoice's payment and reading a proposal. Every request is
// recorded (method, path, query, headers, body) so a test can say what the guard asked, and that it never asked to
// approve. Any approve, release, pay or retry of a proposal answers 403, as the real API does to every key. No network.

export interface FakeInvoice { id: string; payable: boolean; vendor: string; currency: string; total: string; status?: string; proposal: FakeProposal | null }
export interface FakeProposal { id: string; kind: string; status: string; terms_sha256: string }

export interface FakePurserOptions {
  /** What /v1/me answers: an agent's key with read and propose by default. */
  me?: { kind: "key" | "session"; scopes: string[] };
  invoices?: FakeInvoice[];
  /** How filing answers: the proposal (PENDING_APPROVAL), a 409 with this sentence, or the pay-alone answer. */
  propose?: { refuse?: string; alone?: boolean };
  /** The statuses getProposal answers in turn after filing (the last one repeats); PENDING_APPROVAL by default. */
  statuses?: string[];
}

export interface Asked { method: string; path: string; query: string; headers: Record<string, string>; body: string | null }

export const TERMS = "ab".repeat(32);
export const BERGTEX: FakeInvoice = { id: "AP-0001", payable: true, vendor: "Bergtex Textil GmbH", currency: "EUR", total: "1850.00", proposal: null };

export function fakePurser(o: FakePurserOptions = {}) {
  const asked: Asked[] = [];
  const invoices = (o.invoices ?? [structuredClone(BERGTEX)]).map((i) => structuredClone(i));
  const statuses = [...(o.statuses ?? ["PENDING_APPROVAL"])];
  let filed: FakeProposal | null = null;
  const json = (body: unknown, status = 200) => Response.json(body, { status });
  const fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    const url = new URL(input);
    const method = init?.method ?? "GET";
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    asked.push({ method, path: url.pathname, query: url.search, headers, body: typeof init?.body === "string" ? init.body : null });
    const p = url.pathname;
    if (/^\/v1\/engine\/proposals\/[^/]+\/(approve|release|pay|retry|cancel)$/.test(p)) return json({ error: "a key never approves: approving is a signed-in CFO's passkey over the exact terms", code: "forbidden" }, 403);
    if (method === "GET" && p === "/v1/me") return json({ tenant: { id: "t_fake" }, kind: o.me?.kind ?? "key", scopes: o.me?.scopes ?? ["read", "propose"], role: null });
    if (method === "GET" && p === "/v1/engine/invoices") return json({ items: invoices });
    const pay = /^\/v1\/engine\/invoices\/([^/]+)\/pay$/.exec(p);
    if (method === "POST" && pay) {
      if (o.propose?.refuse) return json({ error: o.propose.refuse, code: "conflict" }, 409);
      const inv = invoices.find((i) => i.id === decodeURIComponent(pay[1]!));
      if (!inv) return json({ error: "no invoice", code: "not_found" }, 404);
      filed = { id: "P-0001", kind: "invoice_payment", status: o.propose?.alone ? "EXECUTED" : "PENDING_APPROVAL", terms_sha256: TERMS };
      inv.proposal = filed;
      return json({ proposal: filed, ...(o.propose?.alone ? { alone: { limit: "2000.00", by: "policy", why: "within the CFO's limit" }, settled: {} } : {}) });
    }
    const one = /^\/v1\/engine\/proposals\/([^/]+)$/.exec(p);
    if (method === "GET" && one) {
      const known = filed ?? invoices.map((i) => i.proposal).find((x) => x?.id === decodeURIComponent(one[1]!)) ?? null;
      if (!known) return json({ error: "no proposal", code: "not_found" }, 404);
      const status = statuses.length > 1 ? statuses.shift()! : statuses[0]!;
      return json({ proposal: { ...known, status } });
    }
    return json({ error: "no such route", code: "not_found" }, 404);
  };
  return { fetch, asked, invoices };
}

/** Whether any request asked to approve, release, pay, retry or cancel a proposal: what the guard must never do. */
export const askedToApprove = (asked: Asked[]): Asked[] => asked.filter((a) => /\/proposals\/[^/]+\/(approve|release|pay|retry|cancel)$|approv/i.test(a.path));
