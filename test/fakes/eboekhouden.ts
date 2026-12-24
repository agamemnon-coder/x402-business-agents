// A stand-in e-Boekhouden.nl administration. No network: it answers through RecordingTransport. Every request body and
// every answer it gives is checked against e-Boekhouden.nl's own OpenAPI shapes (test/fixtures/eboekhouden/
// openapi-subset.json), so a field either side made up fails the test. What the file leaves open is this stand-in's own
// reading, not proof: a payment's row, the sign of a journal row, how the VAT is rounded. Test data only.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ErpError, RecordingTransport, type HttpRequest, type HttpResponse } from "../../src/erp/connector.js";
import { schemaErrors } from "./moneybird.js";

type Json = Record<string, unknown>;
export const EB_SPEC = JSON.parse(readFileSync(resolve(import.meta.dirname, "../fixtures/eboekhouden/openapi-subset.json"), "utf8")) as {
  _source: { url: string; version: string; read: string };
  requests: Record<string, { schema: Json }>;
  answers: Record<string, Json>;
};

/** The file's schemas with unknown fields refused, the 1 of its example read as its enum's "1", and maxLength checked. */
function errors(schema: Json, v: unknown, at = "$"): string[] {
  const s: Json = schema;
  const own = schemaErrors({ ...s, properties: undefined, items: undefined, additionalProperties: undefined }, v, at).filter(() => !(typeof v === "number" && (schema.enum as unknown[] | undefined)?.includes(String(v))));
  if (typeof v === "string" && typeof s.maxLength === "number" && v.length > s.maxLength) own.push(`${at}: longer than ${s.maxLength}`);
  if (Array.isArray(v)) for (const [i, x] of v.entries()) own.push(...errors(s.items as Json, x, `${at}[${i}]`));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) {
    const p = (s.properties as Record<string, Json> | undefined)?.[k];
    own.push(...(p ? errors(p, x, `${at}.${k}`) : [`${at}.${k}: not a field e-Boekhouden.nl knows`]));
  }
  return own;
}

export interface FakeRelation { id: number; type: string; code: string; name: string; vatNumber?: string; iban?: string; bic?: string; emailAddress?: string }
interface Row { ledgerId?: number; vatCode: string; amount: number; description?: string; invoiceNumber?: string; relationId?: number; costCenterId?: number }
export interface FakeMutation { id: number; type: number; date: string; description?: string; termOfPayment?: number; ledgerId: number; relationId?: number; inExVat?: string; invoiceNumber?: string; rows: Row[]; vat?: { vatCode: string; amount: number }[] }

export const EB_LEDGERS = [
  { id: 101, code: "6200", description: "Inkopen", category: "VW" },
  { id: 102, code: "6900", description: "Overige kosten", category: "VW" },
  { id: 103, code: "6800", description: "Bankkosten", category: "VW" },
  { id: 104, code: "1200", description: "Airwallex EUR", category: "FIN" },
  { id: 105, code: "1600", description: "Crediteuren", category: "CRED" },
];
const PERCENT: Record<string, number> = { HOOG_INK_21: 21, LAAG_INK_9: 9 };
const euros = (cents: number) => Number((cents / 100).toFixed(2));
const cents = (n: number) => Math.round(n * 100);

export class FakeEboekhouden {
  readonly apiToken = "test-api-token";
  readonly relations = new Map<number, FakeRelation>();
  readonly mutations = new Map<number, FakeMutation>();
  /** Requests refused as e-Boekhouden.nl would, with why. */
  readonly refused: string[] = [];
  ledgers = EB_LEDGERS;
  sessions = 0;
  /** VAT the package works out differently, in cents. */
  vatOff = 0;
  private next = 7000;
  private readonly plans: { when: (r: HttpRequest) => boolean; answer: HttpResponse | "drop-after-doing" }[] = [];
  readonly transport = new RecordingTransport((req) => {
    const i = this.plans.findIndex((p) => p.when(req));
    const plan = i >= 0 ? this.plans.splice(i, 1)[0]! : null;
    if (plan && plan.answer !== "drop-after-doing") return plan.answer;
    const res = this.answer(req);
    if (plan) throw new ErpError("network", "connection lost after sending", { retryable: true });
    return res;
  });

  once(when: (r: HttpRequest) => boolean, answer: HttpResponse | "drop-after-doing") { this.plans.push({ when, answer }); }
  writes() { return this.transport.sent.filter((r) => r.method === "POST" && !r.url.endsWith("/session")).map((r) => ({ path: new URL(r.url).pathname, body: JSON.parse(r.body as string) as Json })); }
  relation(r: Omit<FakeRelation, "id" | "type" | "code"> & { code?: string }) { const id = this.next++; this.relations.set(id, { id, type: "B", code: r.code ?? String(id), ...r }); return id; }
  bill(b: { relationId: number; number: string; date?: string; term?: number; net: number; vatCode?: string }) {
    return this.book({ type: 1, date: b.date ?? "2026-11-02", ledgerId: 105, relationId: b.relationId, invoiceNumber: b.number, termOfPayment: b.term ?? 30, inExVat: "EX", rows: [{ ledgerId: 101, vatCode: b.vatCode ?? "HOOG_INK_21", amount: euros(b.net) }] });
  }

  private error(status: number, code: string, title: string): HttpResponse {
    this.refused.push(`${code} ${title}`);
    return { status, headers: {}, body: JSON.stringify({ type: status === 400 ? "validation" : "security", code, title, status }) };
  }
  private ok(endpoint: string, body: unknown, status = 200): HttpResponse {
    const s = EB_SPEC.answers[endpoint];
    const wrong = s ? errors(s, body) : [];
    if (wrong.length) throw new Error(`the stand-in's own answer to ${endpoint} is not in the documented shape: ${wrong.join("; ")}`);
    return { status, headers: {}, body: JSON.stringify(body) };
  }

  book(m: Omit<FakeMutation, "id">): number {
    const id = this.next++;
    const byCode = new Map<string, number>();
    for (const r of m.rows) byCode.set(r.vatCode, (byCode.get(r.vatCode) ?? 0) + Math.round((cents(r.amount) * (PERCENT[r.vatCode] ?? 0)) / 100));
    this.mutations.set(id, { id, ...m, ...(m.type === 1 ? { vat: [...byCode].map(([vatCode, c], i) => ({ vatCode, amount: euros(c + (i === 0 ? this.vatOff : 0)) })) } : {}) });
    return id;
  }
  outstanding() {
    return [...this.mutations.values()].filter((m) => m.type === 1).map((m) => {
      const total = m.rows.reduce((s, r) => s + cents(r.amount), 0) + (m.vat ?? []).reduce((s, v) => s + cents(v.amount), 0);
      const paid = [...this.mutations.values()].filter((p) => p.type === 4 && p.relationId === m.relationId).flatMap((p) => p.rows).filter((r) => r.invoiceNumber === m.invoiceNumber).reduce((s, r) => s + cents(r.amount), 0);
      return { date: m.date, mutationId: m.id, invoiceNumber: m.invoiceNumber!, relationId: m.relationId!, relationCode: this.relations.get(m.relationId!)?.code ?? "", company: this.relations.get(m.relationId!)?.name ?? "", totalAmount: euros(total), paidAmount: euros(paid), outstandingAmount: euros(total - paid) };
    }).filter((o) => o.outstandingAmount !== 0);
  }

  private answer(req: HttpRequest): HttpResponse {
    const u = new URL(req.url);
    const q = u.searchParams;
    const paged = <T>(xs: T[]) => { const o = Number(q.get("offset") ?? 0); const items = xs.slice(o, o + Number(q.get("limit") ?? 100)); return { items, count: items.length }; };
    const body = req.body ? (JSON.parse(req.body as string) as Json) : null;
    if (body) {
      const wrong = errors(EB_SPEC.requests[`POST ${u.pathname}`]!.schema, body);
      if (wrong.length) return this.error(400, "SCHEMA", wrong.join("; "));
    }
    if (u.pathname === "/v1/session") {
      if (body!.accessToken !== this.apiToken) return this.error(400, "API_SESSION_005", "Access token is invalid.");
      return { status: 200, headers: {}, body: JSON.stringify({ token: `session-${++this.sessions}`, expiresIn: 3600 }) };
    }
    if (req.headers.authorization !== `Bearer session-${this.sessions}`) return this.error(401, "SECURITY_010", "Not authenticated. Check your Authorization header.");
    const id = Number(u.pathname.split("/").pop());
    if (u.pathname === "/v1/ledger") return this.ok("GET /v1/ledger", paged(this.ledgers));
    if (u.pathname === "/v1/mutation/invoice/outstanding") return this.ok("GET /v1/mutation/invoice/outstanding", paged(this.outstanding().filter((o) => !q.get("invoiceNumber") || o.invoiceNumber === q.get("invoiceNumber"))));
    if (u.pathname === "/v1/relation" && req.method === "GET") return this.ok("GET /v1/relation", paged([...this.relations.values()].filter((r) => !q.get("code") || r.code === q.get("code")).map(({ id: i, type, code }) => ({ id: i, type, code }))));
    if (u.pathname.startsWith("/v1/relation/")) { const r = this.relations.get(id); return r ? this.ok("GET /v1/relation/{id}", r) : this.error(404, "NOT_FOUND", "Not found."); }
    if (u.pathname === "/v1/mutation" && req.method === "GET") {
      const rows = [...this.mutations.values()].filter((m) => (!q.get("type") || m.type === Number(q.get("type"))) && (!q.get("description") || m.description === q.get("description")));
      return this.ok("GET /v1/mutation", paged(rows.map((m) => ({ id: m.id, type: m.type, date: m.date, ledgerId: m.ledgerId, amount: euros(m.rows.reduce((s, r) => s + cents(r.amount), 0)) }))));
    }
    if (u.pathname.startsWith("/v1/mutation/")) { const m = this.mutations.get(id); return m ? this.ok("GET /v1/mutation/{id}", m) : this.error(404, "NOT_FOUND", "Not found."); }
    if (u.pathname === "/v1/relation") {
      const r = body as unknown as FakeRelation;
      if ([...this.relations.values()].some((x) => x.code === r.code)) return this.error(400, "REL_049", "Code already exists.");
      return this.ok("", { id: this.relation(r), code: r.code }, 201);
    }
    const m = body as unknown as Omit<FakeMutation, "id">;
    const type = Number(m.type);
    if (type === 1 && [...this.mutations.values()].some((x) => x.type === 1 && x.relationId === m.relationId && x.invoiceNumber === m.invoiceNumber)) return this.error(400, "MUT_020", "Invoice number already exists for this relation.");
    if (type === 4 && !m.rows.every((r) => this.outstanding().some((o) => o.invoiceNumber === r.invoiceNumber && o.relationId === m.relationId))) return this.error(400, "MUT_115", "Invoice not found.");
    if (m.rows.some((r) => type !== 4 && !this.ledgers.some((l) => l.id === r.ledgerId))) return this.error(400, "MUT_104", "Unknown ledger for row.");
    return this.ok("", { id: this.book({ ...m, type }) }, 201);
  }
}
