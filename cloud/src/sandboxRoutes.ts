// The pilot sandbox's own routes (10 Dec 2026; ./pilot.ts, docs/pilot/sandbox.md): generated invoices into the company's
// inbox, and the one-click reset. A block of the route table (./app.ts ROUTES), handed the table's helpers, behind the
// cloud's gates. The company is always the caller's own; every route answers 403 not_sandbox for any other company.
//
//   POST /v1/sandbox/generate  a scenario pack of generated invoices (src/sandbox/generator.ts), each rendered to its
//                              stamped PDF and e-mail and filed by the engine through its inbox, as mail is; each
//                              counts against the monthly quota
//   GET  /v1/sandbox/document  one invoice of such a pack as its PDF, before or after it is filed: the page shows the
//                              paper itself while it is read (./consoleLive.ts); drawn again from its seed, never stored
//   POST /v1/sandbox/invoices  the console's manual form: a typed invoice (./sandboxSubmit.ts), test IBANs only, into the
//                              same inbox; one's own PDF goes to POST /v1/engine/documents as any upload
//   POST /v1/sandbox/copies    a practice copy of the company's own invoice, to try the signing with (src/lib/practiceCopy.ts)
//   POST /v1/sandbox/reset     an owner, signed in, with a fresh passkey assertion (../stepUp.ts ASSERTION_ROUTES):
//                              never a wipe (money-path review): refused while money is moving; otherwise the invoices
//                              not yet paid are archived and nothing that makes a bill pay once, or approves, is touched
import { RESET_MAIL_NOTE } from "./mailLeft.js";
import { z } from "zod";
import { AuthError, withinRate, type Caller } from "./auth.js";
import type { EngineApi, UploadResult } from "./engine/api.js";
import { inboxRefusal } from "./engine/inboxRefusal.js";
import { companyMode, PilotRefused, reserveIntake, type IntakeChannel } from "./pilot.js";
import { tellEveryOwner, type OwnerNoticeEnv } from "./ownerNotice.js";
import type { Blobs, Sql } from "./store.js";
import { PRACTICE_ALONE_LIMIT, PRACTICE_NOW_MAX_CENTS } from "../../src/config/practice.js";
import { allowanceFor, claudeReadsUsed, companyClaudeOff } from "./pilotReads.js";
import { claudeUse, readTold, savings, savedHeadline, saveTold, TimeTold, toldOf } from "./savings.js";
import { TenantDb } from "./tenant.js";
import { fileNameOf, FRAUD_SCENARIOS, onePack, PACKS, pilotPack, planOf, type SandboxInvoice, trapPack } from "../../src/sandbox/generator.js";
import { randomToken } from "./crypto.js";
import { SubmitInvoice, submittedInvoice } from "./sandboxSubmit.js";
import { DEVICE_WHYS } from "../../src/ap/pdfHidden.js";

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
export interface SandboxRoute<C extends SandboxCtx> { method: "GET" | "POST"; path: string; summary: string; need: "read" | "admin" | "ap" | "approve"; run: (c: C) => Promise<Response> }

/** The most invoices one request generates (a Worker request's time is short; generate again for more). */
export const GENERATE_MAX = 25;
/**
 * How many practice invoices are read beside each other (24 Dec 2026): ten one by one, each waiting on Claude, took
 * minutes. 28 Dec 2026: four, the most of one company at Claude at once (./pilotReads.ts PILOT_INFLIGHT_EACH); it was three.
 */
export const GENERATE_LANES = 4;
/** How many packs of practice invoices one company can ask for an hour. */
export const PACKS_PER_HOUR = 30;
/** How many invoices one at a time (`at`) one company can ask for an hour: every invoice of as many packs. */
export const ONES_PER_HOUR = PACKS_PER_HOUR * GENERATE_MAX;
/** How many of a pilot's two papers one company can have drawn a minute. */
export const PAPERS_PER_MINUTE = 12;

/** Each item once, at most `lanes` at a time, in order; an item starts when what it comes `after` is done. The first failure stops the rest and is thrown. */
export async function inLanes<T>(items: readonly T[], lanes: number, after: (x: T) => readonly T[], run: (x: T) => Promise<void>): Promise<void> {
  const waiting = [...items], done = new Set<T>(), open = new Set<Promise<void>>();
  let failed: { e: unknown } | null = null;
  while (waiting.length || open.size) {
    for (let k = 0; !failed && k < waiting.length && open.size < lanes;) {
      const x = waiting[k]!;
      if (!after(x).every((y) => done.has(y))) { k++; continue; }
      waiting.splice(k, 1);
      const p: Promise<void> = run(x).then(() => { done.add(x); }, (e: unknown) => { failed ??= { e }; }).finally(() => { open.delete(p); });
      open.add(p);
    }
    if (!open.size) break;
    await Promise.race(open);
  }
  if (failed) throw (failed as { e: unknown }).e;
}
const Generate = z.object({
  pack: z.enum(PACKS), n: z.number().int().min(1).max(GENERATE_MAX),
  /** One trap of this kind instead of a pack (n is not read). */
  trap: z.enum(FRAUD_SCENARIOS).optional(),
  /** One ordinary invoice instead of a pack (n is not read): small, or one a person signs. */
  one: z.enum(["small", "big"]).optional(), seed: z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/).optional(),
  /** 28 Dec 2026: what the papers will say, and nothing filed. */
  plan: z.literal(true).optional(),
  /** 28 Dec 2026: only the k-th invoice of the pack, from 1. */
  at: z.number().int().min(1).max(GENERATE_MAX).optional(),
}).strict().refine((b) => !(b.plan && b.at !== undefined), { message: "send plan or at, not both", path: ["at"] })
  .refine((b) => b.at === undefined || b.seed !== undefined, { message: "at needs the seed its plan answered", path: ["seed"] });

/** Which invoice of which pack, as an address names it: the seed its plan answered, the same pack, n, trap and one, and its place. */
const Paper = z.object({ pack: z.enum(PACKS), n: z.coerce.number().int().min(1).max(GENERATE_MAX), trap: z.enum(FRAUD_SCENARIOS).optional(), one: z.enum(["small", "big"]).optional(),
  seed: z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/), at: z.coerce.number().int().min(1).max(GENERATE_MAX) }).strict();

/** The pack a request names, for this company: the same for the plan, for what is filed and for the paper that is shown. */
function packOf(b: Pick<z.infer<typeof Generate>, "pack" | "n" | "trap" | "one">, seed: string, today: string, billTo: string): SandboxInvoice[] {
  if (b.trap) return trapPack({ seed, trap: b.trap, today });
  if (b.one) return onePack({ seed, one: b.one, today, billTo }, { small: PRACTICE_ALONE_LIMIT.cents });
  return pilotPack({ seed, pack: b.pack, n: b.n, today, billTo }, { small: PRACTICE_ALONE_LIMIT.cents, big: PRACTICE_NOW_MAX_CENTS });
}
const companyName = async (sql: Sql, t: string): Promise<string> => (await sql.first<{ name: string }>("SELECT name FROM tenants WHERE id = ?", [t]))?.name ?? "Your company";
const notInPack = (pack: readonly unknown[], at: number) => ({ error: `this pack has ${pack.length} ${pack.length === 1 ? "invoice" : "invoices"}: there is no number ${at}`, code: "not_in_pack" });

/** How many days after a plan was made its invoices can still be filed one by one. */
const PLAN_DAYS = 2;
const planOver = { error: `this plan is more than ${PLAN_DAYS} days old; make a new one`, code: "plan_over" };
/**
 * The day a pack's dates are counted from. A plan's own seed carries it ("p20261228-..."), so a pack planned just before
 * midnight is filed as it was shown. Null: that day is over, or has not come.
 */
export function packDay(seed: string, now: Date): string | null {
  const today = now.toISOString().slice(0, 10), m = /^p(\d{4})(\d{2})(\d{2})-/.exec(seed);
  if (!m) return today;
  const day = `${m[1]}-${m[2]}-${m[3]}`, age = (Date.parse(today) - Date.parse(day)) / 86_400_000;
  // A day that is no day (30 February) reads as another one, so it is none.
  return age >= 0 && age <= PLAN_DAYS && new Date(Date.parse(day)).toISOString().slice(0, 10) === day ? day : null;
}
/** How the person's own device says text was hidden in the PDF the values are from (./ownRead.ts): never the words, and never "nothing". */
const SeenOnDevice = z.array(z.enum(DEVICE_WHYS)).min(1).max(DEVICE_WHYS.length);
/** The typed invoice, whether the person says that it is made up, and what their device saw in the PDF its values are from. */
const ManualInvoice = z.unknown().transform((b, ctx) => {
  const { made_up, seen_on_device, ...invoice } = (b && typeof b === "object" && !Array.isArray(b) ? b : {}) as Record<string, unknown>;
  const mark = z.literal(true).optional().safeParse(made_up), typed = SubmitInvoice.safeParse(invoice), seen = SeenOnDevice.optional().safeParse(seen_on_device);
  if (mark.success && typed.success && seen.success) return { made_up: mark.data, seen: seen.data, invoice: typed.data };
  if (!mark.success) ctx.addIssue({ code: "custom", message: "true, or left out", path: ["made_up"] });
  if (!seen.success) ctx.addIssue({ code: "custom", message: `how text was hidden, one or more of ${DEVICE_WHYS.join(", ")}; left out when nothing was found`, path: ["seen_on_device"] });
  if (!typed.success) for (const x of typed.error.issues) ctx.addIssue({ code: "custom", message: x.message, path: x.path });
  return z.NEVER;
});
const Reset = z.object({ confirm: z.literal("RESET", { message: "send { confirm: \"RESET\" }: the sandbox's invoices not yet paid are archived" }) }).strict();

/** The practice limit: on, unless { on: false } switches it off. */
const PracticeLimit = z.object({ on: z.boolean().default(true) }).strict();
const Copy = z.object({ invoice_id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/) }).strict();

/** The caller's company, when it is a sandbox; anything else is refused (403 not_sandbox). */
export async function requireSandbox(sql: Sql, tenantId: string): Promise<void> {
  if (!(await companyMode(sql, tenantId))?.sandbox) throw new PilotRefused(403, "not_sandbox", "this is not a sandbox company: generated and test invoices are for a sandbox or pilot company only");
}

/** One invoice into the engine's inbox, counted against the quota first and given back when it was not filed as new. */
export async function intakeOne(c: { env: { sql: Sql; mailDomain?: string }; caller: Caller | null; now: Date }, engine: EngineApi, inv: SandboxInvoice, channel: IntakeChannel, practice = channel === "generated"): Promise<UploadResult> {
  const give = await reserveIntake(c.env.sql, c.caller!.tenantId, channel, c.now);
  try {
    const out = await engine.fileSandbox(inv, inboxOf(c), undefined, practice);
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

/** The document in the engine's events: the first 16 of its SHA-256 (an e-mail's PDF, not the e-mail), or null when no invoice came of it. */
const docOf = (out: UploadResult): string | null => out.invoice?.doc_sha256.slice(0, 16) ?? null;

/** What a filed invoice is in the answer: its outcome, never the document. */
const filedView = (inv: SandboxInvoice, out: UploadResult) => ({
  key: inv.key, scenario: inv.scenario, fraud: inv.fraud, supplier: inv.supplier.name, kind: inv.supplier.kind ?? null, language: inv.supplier.lang, currency: inv.currency,
  doc: docOf(out), doc_kind: inv.doc, invoice_no: inv.invoiceNo, by_email: !!inv.email, expected: inv.expect, filed: out.kind,
  invoice: out.invoice ? { id: out.invoice.id, status: out.invoice.status, payable: out.invoice.payable, findings: out.invoice.findings.map((f) => f.code) } : null,
});

/** The finished invoices the page lists; the PDF has them all. */
const ROWS_SHOWN = 50;
const langOf = async (sql: Sql, t: string): Promise<"en" | "nl"> => ((await sql.first<{ language: string }>("SELECT language FROM tenants WHERE id = ?", [t]))?.language === "en" ? "en" : "nl");

export function sandboxRoutes<C extends SandboxCtx>(kit: SandboxKit<C>): SandboxRoute<C>[] {
  const { json } = kit;
  const engineOf = (c: C): EngineApi => {
    const e = c.env.engine?.(c.caller!.tenantId);
    if (!e) throw new PilotRefused(403, "not_sandbox", "the engine is not switched on for this cloud: a sandbox company needs it (ENGINE_MODE test_money)");
    return e;
  };
  return [
    { method: "POST", path: "/v1/sandbox/invoices", summary: "A sandbox company only: the console's manual form, an invoice typed in: { supplier: { name, iban (a test IBAN only), street?, city?, country?, vat_id?, bic?, language? (nl, de, fr, en) }, invoice_no, issue_date, due_date, currency? (EUR, GBP, USD), lines: [{ description, quantity, unit_price }] (1 to 20), vat_rate?, vat_case?, credit_note?, note?, made_up? (true: the person says it is made up, so it is a practice invoice and needs no agreement), seen_on_device? (the ways text was hidden in the PDF the values are from, as the person's own device found them; the PDF and its words are never sent. It only holds the invoice for a person: finding hidden_text) }. Untrusted data: parsed strictly, its IBAN held to the test IBANs (400 sandbox_real_iban), written into a PDF stamped SANDBOX · TEST MONEY and filed through the same inbox as an upload or an e-mail, so the same checks decide; it counts against the monthly quota, or with made_up against the month's practice invoices. Answers as POST /v1/engine/documents, and doc: the first 16 of the document's SHA-256, as the events name it. To file one's own PDF instead, use POST /v1/engine/documents.", need: "ap", run: async (c) => {
      await requireSandbox(c.env.sql, c.caller!.tenantId);
      const engine = engineOf(c);
      const { made_up, seen, invoice: typed } = await kit.body(c, ManualInvoice, 20_000);
      // What the device saw goes with it as one more reason to hold it (src/ap/inbox.ts deviceFindings); there is no word for "nothing found".
      const inv: SandboxInvoice = { ...submittedInvoice(typed, "manual"), ...(seen ? { seenOnDevice: [...new Set(seen)] } : {}) };
      // Said to be made up (27 Dec 2026), by the person who sends it: it is none of the company's own, so it does not wait for its
      // agreement and counts with the practice ones. It is not Purser's own either: nothing pays it without a signature.
      const out = await intakeOne(c, engine, inv, made_up ? "generated" : "manual", false);
      if (made_up && out.invoice) await c.env.sql.run("INSERT OR IGNORE INTO sandbox_generated (tenant_id, invoice_id, scenario, fraud, doc, at) VALUES (?, ?, 'made_up', 0, ?, ?)", [c.caller!.tenantId, out.invoice.id, /^[0-9a-f]{64}$/.test(out.sha256) ? out.sha256.slice(0, 16) : null, c.now.toISOString()]);
      await engine.sync().catch(() => undefined);
      return json(201, { ...out, doc: docOf(out) });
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
    { method: "POST", path: "/v1/sandbox/generate", summary: "A sandbox company only: generate a scenario pack of realistic test invoices into the company's inbox: { pack (mixed, fraud_week, month_end), n (1 to 25), trap? (one invoice with this trap instead), one? (small or big: one ordinary invoice instead), seed? }. Deterministic from the seed (one is made and returned when none is given). Each invoice is a fictitious supplier's (SaaS, freight, cleaning, hardware, consultants, utilities; NL, DE, FR, EN; VAT 21%, 9%, 0%, reverse charge, intra-EU; credit notes, several lines, GBP and USD), rendered to a PDF stamped SANDBOX · TEST MONEY and, mostly, the e-mail that carries it, with fraud mixed in (a changed IBAN, a lookalike supplier, a duplicate, an inflated total, an urgent pay-today e-mail). Every one is filed through the engine's inbox and checked like any invoice, and counts against the month's practice invoices, never against the company's own quota; past them the rest are not filed. Answers { pack, seed, filed: [{ scenario, fraud, expected, doc (first 16 of the document's SHA-256, as the events name it), invoice: { id, status, findings } }], not_filed }. plan: true files nothing, asks Claude nothing and counts no invoice: 200 { pack, seed, plan: [{ k, key, doc, supplier, invoice_no, issue_date, due_date, currency, lines, subtotal, tax, total, account_ending, reference, language, after (the k to file first, for a copy; else null) }], next (the seq of the company's newest event: follow GET /v1/engine/events from there) }; it never says which one holds a trap. at: k, with that seed and the same pack, n, trap and one, files only the k-th (from 1); asked again, the same invoice. The plan's own seed keeps its day for two days, then 409 plan_over; 400 not_in_pack for a k outside the pack; plan and at together 400.", need: "ap", run: async (c) => {
      await requireSandbox(c.env.sql, c.caller!.tenantId);
      const engine = engineOf(c);
      const b = await kit.body(c, Generate, 2_000);
      // The quota counts invoices that are new; the same pack again is none, and still work. So the asking is counted too.
      // One at a time (`at`) has its own count, as wide as every invoice of that many packs.
      if (b.at !== undefined) {
        if (!(await withinRate(c.env.sql, `generate-one:${c.caller!.tenantId}`, c.now, { windowSec: 3600, max: ONES_PER_HOUR }))) throw new AuthError(429, `at most ${ONES_PER_HOUR} practice invoices an hour for one company; try again in an hour`);
      } else if (!(await withinRate(c.env.sql, `generate:${c.caller!.tenantId}`, c.now, { windowSec: 3600, max: PACKS_PER_HOUR }))) throw new AuthError(429, `at most ${PACKS_PER_HOUR} packs of practice invoices an hour for one company; try again in an hour`);
      const nowDay = c.now.toISOString().slice(0, 10), seed = b.seed ?? `${b.plan ? `p${nowDay.replace(/-/g, "")}` : "s"}-${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`;
      const company = await companyName(c.env.sql, c.caller!.tenantId);
      const today = b.plan || b.at !== undefined ? packDay(seed, c.now) : nowDay;
      if (!today) return json(409, planOver);
      const pack = packOf(b, seed, today, company);
      // Nothing is filed, nothing is asked of Claude and no practice invoice is counted: only what the papers will say.
      if (b.plan) return json(200, { pack: b.pack, seed, test_money: true, plan: planOf(pack), next: await engine.newestEvent() });
      if (b.at !== undefined && b.at > pack.length) return json(400, notInPack(pack, b.at));
      const batch = b.at === undefined ? pack : [pack[b.at - 1]!];
      type NotFiled = { key: string; reason: string; code: string };
      const outcome = new Map<SandboxInvoice, { filed: ReturnType<typeof filedView> } | { not: NotFiled }>();
      let past: PilotRefused | null = null;
      const one = async (inv: SandboxInvoice): Promise<void> => {
        // Past the quota: this one and the rest are not filed; the answer says so.
        if (past) return void outcome.set(inv, { not: { key: inv.key, reason: past.message, code: past.code } });
        try {
          const out = await intakeOne(c, engine, inv, "generated");
          // A practice invoice (cloud/src/pilotFigures.ts): counted apart from the company's own on every pilot page.
          if (out.invoice) await c.env.sql.run("INSERT OR IGNORE INTO sandbox_generated (tenant_id, invoice_id, scenario, fraud, doc, at) VALUES (?, ?, ?, ?, ?, ?)",
            [c.caller!.tenantId, out.invoice.id, inv.scenario, inv.fraud ? 1 : 0, /^[0-9a-f]{64}$/.test(out.sha256) ? out.sha256.slice(0, 16) : null, c.now.toISOString()]);
          outcome.set(inv, { filed: filedView(inv, out) });
        } catch (e) {
          if (e instanceof PilotRefused && e.code === "invoice_quota") {
            past = e;
            return void outcome.set(inv, { not: { key: inv.key, reason: e.message, code: e.code } });
          }
          const refused = inboxRefusal(e);
          if (!refused) throw e;
          outcome.set(inv, { not: { key: inv.key, reason: refused.message.slice(0, 300), code: "refused" } });
        }
      };
      try {
        await inLanes(batch, GENERATE_LANES, (inv) => (inv.scenario === "duplicate" ? batch.slice(0, batch.indexOf(inv)).filter((x) => x.supplier.name === inv.supplier.name) : []), one);
      } catch (e) {
        // The last of those filed one at a time may be the one that failed: what the others filed is still told.
        if (b.at !== undefined) await engine.syncBeside().catch(() => undefined);
        throw e;
      }
      const all = batch.map((inv) => outcome.get(inv)!);
      const filed = all.flatMap((o) => ("filed" in o ? [o.filed] : [])), notFiled = all.flatMap((o) => ("not" in o ? [o.not] : []));
      if (!filed.length && notFiled.some((x) => x.code === "invoice_quota")) throw new PilotRefused(429, "invoice_quota", notFiled[0]!.reason);
      // The read model fed once for the batch (the books, the console, an AI reading how one stands).
      // One at a time: not while others are still being read, so the fastest answers first; the last one feeds it for all.
      if (b.at !== undefined) await engine.syncBeside().catch(() => undefined);
      else if (filed.length) await engine.sync().catch(() => undefined);
      return json(201, { pack: b.pack, seed, test_money: true, filed, not_filed: notFiled });
    } },
    { method: "GET", path: "/v1/sandbox/document", summary: "A sandbox company only: one practice invoice as its PDF, the same bytes POST /v1/sandbox/generate files for this company with the same pack, n, trap, one and seed and at: ?pack=&n=&seed=&at= (from 1), and trap or one where the pack had it. For a page that shows the paper while it is read. Drawn again from the seed and never stored: it files nothing, reads nothing, asks Claude nothing and counts no invoice. The company on it is always the caller's own. 400 for a pack that does not exist or without a seed, 400 not_in_pack for a number outside the pack, 409 plan_over two days after the plan, 429 past its hourly count (as wide as at's).", need: "read", run: async (c) => {
      const t = c.caller!.tenantId;
      await requireSandbox(c.env.sql, t);
      const engine = engineOf(c), asked = Paper.safeParse(Object.fromEntries(c.url.searchParams));
      if (!asked.success) return json(400, { error: asked.error.issues.map((x) => `${x.path.join(".") || "query"}: ${x.message}`).join("; ").slice(0, 400), code: "invalid_query" });
      const b = asked.data;
      if (!(await withinRate(c.env.sql, `practice-document:${t}`, c.now, { windowSec: 3600, max: ONES_PER_HOUR }))) throw new AuthError(429, `at most ${ONES_PER_HOUR} practice documents an hour for one company; try again in an hour`);
      const today = packDay(b.seed, c.now);
      if (!today) return json(409, planOver);
      const pack = packOf(b, b.seed, today, await companyName(c.env.sql, t)), inv = pack[b.at - 1];
      if (!inv) return json(400, notInPack(pack, b.at));
      return new Response(new Uint8Array(await engine.sandboxPaper(inv)), { status: 200, headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${fileNameOf(inv)}"`, "cache-control": "no-store", "x-content-type-options": "nosniff" } });
    } },
    { method: "POST", path: "/v1/sandbox/practice-limit", summary: "A sandbox company only, the person who approves its payments (an owner, in a company with no CFO), after a fresh passkey check: from now on Purser pays a practice invoice it made itself, up to 500.00 EUR, without a signature, at the made-up bank only (src/policy/practiceAlone.ts). Every other invoice still needs Face ID. { on: false } switches it off. { state: on | off | own_limit, limit }: own_limit when the CFO signed a limit of their own, which stands.", need: "approve", run: async (c) => {
      const who = c.caller!;
      if (who.kind !== "session" || !who.user || who.via || !who.approves) throw new AuthError(403, "only the person who approves this company's payments switches the practice limit, signed in with their passkey");
      // It takes a signature away from the person who gives it: where that is a CFO, an owner has no say in it (need above).
      const { on } = await kit.body(c, PracticeLimit, 200);
      await requireSandbox(c.env.sql, who.tenantId);
      const engine = engineOf(c), out = await engine.practiceLimit(who.user, on);
      if (!out.ok) return kit.err(409, out.reason);
      await engine.sync().catch(() => undefined);
      return json(200, { state: out.state, limit: { currency: PRACTICE_ALONE_LIMIT.currency, amount: PRACTICE_ALONE_LIMIT.amount } });
    } },
    { method: "GET", path: "/v1/sandbox/time", summary: "A sandbox company only: the hours Purser saved on the invoices it finished, against what the company says they cost it today: { told, savings, headline }; savings is null until it answered the two questions (POST); savings.month and headline are null until five of its own invoices are finished.", need: "read", run: async (c) => {
      const t = c.caller!.tenantId, db = new TenantDb(c.env.sql, t);
      await requireSandbox(c.env.sql, t);
      const s = await savings(db, c.env.sql);
      return json(200, { told: await readTold(db), savings: s && { ...s, rows: s.rows.slice(-ROWS_SHOWN) }, headline: s?.month ? savedHeadline(s.month.saved_minutes, await langOf(c.env.sql, t)) : null });
    } },
    { method: "POST", path: "/v1/sandbox/time", summary: "A sandbox company only, a signed-in person: what invoices cost the company today: { invoices, invoices_per (week, month), hours, hours_per (week, month) }. Asked again, the new answer replaces the old one.", need: "ap", run: async (c) => {
      const who = c.caller!;
      if (who.kind !== "session" || !who.user) throw new AuthError(403, "only a signed-in person answers this");
      await requireSandbox(c.env.sql, who.tenantId);
      const told = await kit.body(c, TimeTold, 500);
      await saveTold(c.env.sql, who.tenantId, told, who.user, c.now);
      return json(200, { told, month: toldOf(told) });
    } },
    { method: "GET", path: "/v1/sandbox/time.pdf", summary: "A sandbox company only: the hours saved as a statement (PDF), with every finished invoice; 409 until the two questions are answered. ?lang= en or nl, else the company's language.", need: "read", run: async (c) => {
      const t = c.caller!.tenantId, asked = c.url.searchParams.get("lang");
      await requireSandbox(c.env.sql, t);
      const s = await savings(new TenantDb(c.env.sql, t), c.env.sql);
      if (!s) return json(409, { error: "say first how many invoices you get and how many hours they take", code: "time_not_told" });
      const company = (await c.env.sql.first<{ name: string }>("SELECT name FROM tenants WHERE id = ?", [t]))?.name ?? "";
      const { savingsPdf } = await import("./savingsPdf.js");
      const pdf = await savingsPdf({ company, lang: asked === "en" || asked === "nl" ? asked : await langOf(c.env.sql, t), asOf: c.now.toISOString(), s });
      return new Response(new Uint8Array(pdf), { status: 200, headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="purser-hours-saved-${c.now.toISOString().slice(0, 10)}.pdf"`, "cache-control": "no-store" } });
    } },
    // The two papers a pilot ends with (./keepsReport.ts, ./keepsAccountant.ts), drawn when they are asked for (./keepsFile.ts).
    ...(["report", "accountant"] as const).map((what): SandboxRoute<C> => ({ method: "GET", path: `/v1/sandbox/${what}.pdf`, need: "read",
      summary: what === "report" ? "A sandbox company only: the pilot's report (PDF) for whoever decides: what came in, what was paid and by whose decision, what was held and why, what went wrong, and every payment with its fingerprint. ?lang= en or nl, else the company's language."
        : "A sandbox company only: one page (PDF) for the company's accountant: what they get, how an invoice goes into the books, with one from the company's own ledger, and how to check it. ?lang= en or nl, else the company's language.",
      run: async (c) => {
        const t = c.caller!.tenantId, asked = c.url.searchParams.get("lang");
        await requireSandbox(c.env.sql, t);
        // Each paper reads all of the company's rows and its log, and draws a file: a few a minute are enough for people.
        if (!(await withinRate(c.env.sql, `papers:${t}`, c.now, { windowSec: 60, max: PAPERS_PER_MINUTE }))) throw new AuthError(429, `at most ${PAPERS_PER_MINUTE} of these papers a minute for one company; try again in a minute`);
        const { keepsFile } = await import("./keepsFile.js");
        const pdf = await keepsFile(what, new TenantDb(c.env.sql, t), c.env.sql, c.now, asked === "en" || asked === "nl" ? asked : await langOf(c.env.sql, t));
        return new Response(new Uint8Array(pdf), { status: 200, headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="purser-${what === "report" ? "pilot-report" : "for-the-accountant"}-${c.now.toISOString().slice(0, 10)}.pdf"`, "cache-control": "no-store" } });
      } })),
    { method: "GET", path: "/v1/sandbox/claude", summary: "A sandbox company only: what Claude did for it, from its own audit log: calls and tokens for reading and for deciding, the cost at list price, the newest calls (never what was read), and the reads it has left.", need: "read", run: async (c) => {
      const t = c.caller!.tenantId;
      await requireSandbox(c.env.sql, t);
      const allowance = await allowanceFor(c.env.sql, t), used = await claudeReadsUsed(c.env.sql, t);
      return json(200, { on: !!allowance && !(await companyClaudeOff(c.env.sql, t)), ...(await claudeUse(new TenantDb(c.env.sql, t))), reads: allowance ? { used, limit: allowance.limit, left: Math.max(0, allowance.limit - used) } : null });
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
      const mail = await c.env.sql.run("UPDATE inbound_mail SET status = 'refused', note = ? WHERE tenant_id = ? AND status = 'queued'", [RESET_MAIL_NOTE, who.tenantId]);
      // The read model fed with the archived statuses.
      await engine.sync().catch(() => undefined);
      await tellEveryOwner(c.env, who.tenantId, { kind: "sandbox.reset", actor: who.user, hook: "sandbox.reset", detail: { by: who.user, archived: String(out.archived.length), mail_set_aside: String(mail.changes) } }, c.now);
      return json(200, { reset: true, archived: out.archived, mail_set_aside: mail.changes, note: "invoices not yet paid are archived; payments, keys and the audit trail are kept" });
    } },
  ];
}
