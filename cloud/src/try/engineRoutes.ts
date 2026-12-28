// The hands-on demo's engine routes: one block of the route table (cloud/src/app.ts ROUTES), behind the cloud's own
// gates like the engine's block (cloud/src/engine/routes.ts): the caller's own company, its scope, the same-origin
// check on writes, and for a visitor's test company the try-only list (./gate.ts). 404 while no engine is wired.
//   GET  /v1/engine/samples         the sample invoices, in the tray's order
//   POST /v1/engine/samples/{key}   a sample through the inbox
//   GET  /v1/engine/suppliers       the suppliers the seed put on file (test IBANs)
//   POST /v1/engine/compose         "write your own" (a test company only)
//   GET  /v1/engine/proposals/{id}/terms   the signed terms, their canonical text and hash
//   POST /v1/engine/proposals/{id}/pay     the one pay route: the visitor's terms with the visitor's own signature (a test company only)
//   GET  /v1/engine/export          the company in the product's sync format, as a file (pretty JSON, a readme first)
//   GET  /v1/engine/export.pdf      the same records as an A4 PDF a person reads (14 Nov, owner)
// Only the engine's interface is imported (types): nothing of the engine reaches the Worker's bundle through this file.
import { cappedText } from "../../../src/lib/cappedBody.js";
import { z } from "zod";
import { AuthError, bump, ownAccountGate } from "../auth.js";
import { randomToken } from "../crypto.js";
import type { Sql } from "../store.js";
import { BadRequest } from "../read.js";
import { inboxRefusal } from "../engine/inboxRefusal.js";
import type { EngineApi } from "../engine/api.js";
import type { EngineCtx, EngineKit, EngineRoute } from "../engine/routes.js";
import { tallyFiled, tallyPay } from "./counter.js";
import { noteReader } from "./metrics.js";
import { stageFiled, stagePay } from "./stage.js";
import { normaliseAmount } from "./amount.js";
import { isTryTenant, TryRefused } from "./start.js";
import { notePilotPay } from "./pilotFive.js";

/** What these routes need of the request's context beyond the engine's: the cloud's database and the request's time. */
export interface TryEngineCtx extends EngineCtx { env: EngineCtx["env"] & { sql: Sql }; now: Date }

/** Per test company, over its whole life: pay attempts and exports. */
export const PAYS_PER_COMPANY = 30;
export const EXPORTS_PER_COMPANY = 5;
/**
 * The JSON download's first field (14 Nov, owner: the one-line file was "ugly and poor"): what the file is, in a few
 * plain sentences, so a developer who opens it knows how to read it. The file is printed with a 2-space indent.
 */
export const EXPORT_README = "Purser's sync format, purser.cloud-sync/v1: this test company's records as a runner's push would send them to an empty Purser Cloud. "
  + "'company' names it and 'made_at' is when this file was made (UTC). 'batches' holds, in order, the documents (each invoice's file in base64, with its SHA-256), "
  + "then the suppliers, invoices, payments, transactions, the ledger's entries and the audit log; each ledger entry and each audit row is chained to the one before it by its hash. "
  + "Each audit row also names, as a fingerprint inside its hash, the company it was written for: another company's Purser Cloud takes the rest and refuses those rows. "
  + "Test company: made-up data, test money, a simulated bank; nothing real moved. The same records as a PDF a person reads: GET /v1/engine/export.pdf.";
/** 16 KB since 4 Dec: room for both signatures of a company with a post-quantum leg (an ML-DSA-87 leg alone is about 6.6 KB). */
export const PAY_BODY_MAX_BYTES = 16_000;
/** Room for a post-quantum passkey's assertion (4 Dec): an ML-DSA-87 signature alone is 6170 base64url characters. */
export const CREDENTIAL_MAX_BYTES = 7_168;
export const EXPORT_MAX_BYTES = 5_000_000;

/** One more of something a test company may do only so often in its life; past the limit, a 429 a person can read. */
async function countFor(c: TryEngineCtx, what: string, max: number, sentence: string): Promise<void> {
  const tenant = c.caller!.tenantId;
  const row = await c.env.sql.first<{ created_at: string }>("SELECT created_at FROM try_companies WHERE tenant_id = ?", [tenant]);
  const born = Math.floor(Date.parse(row?.created_at ?? c.now.toISOString()) / 1000);
  if ((await bump(c.env.sql, `${what}:${tenant}`, born, 1)) > max) throw new TryRefused(429, "limit", sentence);
}

/** The Airwallex sandbox calls written for a proposal since a moment (the rail's ledger, C9); 0 while it does not exist. */
async function sandboxCalls(sql: Sql, tenant: string, proposalId: string, since: string): Promise<number> {
  try {
    return Number((await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM try_rail_calls WHERE tenant_id = ? AND proposal_id = ? AND at >= ?", [tenant, proposalId, since]))?.n ?? 0);
  } catch { return 0; }
}

/** What the inbox refuses (not a PDF, too large, the company's document cap, the malware scan) is said as such, never a 500. */
async function filed<T>(run: () => Promise<T>): Promise<T> {
  try { return await run(); } catch (x) { throw inboxRefusal(x) ?? x; }
}

/** The counter's tallies and who read the invoice (./counter.ts, ./metrics.ts); neither ever fails the request. */
async function counted(c: TryEngineCtx, out: Awaited<ReturnType<EngineApi["compose"]>> | null): Promise<void> {
  await tallyFiled(c.env.sql, out, c.now);
  if (out && !("refused" in out)) await noteReader(c.env.sql, out.invoice?.read_by, c.now);
  if (out && !("refused" in out)) await stageFiled(c.env.sql, c.caller!.tenantId, out.invoice?.read_by, c.now);
}

const field = (max: number) => z.string().max(max);
const Compose = z.object({ supplier_key: field(40), invoice_no: field(64), amount: field(32), issue_date: field(32), due_date: field(32), iban: field(64),
  payee_name: z.string().max(120).optional(), currency: z.string().max(8).optional(), note: z.string().max(400).optional() }).strict();

/** The invoices the page showed beside the held one: only these pairs are cleared (src/ap/inbox.ts clearPossibleDuplicate). */
const Clear = z.object({ twins: z.array(field(40)).min(1).max(500) }).strict();

/** This block's routes, by method and path (the engine's own block is cloud/src/engine/routes.ts). */
export const TRY_ENGINE_ROUTES = ["GET /v1/engine/samples", "POST /v1/engine/samples/{key}", "GET /v1/engine/suppliers", "POST /v1/engine/compose",
  "GET /v1/engine/proposals/{id}/terms", "POST /v1/engine/proposals/{id}/pay", "POST /v1/engine/proposals/{id}/payout/simulate", "GET /v1/engine/export", "GET /v1/engine/export.pdf",
  "POST /v1/engine/invoices/{id}/clear", "POST /v1/engine/invoices/{id}/reject"] as const;

const Pay = z.object({ terms: z.record(z.string(), z.unknown()), credential: z.record(z.string(), z.unknown()), pq: z.record(z.string(), z.unknown()).optional() }).strict();

export function tryEngineRoutes<C extends TryEngineCtx>(kit: Omit<EngineKit<C>, "legalHold">): EngineRoute<C>[] {
  const { json, err } = kit;
  const on = (run: (c: C, engine: EngineApi) => Promise<Response>) => async (c: C): Promise<Response> => {
    const engine = c.env.engine?.(c.caller!.tenantId);
    return engine ? run(c, engine) : err(404, "the engine is not switched on for this cloud");
  };
  return [
    { method: "GET", path: "/v1/engine/samples", summary: "The hands-on demo's sample invoices, in the tray's order: { items: [{ key, title, filename }] }. Each title says what you do, never what the engine will answer. Test invoices (fake).", need: "read", run: on(async (_c, e) => json(200, { items: await e.samples() })) },
    { method: "POST", path: "/v1/engine/samples/{key}", summary: "Send a sample invoice to the engine's inbox, as an upload of its PDF: answers as POST /v1/engine/documents ({ kind, sha256, invoice }); 404 for a key that is not a sample; 400 in the engine's words when it is refused (a test company's limit of 8 documents).", need: "admin", run: on(async (c, e) => {
      const out = await filed(() => e.uploadSample(c.params[0]!));
      await counted(c, out);
      return out ? json(200, out) : err(404, "no such sample");
    }) },
    { method: "POST", path: "/v1/engine/invoices/{id}/clear", summary: "Sandbox override of a hold (a test company of the hands-on demo only): a possible duplicate by the same total is cleared with the inbox's own person's path: { twins } names the invoices the page showed beside it (each finding's twin_of), one clearing answers for all of them, kept per pair and in the audit log, and a pair not named stays held; then it is checked again; nothing is paid before the passkey signs the exact terms. In production a second person would review it. Answers { invoice }; 400 without { twins }; 409 with the engine's reason when it does not wait on one of them, or for any other hold (a number match, an exact duplicate, new bank details, a new supplier: those can only be rejected).", need: "admin", run: on(async (c, e) => {
      if (!c.caller!.tenantId.startsWith("t_try_")) return err(404, "only a test company of the hands-on demo");
      if (!(await e.invoice(c.params[0]!))) return err(404, "no invoice");
      const b = await kit.body(c, Clear, 32_000);
      const out = await e.clearHold(c.params[0]!, b.twins);
      return out.ok ? json(200, { invoice: out.invoice }) : err(409, out.reason);
    }) },
    { method: "POST", path: "/v1/engine/invoices/{id}/reject", summary: "Reject a held invoice (a test company of the hands-on demo only): the inbox's own rejection, its reason kept; nothing is paid. Answers { invoice }; 409 with the engine's reason when it cannot be rejected (paid, or waiting for the passkey).", need: "approve", run: on(async (c, e) => {
      if (!c.caller!.tenantId.startsWith("t_try_")) return err(404, "only a test company of the hands-on demo");
      if (!(await e.invoice(c.params[0]!))) return err(404, "no invoice");
      // Optional: { credential }, the demo passkey over the challenge a first press answered with (code passkey_needed),
      // when another supplier's invoice names this one as a possible copy (round 7).
      const raw = await cappedText(c.req, 16_000);
      if (raw === null) return err(413, "the body is too large");
      let credential: unknown;
      try { credential = raw.trim() ? (JSON.parse(raw) as { credential?: unknown }).credential : undefined; } catch { return err(400, "the body is not JSON"); }
      const out = await e.rejectHold(c.params[0]!, credential);
      if (!out.ok && out.code === "passkey_needed") return json(409, { error: out.reason, code: out.code, challenge: out.challenge });
      return out.ok ? json(200, { invoice: out.invoice }) : err(409, out.reason);
    }) },
    { method: "GET", path: "/v1/engine/suppliers", summary: "The suppliers the company has on file, as the engine's seed recorded them: { items: [{ key, name, iban, bic }] }. Their IBANs are published test IBANs, not anyone's account.", need: "read", run: on(async (_c, e) => json(200, { items: await e.suppliers() })) },
    { method: "POST", path: "/v1/engine/compose", summary: "Write your own invoice (a test company of the hands-on demo only): { supplier_key, invoice_no, amount (100.00 to 5000.00; written as people write it, such as 1850.00, 1.850,00 or 1k, read as two decimals), issue_date, due_date (YYYY-MM-DD, within 60 days of today), iban (mod 97), and optionally payee_name (the payee's name as printed; the supplier's on file without it), currency (EUR or USD; EUR without it) and note (one line of at most 240 characters, printed as typed) }. It is written in the sample's layout (an enterprise invoice, src/engine/invoicePdf.ts), rendered to a PDF inside the engine and filed through its inbox: answers as POST /v1/engine/documents; a refused field is 400 { code, message, field }.", need: "admin", run: on(async (c, e) => {
      if (!isTryTenant(c.caller!.tenantId)) throw new AuthError(403, "only a test company of the hands-on demo writes its own invoice here");
      const b = await kit.body(c, Compose, 4_000);
      // The amount as people write it (10k, 1.850,00, € 10.000,00), read as the page reads it (./amount.ts), so a page
      // cached before the page read it works too; what cannot be read goes on as sent, to the engine's strict check.
      const amount = normaliseAmount(b.amount);
      const out = await filed(() => e.compose(amount === null ? b : { ...b, amount }));
      await counted(c, out);
      if ("refused" in out) return json(400, { error: out.refused.message, code: `invalid_${out.refused.field}`, message: out.refused.message, field: out.refused.field });
      return json(200, out);
    }) },
    { method: "GET", path: "/v1/engine/proposals/{id}/terms", summary: "A proposal's exact terms as the passkey signs them: { proposal_id, status, terms, canonical (the canonical JSON), terms_sha256 (its SHA-256, the signature's challenge), approved (whether an approval is stored), expires_at }; for a signed-in person who may approve also payee_on_file, one answer for each payment, never part of what is signed: { state (match, differs, none), account (the supplier's whole account number on file, only when it is the account in the terms) }; 404 for a proposal the company's engine does not hold. A payment from the company's own bank: only someone who may approve, or an admin, since its terms hold the company's full account number.", need: "read", run: on(async (c, e) => {
      const t = await e.terms(c.params[0]!);
      if (t) ownAccountGate(c.caller!, String(t.terms.kind));
      if (!t) return err(404, "no proposal");
      // The payee's whole account number on file, beside the terms and never in them: only for a signed-in person who may
      // sign (never a key, nor a sign-in that reads only). Without it the page says it could not be read; it stops no one.
      const who = c.caller!, signs = who.kind === "session" && !!who.user && !who.via && who.scopes.has("approve");
      const file = signs ? await e.payeeOnFile(c.params[0]!).catch(() => null) : null;
      return json(200, file ? { ...t, payee_on_file: file } : t);
    }) },
    { method: "POST", path: "/v1/engine/proposals/{id}/pay", summary: "Pay with your signature (a test company of the hands-on demo only; at most 16 KB, 30 a company): { terms, credential, pq? } with the terms to pay (only amount, currency, beneficiary_name, iban_last4, bic and invoice_no may differ from the signed ones) and the passkey's signature this browser made at the approval. Two layers answer, always both: the product's verifier on that signature over the sent terms, and the executor's own gate asked with the sent terms (inside a transaction that is always rolled back). Only when both say yes is the held payment run, from the stored terms, on the simulated bank (test money). Answers { outcome (paid, refused, paid_once, not_signed, expired, failed), layers, signed_sha256, sent_sha256, changed, transfers_before, transfers_after, sandbox_calls, settled, request_id, airwallex_payout? (when paid: the Airwallex sandbox transfer of the signed payment, or why the simulated bank alone paid) }; 400 when the terms' shape does not fit.", need: "approve", run: on(async (c, e) => {
      if (!isTryTenant(c.caller!.tenantId)) throw new AuthError(403, "only a test company of the hands-on demo pays through this route; approve pays at once elsewhere");
      const since = c.now.toISOString();
      const b = await kit.body(c, Pay, PAY_BODY_MAX_BYTES);
      if (JSON.stringify(b.credential).length > CREDENTIAL_MAX_BYTES) throw new BadRequest(`the credential is larger than ${CREDENTIAL_MAX_BYTES} bytes`);
      if (!(await e.proposal(c.params[0]!))) return err(404, "no proposal");
      await countFor(c, "trypay", PAYS_PER_COMPANY, `This test company has tried to pay ${PAYS_PER_COMPANY} times, its limit. Start a new one to try again.`);
      if (b.pq !== undefined && JSON.stringify(b.pq).length > CREDENTIAL_MAX_BYTES) throw new BadRequest(`the post-quantum signature is larger than ${CREDENTIAL_MAX_BYTES} bytes`);
      const out = await e.paySigned(c.params[0]!, b.terms, b.credential, b.pq);
      await tallyPay(c.env.sql, out, c.now);
      await stagePay(c.env.sql, c.caller!.tenantId, b.terms, out, c.now);
      // The trial's report (./pilotFive.ts): its test copy's first refused change, and its signed payment.
      await notePilotPay(c.env.sql, c.caller!.tenantId, c.params[0]!, out, c.now, b.pq !== undefined, async () => ({ signed: (await e.terms(c.params[0]!))?.terms.amount, sent: b.terms.amount }));
      if (!out) return err(404, "no proposal");
      if ("bad" in out) return json(400, { error: out.bad, code: "bad_terms", message: out.bad });
      return json(200, { ...out, sandbox_calls: await sandboxCalls(c.env.sql, c.caller!.tenantId, c.params[0]!, since), request_id: `req_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}` });
    }) },
    { method: "POST", path: "/v1/engine/proposals/{id}/payout/simulate", summary: "Sandbox: move to PAID (a test company of the hands-on demo only): the Airwallex sandbox transfer of this paid proposal moved by the sandbox's own simulation to SENT, then PAID; no money anywhere. Answers { ok, note (the transfer's id and status), reason? (in_approval: it waits for a person in Airwallex; switched_off; no_transfer; ...) }.", need: "admin", run: on(async (c, e) => {
      if (!isTryTenant(c.caller!.tenantId)) throw new AuthError(403, "only a test company of the hands-on demo moves a sandbox transfer");
      return json(200, await e.payoutSimulate(c.params[0]!));
    }) },
    { method: "GET", path: "/v1/engine/export", summary: "Download the company in the product's sync format (purser.cloud-sync/v1): { format, company, made_at, batches }, the batches a runner's push sends (the invoices with their documents, payments, transactions, the ledger and the audit log), as a file. No archive files. At most 5 MB; a test company may download it 5 times.", need: "read", run: on(async (c, e) => {
      if (isTryTenant(c.caller!.tenantId)) await countFor(c, "tryexport", EXPORTS_PER_COMPANY, `This test company was downloaded ${EXPORTS_PER_COMPANY} times, its limit.`);
      const text = `${JSON.stringify({ readme: EXPORT_README, ...(await e.exportBatch()) }, null, 2)}\n`;
      if (new TextEncoder().encode(text).byteLength > EXPORT_MAX_BYTES) return err(413, `the company's export is larger than ${EXPORT_MAX_BYTES / 1_000_000} MB`);
      return new Response(text, { status: 200, headers: { "content-type": "application/json; charset=utf-8", "content-disposition": 'attachment; filename="purser-test-company.json"', "cache-control": "no-store", "x-content-type-options": "nosniff" } });
    }) },
    { method: "GET", path: "/v1/engine/export.pdf", summary: "Download the company's records as an A4 PDF a person reads: a cover with the totals, each invoice with its trail (read, checked, signed with the passkey, paid, booked), the journal, the audit log and the documents' and terms' fingerprints, built from the same records as /v1/engine/export. A test company may download it 5 times.", need: "read", run: on(async (c, e) => {
      if (isTryTenant(c.caller!.tenantId)) await countFor(c, "tryexportpdf", EXPORTS_PER_COMPANY, `This test company's records were downloaded as a PDF ${EXPORTS_PER_COMPANY} times, its limit.`);
      const bytes = await e.exportPdf();
      if (bytes.byteLength > EXPORT_MAX_BYTES) return err(413, `the company's records are larger than ${EXPORT_MAX_BYTES / 1_000_000} MB`);
      return new Response(bytes.slice().buffer as ArrayBuffer, { status: 200, headers: { "content-type": "application/pdf", "content-disposition": 'attachment; filename="purser-test-company-records.pdf"', "cache-control": "no-store", "x-content-type-options": "nosniff" } });
    }) },
  ];
}
