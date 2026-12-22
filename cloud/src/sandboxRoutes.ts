// The pilot sandbox's own routes (10 Dec 2026; ./pilot.ts, docs/pilot/sandbox.md): generated invoices into the company's
// inbox, and the one-click reset. A block of the route table (./app.ts ROUTES), handed the table's helpers, behind the
// cloud's gates. The company is always the caller's own; every route answers 403 not_sandbox for any other company.
//
//   POST /v1/sandbox/generate  a scenario pack of generated invoices (src/sandbox/generator.ts), each rendered to its
//                              watermarked PDF and e-mail and filed by the engine through its inbox, as mail is; each
//                              counts against the monthly quota
//   POST /v1/sandbox/invoices  the console's manual form: a typed invoice (./sandboxSubmit.ts), test IBANs only, into the
//                              same inbox; one's own PDF goes to POST /v1/engine/documents as any upload
//   POST /v1/sandbox/copies    a practice copy of the company's own invoice, to try the signing with (src/lib/practiceCopy.ts)
//   POST /v1/sandbox/reset     an owner, signed in, with a fresh passkey assertion (../stepUp.ts ASSERTION_ROUTES):
//                              never a wipe (money-path review): refused while money is moving; otherwise the invoices
//                              not yet paid are archived and nothing that makes a bill pay once, or approves, is touched
import { z } from "zod";
import { AuthError, type Caller } from "./auth.js";
import type { EngineApi, UploadResult } from "./engine/api.js";
import { companyMode, PilotRefused, reserveIntake, type IntakeChannel } from "./pilot.js";
import { tellEveryOwner, type OwnerNoticeEnv } from "./ownerNotice.js";
import type { Blobs, Sql } from "./store.js";
import { PRACTICE_NOW_MAX_CENTS } from "../../src/config/practice.js";
import { PACKS, practicePack, type SandboxInvoice } from "../../src/sandbox/generator.js";
import { randomToken } from "./crypto.js";
import { SubmitInvoice, submittedInvoice } from "./sandboxSubmit.js";

export interface SandboxCtx {
  env: OwnerNoticeEnv & { sql: Sql; blobs: Blobs; engine?: (tenantId: string) => EngineApi; mailDomain?: string };
  req: Request;
  url: URL;
  now: Date;
  params: string[];
  caller: Caller | null;
}
export interface SandboxKit<C extends SandboxCtx> {
  json(status: number, body: unknown): Response;
  err(status: number, error: string): Response;
  body<T>(c: C, schema: z.ZodType<T>, maxBytes?: number): Promise<T>;
}
export interface SandboxRoute<C extends SandboxCtx> { method: "GET" | "POST"; path: string; summary: string; need: "read" | "admin" | "ap"; run: (c: C) => Promise<Response> }

/** The most invoices one request generates (a Worker request's time is short; generate again for more). */
export const GENERATE_MAX = 25;
const Generate = z.object({ pack: z.enum(PACKS), n: z.number().int().min(1).max(GENERATE_MAX), seed: z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/).optional() }).strict();
const Reset = z.object({ confirm: z.literal("RESET", { message: "send { confirm: \"RESET\" }: the sandbox's invoices not yet paid are archived" }) }).strict();

const Copy = z.object({ invoice_id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/) }).strict();

/** The caller's company, when it is a sandbox; anything else is refused (403 not_sandbox). */
export async function requireSandbox(sql: Sql, tenantId: string): Promise<void> {
  if (!(await companyMode(sql, tenantId))?.sandbox) throw new PilotRefused(403, "not_sandbox", "this is not a sandbox company: generated and test invoices are for a sandbox or pilot company only");
}

/** One invoice into the engine's inbox, counted against the quota first and given back when it was not filed as new. */
export async function intakeOne(c: { env: { sql: Sql; mailDomain?: string }; caller: Caller | null; now: Date }, engine: EngineApi, inv: SandboxInvoice, channel: IntakeChannel): Promise<UploadResult> {
  const give = await reserveIntake(c.env.sql, c.caller!.tenantId, channel, c.now);
  try {
    const out = await engine.fileSandbox(inv, inboxOf(c), undefined, channel === "generated");
    // Nothing new filed (the same file again, or an e-mail whose PDF was): not counted.
    if (out.kind === "duplicate_document" || !out.invoice) await give();
    return out;
  } catch (e) {
    await give().catch(() => undefined);
    throw e;
  }
}

/** The company's own address, when mail is routed to the cloud (the generated e-mails are to it). */
function inboxOf(c: { env: { mailDomain?: string } }): string | undefined {
  return c.env.mailDomain ? `ap@${c.env.mailDomain}` : undefined;
}

/** What a filed invoice is in the answer: its outcome, never the document. */
const filedView = (inv: SandboxInvoice, out: UploadResult) => ({
  key: inv.key, scenario: inv.scenario, fraud: inv.fraud, supplier: inv.supplier.name, kind: inv.supplier.kind ?? null, language: inv.supplier.lang, currency: inv.currency,
  doc: inv.doc, invoice_no: inv.invoiceNo, by_email: !!inv.email, expected: inv.expect, filed: out.kind,
  invoice: out.invoice ? { id: out.invoice.id, status: out.invoice.status, payable: out.invoice.payable, findings: out.invoice.findings.map((f) => f.code) } : null,
});

export function sandboxRoutes<C extends SandboxCtx>(kit: SandboxKit<C>): SandboxRoute<C>[] {
  const { json } = kit;
  const engineOf = (c: C): EngineApi => {
    const e = c.env.engine?.(c.caller!.tenantId);
    if (!e) throw new PilotRefused(403, "not_sandbox", "the engine is not switched on for this cloud: a sandbox company needs it (ENGINE_MODE test_money)");
    return e;
  };
  return [
    { method: "POST", path: "/v1/sandbox/invoices", summary: "A sandbox company only: the console's manual form, an invoice typed in: { supplier: { name, iban (a test IBAN only), street?, city?, country?, vat_id?, bic?, language? (nl, de, fr, en) }, invoice_no, issue_date, due_date, currency? (EUR, GBP, USD), lines: [{ description, quantity, unit_price }] (1 to 20), vat_rate?, vat_case?, credit_note?, note? }. Untrusted data: parsed strictly, its IBAN held to the test IBANs (400 sandbox_real_iban), written into a PDF watermarked SANDBOX · TEST MONEY and filed through the same inbox as an upload or an e-mail, so the same checks decide; it counts against the monthly quota. Answers as POST /v1/engine/documents. To file one's own PDF instead, use POST /v1/engine/documents.", need: "ap", run: async (c) => {
      await requireSandbox(c.env.sql, c.caller!.tenantId);
      const engine = engineOf(c);
      const inv = submittedInvoice(await kit.body(c, SubmitInvoice, 20_000), "manual");
      const out = await intakeOne(c, engine, inv, "manual");
      await engine.sync().catch(() => undefined);
      return json(201, out);
    } },
    { method: "POST", path: "/v1/sandbox/copies", summary: "A sandbox company only: a practice copy of one of the company's own invoices that is blocked because its bank account is real: { invoice_id }. A new invoice with its own number (Practice-copy-...), a supplier on file with a test IBAN, and the same amount, currency and due date; the original stays blocked and is never paid. 409 copy_held when Purser's checks hold the original (a duplicate, a changed account, an unverified sender), copy_not_needed, copy_of_copy, copy_amount or copy_currency. Asked again, the same copy. 201 { invoice, of }", need: "ap", run: async (c) => {
      const who = c.caller!;
      if (who.kind !== "session" || !who.user) throw new AuthError(403, "only a signed-in person makes a practice copy");
      await requireSandbox(c.env.sql, who.tenantId);
      const engine = engineOf(c);
      const { invoice_id } = await kit.body(c, Copy, 500);
      const out = await engine.practiceCopy(invoice_id, who.user);
      if (!out.ok) return json(out.code === "not_found" ? 404 : out.code === "not_sandbox" ? 403 : 409, { error: out.reason, code: out.code });
      if (!out.again) {
        // Counted apart from the company's own invoices on every pilot page (./pilotFigures.ts).
        await c.env.sql.run("INSERT OR IGNORE INTO sandbox_generated (tenant_id, invoice_id, scenario, fraud, doc, at) VALUES (?, ?, 'practice_copy', 0, ?, ?)", [who.tenantId, out.copy.id, out.copy.doc_sha256?.slice(0, 16) ?? null, c.now.toISOString()]);
        await engine.sync().catch(() => undefined);
      }
      return json(out.again ? 200 : 201, { invoice: out.copy, of: out.of });
    } },
    { method: "POST", path: "/v1/sandbox/generate", summary: "A sandbox company only: generate a scenario pack of realistic test invoices into the company's inbox: { pack (mixed, fraud_week, month_end), n (1 to 25), seed? }. Deterministic from the seed (one is made and returned when none is given). Each invoice is a fictitious supplier's (SaaS, freight, cleaning, hardware, consultants, utilities; NL, DE, FR, EN; VAT 21%, 9%, 0%, reverse charge, intra-EU; credit notes, several lines, GBP and USD), rendered to a PDF watermarked SANDBOX · TEST MONEY and, mostly, the e-mail that carries it, with fraud mixed in (a changed IBAN, a lookalike supplier, a duplicate, an inflated total, an urgent pay-today e-mail). Every one is filed through the engine's inbox and checked like any invoice, and counts against the monthly quota; past it the rest are not filed. Answers { pack, seed, filed: [{ scenario, fraud, expected, invoice: { id, status, findings } }], not_filed }.", need: "ap", run: async (c) => {
      await requireSandbox(c.env.sql, c.caller!.tenantId);
      const engine = engineOf(c);
      const b = await kit.body(c, Generate, 2_000);
      const seed = b.seed ?? `s-${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`;
      const company = (await c.env.sql.first<{ name: string }>("SELECT name FROM tenants WHERE id = ?", [c.caller!.tenantId]))?.name ?? "Your company";
      const batch = practicePack({ seed, pack: b.pack, n: b.n, today: c.now.toISOString().slice(0, 10), billTo: company }, PRACTICE_NOW_MAX_CENTS);
      const filed: ReturnType<typeof filedView>[] = [];
      const notFiled: { key: string; reason: string; code: string }[] = [];
      for (const inv of batch) {
        try {
          const out = await intakeOne(c, engine, inv, "generated");
          // A practice invoice (cloud/src/pilotFigures.ts): counted apart from the company's own on every pilot page.
          if (out.invoice) await c.env.sql.run("INSERT OR IGNORE INTO sandbox_generated (tenant_id, invoice_id, scenario, fraud, doc, at) VALUES (?, ?, ?, ?, ?, ?)",
            [c.caller!.tenantId, out.invoice.id, inv.scenario, inv.fraud ? 1 : 0, /^[0-9a-f]{64}$/.test(out.sha256) ? out.sha256.slice(0, 16) : null, c.now.toISOString()]);
          filed.push(filedView(inv, out));
        } catch (e) {
          if (e instanceof PilotRefused && e.code === "invoice_quota") {
            // Past the quota: this one and the rest are not filed; the answer says so.
            for (const rest of batch.slice(batch.indexOf(inv))) notFiled.push({ key: rest.key, reason: e.message, code: e.code });
            break;
          }
          const said = e instanceof Error ? e.message : String(e);
          if (!/nothing was filed$/.test(said)) throw e;
          notFiled.push({ key: inv.key, reason: said.slice(0, 300), code: "refused" });
        }
      }
      if (!filed.length && notFiled.some((x) => x.code === "invoice_quota")) throw new PilotRefused(429, "invoice_quota", notFiled[0]!.reason);
      // The read model fed once for the batch (the books, the console, an AI reading how one stands).
      if (filed.length) await engine.sync().catch(() => undefined);
      return json(201, { pack: b.pack, seed, test_money: true, filed, not_filed: notFiled });
    } },
    { method: "POST", path: "/v1/sandbox/reset", summary: "A sandbox company only, a signed-in owner with a fresh passkey assertion (x-purser-step-up): { confirm: \"RESET\" }. Never a wipe: refused with 409 sandbox_busy while any payout is submitting, open, inside its cancel window or not reconciled, or a payment waits for the CFO. Otherwise the invoices not yet paid are archived (rejected, each audited) and the mail still queued is set aside. Nothing is deleted: payouts and their request ids, documents' hashes (the same bill again is a duplicate), approval keys with their endorsements and cooling-off, the audit chain, the object history, idempotency keys and anchors all stay. Every owner is told. Answers { reset: true, archived }.", need: "admin", run: async (c) => {
      const who = c.caller!;
      if (who.kind !== "session" || who.role !== "owner" || !who.user) throw new AuthError(403, "only a signed-in owner resets the sandbox, with their passkey");
      await requireSandbox(c.env.sql, who.tenantId);
      await kit.body(c, Reset, 200);
      const engine = engineOf(c);
      const out = await engine.sandboxReset(who.user);
      if (!out.ok) return json(409, { error: out.reason, code: "sandbox_busy" });
      // The mail still waiting to be filed is set aside (kept, with why), as the inbox it was for is cleared.
      const mail = await c.env.sql.run("UPDATE inbound_mail SET status = 'refused', note = ? WHERE tenant_id = ? AND status = 'queued'", ["set aside by the sandbox reset; not filed", who.tenantId]);
      // The read model fed with the archived statuses.
      await engine.sync().catch(() => undefined);
      await tellEveryOwner(c.env, who.tenantId, { kind: "sandbox.reset", actor: who.user, hook: "sandbox.reset", detail: { by: who.user, archived: String(out.archived.length), mail_set_aside: String(mail.changes) } }, c.now);
      return json(200, { reset: true, archived: out.archived, mail_set_aside: mail.changes, note: "invoices not yet paid are archived; payments, keys and the audit trail are kept" });
    } },
  ];
}
