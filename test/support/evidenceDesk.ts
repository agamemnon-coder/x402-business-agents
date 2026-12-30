// The ledger that only grows (cloud/node-host/azure/evidence.ts) on a test cloud, with a company's books made up here: only what
// the part asks an engine. The whole of it over a real engine is in test/azure-evidence-walk.test.ts.
import { evidence, evidenceTables, type EvidenceDeps } from "../../cloud/node-host/azure/evidence.js";
import { ROUTES } from "../../cloud/src/app.js";
import { DOSSIER_FORMAT, paymentOfTerms, type PaymentDossier } from "../../src/dossier/dossier.js";
import { canonicalTerms, sha256Hex, TERMS_SCHEMA, type Terms } from "../../src/lib/terms.js";
import type { TestCloud, TestTenant } from "./cloud.js";
import type { FakeLedger } from "./fakeLedger.js";
import { noToken } from "./fakeLedger.js";

const h = (s: string) => sha256Hex(s);
const VENDOR = "Bergtex Textil GmbH", AMOUNT = "1850.00", ACCOUNT = "DE89 3704 0044 0532 0130 00";
/** What a dossier says that must never leave: a name, an amount, an account number, who signed. None of them can stand in a hash or in base64 by chance. */
export const PRIVATE_WORDS = [VENDOR, "Bergtex", AMOUNT, ACCOUNT, "DE89 3704", "Olivia"];

export interface Change { status?: string; signs?: boolean; by?: PaymentDossier["signature"]["by"]; signedIn?: string | null; amount?: string; doc?: string | null; transfer?: string; paid?: string; paidIn?: string; signature?: string; kind?: string; wrongHash?: boolean; passkey?: boolean; more?: readonly { status?: string; amount?: string; currency?: string }[] }
/** One paid payment's dossier, as src/dossier/dossier.ts gives it, as far as it is read. */
export function dossierOf(id: string, o: Change = {}): PaymentDossier {
  const terms = { schema: TERMS_SCHEMA, kind: o.kind ?? "supplier_payment", proposal_id: id, expires_at: "2026-11-09T10:00:00Z", amount: o.amount ?? AMOUNT, currency: "EUR", beneficiary_name: VENDOR, account: ACCOUNT, transfer_request_id: `req-${id}` };
  const sha = h(canonicalTerms(terms as unknown as Terms));
  return {
    format: DOSSIER_FORMAT, payment: { proposal_id: id, kind: terms.kind, ...paymentOfTerms(terms.kind, terms) }, terms: { terms, sha256: o.wrongHash ? h("other") : sha },
    approvals: [{ decision: "APPROVED", approver: "Olivia", passkeys: o.passkey === false ? [] : [{ credential_id: "cred-1", label: "Olivia", outcome: "APPROVED", receipt: { credential_id: "cred-1", terms_sha256: sha, assertion: { authenticatorData: "a", clientDataJSON: "c", signature: o.signature ?? `sig-${id}` } } }] }],
    signature: { verifies: o.signs ?? true, by: o.by ?? "passkey", signed_in: o.signedIn ?? null },
    checks: { invoices: o.doc === null ? [] : [{ doc_sha256: h(o.doc ?? `file of ${id}`) }] },
    rail: { transfers: [{ transfer_id: o.transfer ?? `tr-${id}`, request_id: `req-${id}`, status: o.status ?? "PAID", amount: o.paid ?? terms.amount, currency: o.paidIn ?? "EUR" }, ...(o.more ?? []).map((m, i) => ({ transfer_id: `tr-more-${i}`, request_id: `req-more-${i}`, status: m.status ?? "PAID", amount: m.amount ?? terms.amount, currency: m.currency ?? "EUR" }))] },
  } as unknown as PaymentDossier;
}

/** The books of every company in the test: dossiers by invoice and by proposal, and the audit log's rows as their hashes. */
export class Books {
  dossiers = new Map<string, PaymentDossier>();
  log = new Map<string, string[]>();
  asked: string[] = [];
  down = false;
  engine: EvidenceDeps["engine"] = (t) => {
    const up = (what: string) => { this.asked.push(`${t} ${what}`); if (this.down) throw new Error("the engine does not answer"); };
    const rows = () => this.log.get(t) ?? [];
    return {
      dossier: async (id) => { up(`dossier ${id}`); return this.dossiers.get(`${t} ${id}`) ?? null; },
      proofOutline: async () => { up("outline"); return { ok: true, outline: { first_seq: 1, rows: 0, before_head: "", head: "", log_rows: rows().length, log_head: rows().at(-1) ?? "0".repeat(64), payments: [] } }; },
      // The next row links to the one before: here that is asked of the list itself.
      proofRows: async (a) => { up("rows"); return rows()[a.from.seq - 1] === a.from.head ? { ok: true, rows: [], rules: [], held: [] } : { ok: false, reason: "prev_hash does not match the previous row" }; },
    };
  };
}

export async function withEvidence(c: TestCloud, ledger: Pick<FakeLedger, "name" | "fetch">, books: Books, more: Partial<EvidenceDeps> = {}) {
  await evidenceTables(c.env.sql);
  // As cloud/src/edge/schema.ts makes it on a company's first write to its engine.
  await c.env.sql.run("CREATE TABLE IF NOT EXISTS engine_companies (tenant_id TEXT PRIMARY KEY, first_at TEXT NOT NULL)");
  const it = evidence({ settings: { ledger: ledger.name, identity: "00000000-0000-4000-8000-000000000001" }, sql: c.env.sql, token: noToken(), engine: books.engine, fetch: ledger.fetch, now: () => c.clock.now, pause: async () => undefined, ...more });
  ROUTES.push(...it.routes);
  return { ...it, off: () => { ROUTES.splice(ROUTES.length - it.routes.length, it.routes.length); } };
}

/** An invoice of the company with this status, and the payment behind it. */
export async function invoice(c: TestCloud, books: Books, t: TestTenant, n: number, o: Change & { invoice?: string } = {}): Promise<{ id: string; proposal: string }> {
  const id = `AP-${1000 + n}`, proposal = `P-${1000 + n}`, d = dossierOf(proposal, o), at = `2026-11-08T11:00:${String(n % 60).padStart(2, "0")}.000Z`;
  for (const k of [id, proposal]) books.dossiers.set(`${t.id} ${k}`, d);
  await c.env.sql.run("INSERT OR IGNORE INTO engine_companies (tenant_id, first_at) VALUES (?, '2026-11-01')", [t.id]);
  await c.env.sql.run("INSERT OR REPLACE INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, ?, '2026-11-16', 'EUR', ?, ?, 'x', ?, ?, 1, '{}', 'x')", [t.id, id, VENDOR, `BTX-${n}`, AMOUNT, o.invoice ?? "paid", at, at]);
  return { id, proposal };
}
