// Payables: the local pages (npm run payables, 127.0.0.1: the overview at /, one invoice at /invoices/:id, built in
// src/servers/payablesPage.ts) and their JSON routes under /api/payables. The pages render everything from the JSON
// with textContent, never as HTML, and run only the script carrying the response's nonce. Like the approvals page: a loopback Host only, and a post
// needs this page's own Origin and its form token. Nothing here approves money: paying files a proposal that the CFO
// approves with Face ID on the phone; a new supplier is requested here and verified and approved as in src/ap/vendors.ts.
// The same handlers can later sit behind the authenticated agent API.

import { BatchRefused, payApInvoices } from "../ap/batchPay.js";
import { AI_GENERATED_HEADER } from "../lib/aiMark.js";
import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import express from "express";
import { rateLimit } from "express-rate-limit";
import type { Request, Response } from "express";
import type { AirwallexRail, PayoutRail } from "../airwallex/port.js";
import { apJournal, invoicesCsv, journalCsv } from "../ap/books.js";
import { clearPossibleDuplicate, ingestDocument, recheck, releaseCloneMatch, type InboxDeps } from "../ap/inbox.js";
import { askPayeeBankAgain, vopProviderFromEnv, type VopProvider } from "../policy/vop.js";
import { invoiceDetail } from "../ap/detail.js";
import { insights } from "../ap/insights.js";
import { acceptCreditNote } from "../ap/credits.js";
import { payApInvoice, rejectApInvoice, syncPayments } from "../ap/pay.js";
import { publicInvoice } from "../ap/public.js";
import { apInvoice, apInvoices } from "../ap/store.js";
import { payeeVerifierFromEnv, type PayeeNameVerifier } from "../airwallex/payeeName.js";
import { checkThenProposePayeeAdd, openedAdd, readBackOf, recordPayeeAddVerification, requestPayeeAddForInvoice } from "../ap/vendors.js";
import { secureRandomBytes, secureRandomHex } from "../crypto/random.js";
import type { DB } from "../db/open.js";
import { filterRows, registerCsv, transactionRegister, type RegisterFilter } from "../money/register.js";
import { FONT, PDFJS, detailPage, overviewPage } from "./payablesPage.js";
import { transactionsPage } from "./transactionsPage.js";
import { localBaseline, localEnd } from "./localHeaders.js";
import { isLang, pickLang, type Lang } from "../ui/i18n.js";
import { COMPANY } from "../config/brand.js";
import { latestReconciliations } from "../accounting/reconcileBooks.js";
import { accountantCsv, accountantExport, accountantJson } from "../ledger/accountantExport.js";
import { assertMonthLocks, PeriodLockBreach } from "../ledger/periodLock.js";
import { monthPack } from "../ledger/pack.js";
import { monthPackPdf } from "../vault/pdf.js";
import { TT_CSP } from "../ui/trustedTypes.js";

export interface PayablesOptions {
  inbox: InboxDeps;
  /** The Airwallex sandbox; null without keys (paying and adding a supplier then answer 503). */
  rail: (AirwallexRail & PayoutRail) | null;
  /** The payee's bank (Airwallex account verification), asked before a supplier is proposed; defaults to the env's keys. */
  payeeNames?: PayeeNameVerifier | null;
  /** The Verification of Payee provider asked again after a no match; defaults to the env's (Airwallex) keys. */
  vop?: VopProvider | null;
  /** Requests per window per client; the default suits one person working on the page. */
  rateLimit?: { windowMs: number; limit: number };
  /**
   * Where a supplier verification code is shown: the terminal that runs this page (the default prints it there). A
   * local process that can fetch the page token cannot read it, so it cannot record a verification on its own.
   */
  notify?: (line: string) => void;
  /**
   * The company's inbox address in Purser Cloud (<slug>@<domain>), shown on the page so people know where to mail
   * invoices. Defaults to PURSER_INBOX_ADDRESS; nothing is shown when it is unset or not an e-mail address.
   */
  inboxAddress?: string;
  /**
   * The company's language for these pages ("nl", the default, or "en"); else the settings row ui.language, else
   * PURSER_LANGUAGE. A person's own choice (the page's language link, kept in a cookie) comes first.
   */
  language?: Lang;
}

const LANG_COOKIE = "purser_lang";
/** The person's own language from the cookie, if any. */
function cookieLang(header: string | undefined): Lang | null {
  for (const part of (header ?? "").split(";")) {
    const [k, v] = part.trim().split("=");
    // A literal, never the cookie's own text: the page can only ever carry 'nl' or 'en' (CodeQL: reflected input).
    if (k === LANG_COOKIE && isLang(v)) return v === "en" ? "en" : "nl";
  }
  return null;
}

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const TOKEN_TTL_MS = 30 * 60 * 1000;
/** A supplier verification code: six digits, ten minutes, three wrong tries, used once. */
const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_TRIES = 3;
/** Wrong answers a request may get across all its codes before it is locked until the page restarts. */
const CODE_MISSES_MAX = 9;
const sha = (s: string) => createHash("sha256").update(s).digest();


function statusFor(message: string): number {
  if (/^no (payables invoice|supplier request) /.test(message)) return 404;
  if (/not a PDF|not a credit note|larger than|not an IBAN|not a BIC|checksum|needs a name|say how|say who|say why|address/.test(message)) return 400;
  if (/not ready|not waiting|too long|already|German \(DE\)|looks like|on file|not verified|pays EUR only|never cleared|waits for the CFO|cannot be accepted/.test(message)) return 409;
  if (/only a person|verification code|last four/.test(message)) return 403;
  return 500;
}

/** An inbox address worth showing: one plain e-mail address, nothing else. */
export function inboxAddressOf(v: string | undefined): string | null {
  const a = (v ?? "").trim();
  return /^[a-z0-9][a-z0-9.+-]{0,63}@[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(a) && a.length <= 200 ? a : null;
}

export function payablesApp(db: DB, opts: PayablesOptions) {
  const app = express();
  app.disable("x-powered-by");
  app.use(localBaseline);
  // A page token, valid for half an hour and for several posts (the page uploads many files): a page elsewhere cannot
  // read it, so it cannot post here even where a browser sends no Origin we can check.
  const tokens = new Map<string, number>();
  const issue = (): string => {
    const now = Date.now();
    for (const [t, exp] of tokens) if (exp <= now) tokens.delete(t);
    const t = secureRandomHex(32);
    tokens.set(t, now + TOKEN_TTL_MS);
    return t;
  };
  const valid = (t: unknown) => typeof t === "string" && (tokens.get(t) ?? 0) > Date.now();

  // A runaway script or a page left polling cannot hammer the ledger or the document store (CodeQL: missing rate limit).
  // Counted as one client: this page answers on loopback only, where a process can use any 127.x.y.z as its source
  // (red team round 4: keyed by address, a local process got a fresh limit per address).
  app.use(rateLimit({ windowMs: opts.rateLimit?.windowMs ?? 60_000, limit: opts.rateLimit?.limit ?? 300, standardHeaders: "draft-8", legacyHeaders: false, keyGenerator: () => "loopback",
    message: { error: "too many requests; wait a minute" } }));

  app.use((req, res, next) => {
    const host = (req.headers.host ?? "").replace(/:\d+$/, "");
    if (!LOCAL_HOSTS.has(host)) { res.status(403).type("text/plain").send("forbidden host"); return; }
    if (req.method === "POST") {
      if (req.headers.origin !== `http://${req.headers.host}`) { res.status(403).json({ error: "forbidden origin" }); return; }
      if (!valid(req.headers["x-csrf"])) { res.status(403).json({ error: "this page's token is missing or expired; reload the page" }); return; }
    }
    next();
  });
  /** A page's policy: only the script with this response's nonce, and pdf.js from this origin (the document viewer). */
  const pageCsp = (res: Response): string => {
    const nonce = Buffer.from(secureRandomBytes(18)).toString("base64");
    res.setHeader("Content-Security-Policy", `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}' 'self'; connect-src 'self'; font-src 'self'; img-src 'self' data: blob:; form-action 'none'; base-uri 'none'; frame-ancestors 'none'; ${TT_CSP}`);
    return nonce;
  };
  const fail = (res: Response, e: unknown) => { const m = (e as Error).message; res.status(statusFor(m)).json({ error: m }); };
  const deps = (): InboxDeps => opts.inbox;
  const notify = opts.notify ?? ((line: string) => { process.stdout.write(`${line}\n`); });
  // One verification code per supplier request, shown only in this terminal (red team round 2: the page token alone
  // let any local process record "a person verified these bank details").
  const codes = new Map<string, { hash: Buffer; exp: number; tries: number }>();
  // Wrong answers per request, across every code it was given (red team round 4: asking for a new code reset the three
  // tries, so a local process could run through the million codes in minutes). Past the limit no new code is given
  // until this page is restarted at the terminal.
  const misses = new Map<string, number>();
  const issueCode = (key: string): string => {
    if ((misses.get(key) ?? 0) >= CODE_MISSES_MAX) throw new Error(`too many wrong verification codes for this request (${CODE_MISSES_MAX}); restart this page at its terminal to try again`);
    const live = codes.get(key);
    if (live && live.exp > Date.now()) throw new Error("a verification code for this is already shown in the terminal; it works once, for 10 minutes");
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    codes.set(key, { hash: sha(`${key}:${code}`), exp: Date.now() + CODE_TTL_MS, tries: 0 });
    return code;
  };
  /** Uses the code for `key` once; throws (403) when it is missing, expired, wrong, or `also` fails; three misses void it. */
  const takeCode = (key: string, given: unknown, also: () => boolean, alsoWhy: string): void => {
    const held = codes.get(key);
    if (!held || held.exp <= Date.now()) { codes.delete(key); throw new Error("ask for a verification code first (it is shown in the terminal that runs this page); a code works once, for 10 minutes"); }
    const miss = (why: string) => { misses.set(key, (misses.get(key) ?? 0) + 1); if (++held.tries >= CODE_TRIES) codes.delete(key); return new Error(why); };
    if (!timingSafeEqual(held.hash, sha(`${key}:${typeof given === "string" ? given.trim() : ""}`))) throw miss("the verification code is not the one shown in the terminal");
    if (!also()) throw miss(alsoWhy);
    codes.delete(key);
  };

  const inbox = inboxAddressOf(opts.inboxAddress ?? process.env.PURSER_INBOX_ADDRESS);
  // The page's language: ?lang= (kept as the person's choice in a cookie), else that cookie, else the company's.
  const companyLang = (): Lang => {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'ui.language'").get() as { value: string } | undefined;
    return pickLang(opts.language, row?.value, process.env.PURSER_LANGUAGE);
  };
  const langOf = (req: Request, res: Response): Lang => {
    const asked = req.query.lang;
    if (isLang(asked)) {
      // A literal from here on, never the request's own text (CodeQL: reflected input).
      const lang: Lang = asked === "en" ? "en" : "nl";
      res.setHeader("Set-Cookie", `${LANG_COOKIE}=${lang}; Path=/; Max-Age=31536000; SameSite=Strict; HttpOnly`);
      return lang;
    }
    return cookieLang(req.headers.cookie) ?? companyLang();
  };
  app.get("/", (req, res) => { const lang = langOf(req, res); const nonce = pageCsp(res); res.type("html").send(overviewPage(issue(), nonce, inbox, lang)); });
  app.get("/invoices/:id", (req, res) => {
    // The page carries the stored invoice's own id, never the request's text (CodeQL: reflected input).
    const inv = apInvoice(db, String(req.params.id));
    if (!inv) { res.status(404).type("text/plain").send("no such payables invoice"); return; }
    const nonce = pageCsp(res);
    res.type("html").send(detailPage(issue(), nonce, inv.id, langOf(req, res)));
  });
  app.get("/transactions", (req, res) => { const lang = langOf(req, res); const nonce = pageCsp(res); res.type("html").send(transactionsPage(issue(), nonce, lang)); });
  // The pages' own files: the font, and pdf.js for the document viewer (it draws the supplier's PDF on a canvas, without eval).
  app.get("/assets/inter.woff2", (_req, res) => { res.setHeader("Cache-Control", "private, max-age=86400"); res.type("font/woff2").send(FONT); });
  app.get("/assets/pdfjs.mjs", (_req, res) => { res.setHeader("Cache-Control", "private, max-age=86400"); res.type("text/javascript").send(PDFJS); });

  // EU AI Act Art. 50(2) (v1.7.0): each answer's header says whether it holds a model's text (a review note), and each
  // invoice its ai_generated field (src/lib/aiMark.ts).
  const aiHeader = (res: { setHeader(k: string, v: string): unknown }, invs: { ai_generated: boolean }[]) => res.setHeader(AI_GENERATED_HEADER, invs.some((i) => i.ai_generated) ? "true" : "false");
  app.get("/api/payables/invoices", (_req, res) => { const all = apInvoices(db).map(publicInvoice); aiHeader(res, all); res.json(all); });
  app.get("/api/payables/invoices/:id", (req, res) => {
    const inv = apInvoice(db, String(req.params.id));
    if (!inv) { res.status(404).json({ error: `no payables invoice ${req.params.id}` }); return; }
    const pub = publicInvoice(inv);
    aiHeader(res, [pub]);
    res.json(pub);
  });
  app.get("/api/payables/invoices/:id/detail", async (req, res) => {
    try {
      const d = await invoiceDetail(db, String(req.params.id));
      if (!d) { res.status(404).json({ error: `no payables invoice ${req.params.id}` }); return; }
      const inv = apInvoice(db, String(req.params.id));
      aiHeader(res, inv ? [publicInvoice(inv)] : []);
      res.json(d);
    } catch (e) { fail(res, e); }
  });
  app.get("/api/payables/invoices/:id/document", (req, res) => {
    const inv = apInvoice(db, String(req.params.id));
    const doc = inv && (db.prepare("SELECT path, filename FROM ap_documents WHERE sha256 = ?").get(inv.doc_sha256) as { path: string; filename: string } | undefined);
    if (!doc) { res.status(404).json({ error: `no payables invoice ${req.params.id}` }); return; }
    // The document is the supplier's file: it may not run anything or load anything in this origin (red team round 2).
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    res.setHeader("Content-Disposition", `inline; filename="${doc.filename.replace(/[^\w.-]+/g, "_")}"`);
    res.type("application/pdf").send(readFileSync(doc.path));
  });
  app.get("/api/payables/insights", (_req, res) => { res.json(insights(db)); });
  // The transactions register (src/money/register.ts): read only. Filters: rail, currency, from, to, reconciliation, moved, q.
  const registerFilter = (q: Request["query"]): RegisterFilter => {
    const s = (k: string) => (typeof q[k] === "string" && q[k] !== "" ? String(q[k]).slice(0, 80) : undefined);
    const day = (k: string) => { const v = s(k); if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error(`${k} must be a day like 2026-11-30`); return v; };
    const moved = s("moved");
    return { rail: s("rail"), currency: s("currency"), from: day("from"), to: day("to"), reconciliation: s("reconciliation"), q: s("q"), ...(moved ? { moved: moved === "true" || moved === "yes" } : {}) };
  };
  const filtered = (req: Request) => { const r = transactionRegister(db); return { ...r, rows: filterRows(r.rows, registerFilter(req.query)) }; };
  app.get("/api/payables/transactions", (req, res) => {
    try { res.json(filtered(req)); } catch (e) { res.status(400).json({ error: (e as Error).message }); }
  });
  app.get("/api/payables/transactions/:id", (req, res) => {
    const row = transactionRegister(db).rows.find((r) => r.id === String(req.params.id));
    if (!row) { res.status(404).json({ error: "no such transaction" }); return; }
    res.json(row);
  });
  app.get("/api/payables/export/transactions.csv", (req, res) => {
    try { const r = filtered(req); res.type("text/csv").setHeader("Content-Disposition", 'attachment; filename="transactions.csv"'); res.send(registerCsv(r.rows)); } catch (e) { res.status(400).json({ error: (e as Error).message }); }
  });
  app.get("/api/payables/export/transactions.json", (req, res) => {
    try { const r = filtered(req); res.setHeader("Content-Disposition", 'attachment; filename="transactions.json"'); res.json(r); } catch (e) { res.status(400).json({ error: (e as Error).message }); }
  });
  app.get("/api/payables/export/journal.csv", (_req, res) => { res.type("text/csv").setHeader("Content-Disposition", 'attachment; filename="payables-journal.csv"'); res.send(journalCsv(apJournal(db))); });
  // A month's pack and the accountant's export of its journal (closing a month; src/ledger/pack.ts), read-only.
  const monthOf = (req: Request): string => {
    const m = String(req.params.month ?? "");
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) throw new Error("write the month as 2026-11");
    return m;
  };
  app.get("/api/payables/reports/:month/pack.pdf", async (req, res) => {
    let m: string;
    try { m = monthOf(req); } catch (e) { res.status(400).json({ error: (e as Error).message }); return; }
    // A month holding an entry written into it after it closed has no pack (src/ledger/periodLock.ts): 409, as its journal.
    try { assertMonthLocks(db, m); } catch (e) { if (e instanceof PeriodLockBreach) { res.status(409).json({ error: e.message }); return; } throw e; }
    const pdf = await monthPackPdf(process.env.KIT11_COMPANY ?? COMPANY, monthPack(db, m), langOf(req, res));
    res.type("application/pdf").setHeader("Content-Disposition", `attachment; filename="month-pack-${m}.pdf"`);
    res.send(pdf);
  });
  app.get("/api/payables/reports/:month/journal.csv", (req, res) => {
    let m: string;
    try { m = monthOf(req); } catch (e) { res.status(400).json({ error: (e as Error).message }); return; }
    let x: ReturnType<typeof accountantExport>;
    try { x = accountantExport(db, m); } catch (e) { if (e instanceof PeriodLockBreach) { res.status(409).json({ error: e.message }); return; } throw e; }
    res.type("text/csv").setHeader("Content-Disposition", `attachment; filename="journal-${m}.csv"`);
    res.send(accountantCsv(x));
  });
  app.get("/api/payables/reports/:month/journal.json", (req, res) => {
    let m: string;
    try { m = monthOf(req); } catch (e) { res.status(400).json({ error: (e as Error).message }); return; }
    let x: ReturnType<typeof accountantExport>;
    try { x = accountantExport(db, m); } catch (e) { if (e instanceof PeriodLockBreach) { res.status(409).json({ error: e.message }); return; } throw e; }
    res.type("application/json").setHeader("Content-Disposition", `attachment; filename="journal-${m}.json"`);
    res.send(accountantJson(x, (opts.inbox.now ?? (() => new Date()))()));
  });
  // The latest reconciliation with each outside book (npm run reconcile-books; src/accounting/reconcileBooks.ts), read-only.
  app.get("/api/payables/reconciliations", (_req, res) => { res.json({ reconciliations: latestReconciliations(db) }); });
  app.get("/api/payables/export/invoices.csv", (_req, res) => { res.type("text/csv").setHeader("Content-Disposition", 'attachment; filename="payables-invoices.csv"'); res.send(invoicesCsv(apInvoices(db))); });

  app.post("/api/payables/documents", express.raw({ type: () => true, limit: "16mb" }), async (req: Request, res: Response) => {
    try {
      let filename: string;
      try { filename = decodeURIComponent(String(req.headers["x-filename"] ?? "upload.pdf")).slice(0, 200); } catch {
        res.status(400).json({ error: "the file name is not valid percent-encoding; nothing was filed" });
        return;
      }
      const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      res.json(await ingestDocument(db, deps(), { bytes, filename, source: "upload" }));
    } catch (e) { fail(res, e); }
  });
  app.post("/api/payables/invoices/:id/pay", async (req, res) => {
    if (!opts.rail) { res.status(503).json({ error: "Airwallex sandbox keys are not set; the payment cannot be planned" }); return; }
    try {
      const id = String(req.params.id);
      const out = await payApInvoice(db, opts.rail, id, new Date(), opts.inbox.reader, { pressed: true });
      res.json(out.kind === "proposed" ? { kind: "proposed", proposal_id: out.proposal.proposal_id, invoice: publicInvoice(apInvoice(db, id)!) } : { kind: "escalated", reason: out.reason, invoice: publicInvoice(apInvoice(db, id)!) });
    } catch (e) { fail(res, e); }
  });
  // Several ready invoices, one Face ID (src/ap/batchPay.ts): each is planned as on its own, then one batch goes to the phone.
  app.post("/api/payables/batch", express.json({ limit: "10kb" }), async (req, res) => {
    if (!opts.rail) { res.status(503).json({ error: "Airwallex sandbox keys are not set; the payments cannot be planned" }); return; }
    try {
      const raw = (req.body ?? {}) as { ids?: unknown };
      const ids = Array.isArray(raw.ids) ? raw.ids.filter((x): x is string => typeof x === "string" && /^AP-\d{4,}$/.test(x)) : [];
      if (!Array.isArray(raw.ids) || ids.length !== raw.ids.length) { res.status(400).json({ error: "send the invoices to pay as ids like AP-0001" }); return; }
      const out = await payApInvoices(db, opts.rail, ids, new Date(), opts.inbox.reader);
      res.json({
        batch: out.batch && { proposal_id: out.batch.proposal_id, terms_sha256: out.batch.terms_sha256, count: out.planned.length },
        planned: out.planned, not_planned: out.notPlanned,
        invoices: ids.map((id) => apInvoice(db, id)).filter((x): x is NonNullable<typeof x> => !!x).map(publicInvoice),
      });
    } catch (e) {
      // Its payments were closed with it: their invoices are ready again at once (src/ap/batchPay.ts).
      if (e instanceof BatchRefused) try { await syncPayments(db, opts.inbox); } catch { /* the next sync does it */ }
      fail(res, e);
    }
  });
  // A person rejects the invoice: it is never paid. Never one filed for the CFO (that is decided on the phone) or paid.
  // When that ends a hold on another supplier's invoice (held as a possible copy of this one), it loosens the execution
  // guard, so it takes the person's name and the code shown in the terminal (X-PLAN-001; third review F2).
  app.post("/api/payables/invoices/:id/reject-code", (req, res) => {
    const id = String(req.params.id);
    const inv = apInvoice(db, id);
    if (!inv) { res.status(404).json({ error: `no payables invoice ${id}` }); return; }
    try {
      const code = issueCode(`reject:${id}`);
      notify(`Payables: the code to reject ${id} (${inv.vendor} ${inv.invoice_no}, ${inv.currency} ${inv.total}), which ends a hold on another supplier's invoice, is ${code}. It works once, for 10 minutes.`);
      res.json({ ok: true, shown: "in the terminal that runs this page" });
    } catch (e) { res.status(429).json({ error: (e as Error).message, code: "code_refused" }); }
  });
  app.post("/api/payables/invoices/:id/reject", express.json({ limit: "10kb" }), async (req, res) => {
    try {
      const b = (req.body ?? {}) as { reason?: unknown; by?: unknown; code?: unknown };
      const id = String(req.params.id);
      const by = { person: typeof b.by === "string" ? b.by : "", stepUp: () => takeCode(`reject:${id}`, b.code, () => true, "") };
      await rejectApInvoice(db, id, typeof b.reason === "string" ? b.reason : "", opts.inbox, opts.inbox.now?.() ?? new Date(), by);
      res.json(publicInvoice(apInvoice(db, id)!));
    } catch (e) { fail(res, e); }
  });
  // Two suppliers' invoices with the same number and total are both genuine (third review F5): a person who checked both
  // suppliers on contacts already on file releases the pair, with the code shown in the terminal.
  app.post("/api/payables/invoices/:id/release-copy-code", (req, res) => {
    const id = String(req.params.id);
    const inv = apInvoice(db, id);
    if (!inv) { res.status(404).json({ error: `no payables invoice ${id}` }); return; }
    try {
      const code = issueCode(`clone:${id}`);
      notify(`Payables: the code to release ${id} (${inv.vendor} ${inv.invoice_no}, ${inv.currency} ${inv.total}) and the other supplier's invoice with the same number and total is ${code}. It works once, for 10 minutes.`);
      res.json({ ok: true, shown: "in the terminal that runs this page" });
    } catch (e) { res.status(429).json({ error: (e as Error).message, code: "code_refused" }); }
  });
  app.post("/api/payables/invoices/:id/release-copy", express.json({ limit: "10kb" }), async (req, res) => {
    try {
      const b = (req.body ?? {}) as { other?: unknown; by?: unknown; note?: unknown; code?: unknown };
      const s = (v: unknown) => (typeof v === "string" ? v : "");
      const id = String(req.params.id);
      takeCode(`clone:${id}`, b.code, () => true, "");
      res.json(publicInvoice(await releaseCloneMatch(db, opts.inbox, id, s(b.other), { by: s(b.by), note: s(b.note), actor: "human" })));
    } catch (e) { fail(res, e); }
  });
  // After a "no match" from the payee's bank (third review F5): a person asks the bank again about one account on file,
  // once the supplier corrected its name or account, with the code shown in the terminal.
  app.post("/api/payables/payees/:id/ask-bank-code", (req, res) => {
    const id = String(req.params.id);
    try {
      const code = issueCode(`askbank:${id}`);
      notify(`Payables: the code to ask the payee's bank again about ${id} is ${code}. It works once, for 10 minutes.`);
      res.json({ ok: true, shown: "in the terminal that runs this page" });
    } catch (e) { res.status(429).json({ error: (e as Error).message, code: "code_refused" }); }
  });
  app.post("/api/payables/payees/:id/ask-bank", express.json({ limit: "10kb" }), async (req, res) => {
    try {
      const b = (req.body ?? {}) as { iban?: unknown; by?: unknown; code?: unknown };
      const s = (v: unknown) => (typeof v === "string" ? v : "");
      const id = String(req.params.id);
      const provider = opts.vop !== undefined ? opts.vop : await vopProviderFromEnv();
      if (!provider) { res.status(503).json({ error: "no Verification of Payee provider is set up (the Airwallex sandbox keys): the bank cannot be asked" }); return; }
      takeCode(`askbank:${id}`, b.code, () => true, "");
      const row = await askPayeeBankAgain(db, provider, { beneficiaryId: id, iban: s(b.iban), person: s(b.by) }, "human");
      res.json({ check_id: row.check_id, result: row.result, matched_name: row.matched_name, account_last4: row.account_last4 });
    } catch (e) { fail(res, e); }
  });
  // A person accepts a credit note they checked with the supplier: only then is it set against that supplier's invoices.
  // It changes what is paid, so like a supplier's verification it takes the code shown in the terminal that runs this
  // page (X-PLAN-001, ASVS V1.2.4: a step-up on the local pages too): a local process that can fetch the page's form
  // token cannot read the terminal, so it cannot accept a credit note on its own.
  app.post("/api/payables/invoices/:id/accept-credit-code", (req, res) => {
    const id = String(req.params.id);
    const inv = apInvoice(db, id);
    if (!inv) { res.status(404).json({ error: `no payables invoice ${id}` }); return; }
    if (inv.doc_kind !== "credit_note") { res.status(409).json({ error: `${id} is not a credit note` }); return; }
    if (inv.credit_accepted_at) { res.status(409).json({ error: `${id} is accepted already` }); return; }
    try {
      const code = issueCode(`credit:${id}`);
      notify(`Payables: the code to accept credit note ${id} (${inv.vendor} ${inv.invoice_no}, ${inv.currency} ${inv.total}) is ${code}. It works once, for 10 minutes.`);
      res.json({ ok: true, shown: "in the terminal that runs this page" });
    } catch (e) { res.status(429).json({ error: (e as Error).message, code: "code_refused" }); }
  });
  app.post("/api/payables/invoices/:id/accept-credit", express.json({ limit: "10kb" }), (req, res) => {
    try {
      const b = (req.body ?? {}) as { by?: unknown; note?: unknown; code?: unknown };
      const id = String(req.params.id);
      acceptCreditNote(db, id, typeof b.by === "string" ? b.by : "", typeof b.note === "string" ? b.note : "", opts.inbox.now?.() ?? new Date(), () => takeCode(`credit:${id}`, b.code, () => true, ""));
      res.json(publicInvoice(apInvoice(db, id)!));
    } catch (e) { fail(res, e); }
  });
  app.post("/api/payables/invoices/:id/supplier-request", (req, res) => {
    try { res.json(requestPayeeAddForInvoice(db, String(req.params.id), "human")); } catch (e) { fail(res, e); }
  });
  app.post("/api/payables/suppliers/:addId/verify-code", (req, res) => {
    const addId = String(req.params.addId);
    const add = db.prepare("SELECT vendor, status FROM payee_adds WHERE add_id = ?").get(addId) as { vendor: string; status: string } | undefined;
    if (!add) { res.status(404).json({ error: `no supplier request ${addId}` }); return; }
    if (add.status !== "REQUESTED") { res.status(409).json({ error: `${addId} is ${add.status.toLowerCase()}, not waiting for a verification` }); return; }
    try {
      const code = issueCode(`verify:${addId}`);
      notify(`Payables: the verification code for ${addId} (${add.vendor}) is ${code}. Type it on the page with the last four characters of the IBAN or account number you checked with the supplier. It works once, for 10 minutes.`);
      res.json({ ok: true, shown: "in the terminal that runs this page" });
    } catch (e) { res.status(429).json({ error: (e as Error).message, code: "code_refused" }); }
  });
  app.post("/api/payables/suppliers/:addId/verify", express.json({ limit: "10kb" }), (req, res) => {
    try {
      const b = (req.body ?? {}) as { by?: unknown; how?: unknown; street?: unknown; city?: unknown; postcode?: unknown; code?: unknown; iban_last4?: unknown };
      const s = (v: unknown) => (typeof v === "string" ? v : "");
      const addId = String(req.params.addId);
      // The person proves they are at this terminal (the code) and read the bank details back (the IBAN's last four).
      const add = db.prepare("SELECT add_id, iban, details_json FROM payee_adds WHERE add_id = ?").get(addId) as { add_id: string; iban: string; details_json: string | null } | undefined;
      const want = add ? readBackOf(openedAdd(db, add)) : "";
      takeCode(`verify:${addId}`, b.code, () => want.length === 4 && s(b.iban_last4).replace(/[\s-]/g, "").toUpperCase() === want,
        "the last four characters of the IBAN or account number are not those of this request: check the bank details with the supplier again");
      res.json(recordPayeeAddVerification(db, addId, { by: s(b.by), how: s(b.how), actor: "human", address: { street: s(b.street), city: s(b.city), postcode: s(b.postcode) } }));
    } catch (e) { fail(res, e); }
  });
  // "Not a duplicate": the same supplier and total as an earlier invoice under another number (monthly rent). A person
  // at this terminal clears it once; a match on the invoice number itself is never cleared (clearPossibleDuplicate). The
  // terminal shows each earlier invoice with the code, and the code clears those pairs and no other (22 Dec 2026).
  const shownTwins = new Map<string, string[]>();
  app.post("/api/payables/invoices/:id/not-duplicate-code", (req, res) => {
    const id = String(req.params.id);
    const inv = apInvoice(db, id);
    if (!inv) { res.status(404).json({ error: `no payables invoice ${id}` }); return; }
    try {
      const code = issueCode(`dup:${id}`);
      const pairs = inv.findings.filter((f) => f.code === "possible_duplicate" && f.twin_of);
      shownTwins.set(id, pairs.map((f) => f.twin_of!));
      for (const f of pairs) notify(`Payables: ${id} waits on ${f.detail}`);
      notify(`Payables: the code to clear ${id} (${inv.vendor} ${inv.invoice_no}, ${inv.currency} ${inv.total}) as not a duplicate is ${code}. It works once, for 10 minutes.`);
      res.json({ ok: true, shown: "in the terminal that runs this page" });
    } catch (e) { res.status(429).json({ error: (e as Error).message, code: "code_refused" }); }
  });
  app.post("/api/payables/invoices/:id/not-duplicate", express.json({ limit: "10kb" }), async (req, res) => {
    try {
      const b = (req.body ?? {}) as { by?: unknown; note?: unknown; code?: unknown };
      const s = (v: unknown) => (typeof v === "string" ? v : "");
      const id = String(req.params.id);
      takeCode(`dup:${id}`, b.code, () => true, "");
      res.json(await clearPossibleDuplicate(db, opts.inbox, id, { by: s(b.by), note: s(b.note), actor: "human", twins: shownTwins.get(id) ?? [] }));
    } catch (e) { fail(res, e); }
  });
  app.post("/api/payables/suppliers/:addId/propose", async (req, res) => {
    try {
      const names = opts.payeeNames !== undefined ? opts.payeeNames : await payeeVerifierFromEnv();
      res.json(await checkThenProposePayeeAdd(db, names, String(req.params.addId), "human"));
    } catch (e) { fail(res, e); }
  });
  app.post("/api/payables/sync", async (_req, res) => {
    try {
      const paid = await syncPayments(db, opts.inbox);
      const checked = await recheck(db, opts.inbox);
      res.json({ changed: [...paid, ...checked.filter((x) => x.status !== "needs_vendor")].map((x) => ({ id: x.id, status: x.status })) });
    } catch (e) { fail(res, e); }
  });
  localEnd(app);
  return app;
}
