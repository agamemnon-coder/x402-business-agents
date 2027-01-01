// The pane in Outlook, Word, Excel and PowerPoint (./teamsPane.ts is its page; the design: infra/azure/services/teams.md): a person whose
// account is tied hands in the document they have open, the invoice of the mail beside it, or a pile of files or mails, one after the
// other. Each goes in through the very route a person's upload takes (../../src/engine/routes.ts POST /v1/engine/documents), so the
// agreement and the list of made-up companies, the month's number of invoices, the room, the malware scan and the checks are the same
// ones, and the same file again is the invoice that is there.
//
// What this adds is who asks: Microsoft's token (./teamsToken.ts), the tie (./teamsTies.ts), and a right cut down to reading and handing
// in. No approval, payment or setting takes this token, and the caller made of it here holds no right to any. It came with a Microsoft
// sign-in and no passkey, so an owner's own tick for uploads in the portal (../../src/ownReadConsent.ts) does not count for it.
//
// And whether anybody looked at who sent it. Everything that comes in here is held until a person did (came_unseen), except two things
// a person has in front of them: a document that is open in Word, Excel or PowerPoint or the one file they chose there, and the invoice of the one mail beside the pane, where that mail's
// own headers say that its sender passed. Those headers come from the person's machine: they can add a hold (a sender that did not
// pass: sender_unverified) and lift none. More than LOOKS a minute is no looking, whatever the pane says.
import { z } from "zod";
import { cappedText } from "../../../src/lib/cappedBody.js";
import { EML_MIN_IMAGE_BYTES, parseEml } from "../../../src/lib/eml.js";
import { headersOf, mailAuthRecord, senderAuthOf, senderAuthWords } from "../../../src/lib/mailAuth.js";
import { MAX_EMAIL_ATTACHMENTS } from "../../../src/ap/inbox.js";
import { looksLikeXml } from "../../../src/ap/peppol.js";
import { clean } from "../../../src/workplace/http.js";
import { ROUTES } from "../../src/app.js";
import { hasScope, scopesOf, withinRate, type Caller } from "../../src/auth.js";
import { NL_EXACT } from "../../src/consoleNl.js";
import { randomToken, sha256Hex } from "../../src/crypto.js";
import { noteEngineCompany } from "../../src/edge/autopilot.js";
import { SlowDown } from "../../src/engine/api.js";
import { DOCUMENT_MAX_BYTES, UPLOAD_BODY_MAX_BYTES } from "../../src/engine/routes.js";
import { PilotRefused } from "../../src/pilot.js";
import { isGateRefusal, ownInvoicesRefusal, TRANSFER_MISSING } from "../../src/pilotAgreement.js";
import { BadRequest, FileRefused } from "../../src/read.js";
import { QuotaExceeded } from "../../src/storageQuota.js";
import type { Sql } from "../../src/store.js";
import { TenantDb } from "../../src/tenant.js";
import { liveAnswer, officeAnswer } from "./officeAnswer.js";
import { cellRoutes } from "./officeCells.js";
import { cellsJs, cellsMetadata } from "./officeCellsJs.js";
import { excelRoutes } from "./officeExcel.js";
import { moreRoutes } from "./officeMore.js";
import { officeSay, type OfficeWord } from "./officeWords.js";
import type { Share } from "./teams.js";
import { PANE_ICONS } from "./teamsIcons.gen.js";
import { CELLS_JS, CELLS_JSON, paneHeaders, panePage, type PaneFor } from "./teamsPane.js";
import { langOf } from "./teamsTab.js";
import type { Tied } from "./teamsTies.js";
import { PANE_CLIENTS } from "./teamsToken.js";
import { pageOf } from "./teamsView.js";
import type { Lang } from "./teamsWords.js";

type Route = (typeof ROUTES)[number];
export type Ctx = Parameters<Route["run"]>[0];

export interface OutlookDeps { sql: Sql; origin: string; /** Whose account the request's token is of; or the answer that refuses it. */ who(c: Ctx, programs: ReadonlySet<string>, share?: Share): Promise<Tied | Response> }

export const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
/**
 * `looked`: what the person has open: the document itself, or the mail this is attached to. Left out: nobody looked, and the invoice is held for
 * that. `headers`: what the open mail's server wrote about its sender (the fields of SENDER_FIELDS), read here and not kept.
 */
const Sent = z.object({ name: z.string().max(1_000), base64: z.string().min(1).max(UPLOAD_BODY_MAX_BYTES), looked: z.enum(["document", "mail"]).optional(), headers: z.string().max(64_000).optional() }).strict();
const Mail = z.object({ base64: z.string().min(1).max(UPLOAD_BODY_MAX_BYTES) }).strict();
/** The upload's own answer, as far as it is read here. */
const Filed = z.object({ kind: z.string(), sha256: z.string().regex(/^[0-9a-f]{64}$/), invoice: z.object({ id: z.string() }).nullable() });
/** What one person, and one company, may send in a minute and in a day (UTC). A pile of a hundred is five minutes' work for the engine, never a flood. */
export const SENDS = 20, SENDS_COMPANY = 40, DAY_PERSON = 300, DAY_COMPANY = 600;
/** How many invoices a person can have looked at in a minute; and how many one company's engine works on at once for this pane. */
export const LOOKS = 6, AT_ONCE = 3;
/** Following one paper while Purser reads it: its own share, so that it takes none of the sending. */
const FOLLOW: Share = { of: "teams-live", address: 400, person: 100 }, HAND: Share = { of: "teams-hand", address: 200, person: 60 };

/** A PDF, an XML or a photo by its first bytes, whatever its name or its mail says; null: none of them. */
type FileKind = "pdf" | "xml" | "png" | "jpg";
const MIME: Record<FileKind, string> = { pdf: "application/pdf", xml: "application/xml", png: "image/png", jpg: "image/jpeg" };
export function kindOf(base64: string): FileKind | null {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return null;
  const head = Buffer.from(base64.slice(0, 96), "base64");
  // A picture as small as a logo is none of an invoice, as in a mail that comes in (../../../src/lib/eml.ts).
  const photo = base64.length * 3 / 4 >= EML_MIN_IMAGE_BYTES;
  return head.toString("latin1", 0, 5) === "%PDF-" ? "pdf" : photo && head.toString("hex", 0, 8) === "89504e470d0a1a0a" ? "png" : photo && head.toString("hex", 0, 3) === "ffd8ff" ? "jpg" : looksLikeXml(head) ? "xml" : null;
}
/** The file's name, a word from outside: without hidden characters, and with the ending of what it is, so no name makes a mail or anything else of it. */
export function fileName(name: string, kind: FileKind): string {
  const n = clean(name, 180) || "invoice";
  return n.toLowerCase().endsWith(`.${kind}`) || (kind === "jpg" && /\.jpeg$/i.test(n)) ? n : `${n}.${kind}`;
}

/** The fields of a mail that say what its server made of its sender. */
export const SENDER_FIELDS = ["authentication-results", "arc-authentication-results", "from"] as const;
/**
 * What the open mail's headers come to. They were written on the person's machine as far as anybody here can know, so a pass is worth no more
 * than that nothing is added; a result that is no pass holds the invoice in the mailbox's own way; no result at all: nobody knows, and it is held.
 */
export function mailSays(headers: string): NonNullable<Caller["holds"]> {
  const raw = Buffer.from(`${headers.replace(/\r?\n(?:[ \t]*\r?\n)+/g, "\r\n")}\r\n\r\n`, "utf8"), by = mailAuthRecord(raw, { trusted: [], required: false }).mail_auth_by;
  if (by === undefined) return { unseen: true };
  // Any server's "no" holds it. A "yes" counts only in the form of Microsoft's own servers, which write the results without a name before
  // them or with their own: under another name, where the mailbox's server added nothing, it may be the sender who wrote it.
  const said = senderAuthOf(raw, by), microsoft = by === "mx.microsoft.com" || /^(?:spf|dkim|dmarc|arc|compauth)=/.test(by);
  return said.verdict === "pass" ? (microsoft ? {} : { unseen: true }) : { sender: said.verdict === "fail" ? senderAuthWords(said) : "fail (the mail's own headers could not be read)" };
}

/** Who hands it in, for the upload's own code: this person, with reading and handing in and nothing more, and what is known of how it came. */
const asPerson = (t: Tied, holds?: Caller["holds"]): Caller => ({ tenantId: t.tenant_id, kind: "session", principal: t.user_id, user: t.user_id, role: t.role, scopes: new Set(["read", "ap"]), via: "oidc", ...(holds ? { holds } : {}) });
/** Whether this person may hand in an invoice in Purser itself (an owner may, a CFO does not). */
const handsIn = (t: Tied): boolean => hasScope(scopesOf(t.role, { companyHasCfo: false }), "ap");

/** What the upload refused, as the pane says it: the same status and code as the upload in Purser. Null: no refusal, but something that went wrong. */
function refusal(e: unknown, l: Lang): Response | null {
  const own = (status: number, code: string, k: OfficeWord) => json(status, { code, say: officeSay(l, k) });
  // Purser's own whole sentence, which the console shows too; its Dutch is there under the English.
  const same = (status: number, code: string, en: string, k: OfficeWord) => json(status, { code, say: l === "en" ? en : NL_EXACT[en] ?? officeSay(l, k) });
  if (isGateRefusal(e)) return l === "nl" && !NL_EXACT[e.message] ? json(e.status, { code: e.code, say: NL_EXACT[TRANSFER_MISSING] ?? officeSay(l, "no_more") }) : same(e.status, e.code, e.message, "no_more");
  if (e instanceof PilotRefused) return own(e.status, e.code, e.code === "invoice_quota" ? "quota" : "no_more");
  if (e instanceof FileRefused) return same(e.status, e.status === 422 ? "file" : "away", e.message, "not_invoice");
  if (e instanceof QuotaExceeded) return own(e.status, "storage_full", "full");
  if (e instanceof BadRequest) return own(e.status, "not_invoice", "not_invoice");
  return null;
}

/** What came of one file: the invoice's id and the file's hash as Purser keeps it, and whether it was there; or the answer that refuses it. */
export type HandedIn = { id: string | null; sha256: string; there: boolean };
export interface Pane {
  lang(c: Ctx, t?: Tied): Lang;
  /** A person who may hand in here; or why not. */
  person(c: Ctx, share?: Share): Promise<Tied | Response>;
  /** The request's body, no larger than an upload's; or the answer that refuses it. */
  body<T>(c: Ctx, l: Lang, schema: z.ZodType<T>, most?: number): Promise<T | Response>;
  handIn(c: Ctx, t: Tied, l: Lang, file: { name: string; base64: string }, holds: NonNullable<Caller["holds"]>): Promise<HandedIn | Response>;
}

export function paneOf(d: OutlookDeps): Pane {
  const { sql, origin } = d, under = new Map<string, number>();
  const lang: Pane["lang"] = (c, t) => { const q = c.url.searchParams.get("lang"); return q ? langOf(q) : t?.lang ?? "en"; };
  const no = (l: Lang, status: number, code: string, k: OfficeWord, more: object = {}) => json(status, { code, say: officeSay(l, k, { n: SENDS }), ...more });
  return {
    lang,
    person: async (c, share = HAND) => { const t = await d.who(c, PANE_CLIENTS, share); return t instanceof Response || handsIn(t) ? t : json(403, { code: "role", say: officeSay(lang(c, t), "role") }); },
    body: async (c, l, schema, most = UPLOAD_BODY_MAX_BYTES) => {
      if (!/^application\/json\s*(?:;|$)/i.test(c.req.headers.get("content-type") ?? "")) return no(l, 400, "body", "not_invoice");
      const text = await cappedText(c.req, most);
      if (text === null) return no(l, 413, "too_large", "large");
      let raw: unknown = null;
      try { raw = JSON.parse(text); } catch { /* does not fit, below */ }
      const b = schema.safeParse(raw);
      return b.success ? b.data : no(l, 400, "not_invoice", "not_invoice");
    },
    handIn: async (c, t, l, file, holds) => {
      const kind = kindOf(file.base64), company = t.tenant_id;
      if (!kind) return no(l, 400, "not_invoice", "not_invoice");
      if (Math.floor(file.base64.length * 3 / 4) - 2 > DOCUMENT_MAX_BYTES) return no(l, 413, "too_large", "large");
      if (!(await withinRate(sql, `teams-day:${company}:${t.user_id}`, c.now, { windowSec: 86_400, max: DAY_PERSON })) || !(await withinRate(sql, `teams-day:${company}`, c.now, { windowSec: 86_400, max: DAY_COMPANY }))) return no(l, 429, "day", "day");
      // The engine takes one action after the other: what waits before it waits here, and is asked again (`again_ms`).
      if ((under.get(company) ?? 0) >= AT_ONCE) return no(l, 429, "limit", "busy", { again_ms: 3_000 });
      under.set(company, (under.get(company) ?? 0) + 1);
      try {
        const upload = ROUTES.find((r) => r.method === "POST" && r.path === "/v1/engine/documents")!, db = new TenantDb(sql, company), at = new URL("/v1/engine/documents", origin);
        // As the router does for each write to a company's engine (../../src/app.ts).
        await noteEngineCompany(sql, company, c.now);
        let r: Response;
        try {
          r = await upload.run({ ...c, params: [], caller: asPerson(t, holds), db, url: at, req: new Request(at, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ filename: fileName(file.name, kind), mime: MIME[kind], base64: file.base64 }) }) });
        } catch (e) {
          const said = refusal(e, l);
          if (!said) throw e;
          // The month's number is asked for before the file is looked at. One that is there already takes no place in it.
          const sha256 = await sha256Hex(new Uint8Array(Buffer.from(file.base64, "base64")));
          const was = e instanceof PilotRefused && !isGateRefusal(e) ? await db.one<{ id: string }>("invoices", { doc_sha256: sha256 }) : null;
          return was ? { id: was.id, sha256, there: true } : said;
        }
        const out = r.ok ? Filed.safeParse(await r.json()) : null;
        if (!out?.success) return no(l, r.ok ? 502 : r.status, "failed", "no_more");
        return { id: out.data.invoice?.id ?? null, sha256: out.data.sha256, there: out.data.kind === "duplicate_document" };
      } finally { const left = (under.get(company) ?? 1) - 1; if (left > 0) under.set(company, left); else under.delete(company); }
    },
  };
}

export function outlookRoutes(d: OutlookDeps): Route[] {
  const { sql, origin } = d, pane = paneOf(d);
  const page = (of: PaneFor, cells = false) => async (c: Ctx): Promise<Response> => { const nonce = randomToken(16); return new Response(panePage({ origin, nonce, lang: langOf(c.url.searchParams.get("lang")), cells }), { status: 200, headers: paneHeaders(nonce, of) }); };
  // The same for everybody and nothing of a company: Excel in a browser fetches them from its own address, so any page may read them.
  const open = (type: string, body: string) => async (): Promise<Response> => new Response(body, { status: 200, headers: { "content-type": `${type}; charset=utf-8`, "cache-control": "public, max-age=3600", "access-control-allow-origin": "*", "cross-origin-resource-policy": "cross-origin", "x-content-type-options": "nosniff" } });
  return [
    { method: "GET", path: "/v1/teams/outlook", summary: "The page of Purser's pane beside a mail in Outlook. It holds nothing of a company; only Outlook may show it in a frame.", need: "public", run: page("outlook") },
    { method: "GET", path: "/v1/teams/office", summary: "The same page for Word, Excel and PowerPoint. It holds nothing of a company; only those may show it in a frame.", need: "public", run: page("office") },
    { method: "GET", path: "/v1/teams/excel", summary: "The same page for Excel, with the script of Purser's functions (=PURSER.DUE() and the others), which Excel keeps running while the workbook is open. It holds nothing of a company.", need: "public", run: page("office", true) },
    { method: "GET", path: CELLS_JSON, summary: "The list of Purser's functions as Excel reads it: names, words and parameters. The same for everybody.", need: "public", run: open("application/json", JSON.stringify(cellsMetadata(origin))) },
    { method: "GET", path: CELLS_JS, summary: "The script of Purser's functions in Excel. The same for everybody; it asks GET /v1/teams/outlook/cells with the token Excel gives it.", need: "public", run: open("text/javascript", cellsJs(origin)) },
    { method: "GET", path: "/v1/teams/outlook/icon/{size}", summary: "Purser's mark for its button in Outlook, Word, Excel and PowerPoint: a PNG of 16, 32 or 80 pixels.", need: "public", run: async (c) => {
      const png = Object.hasOwn(PANE_ICONS, c.params[0]!) ? PANE_ICONS[c.params[0] as keyof typeof PANE_ICONS] : null;
      return png ? new Response(new Uint8Array(Buffer.from(png, "base64")), { status: 200, headers: { "content-type": "image/png", "cache-control": "public, max-age=86400" } }) : json(404, { error: "no such size" });
    } },
    { method: "GET", path: "/v1/teams/outlook/me", summary: "Whether the person whose account this is may hand an invoice in from Outlook, Word, Excel or PowerPoint now: { may, who, code?, say? }; who: a mark of this person that means nothing elsewhere. Authorization: Bearer <the token the program gives the pane>, for an account tied in Purser. It only reads.", need: "public", run: async (c) => {
      const t = await pane.person(c);
      if (t instanceof Response) return t;
      const shut = await ownInvoicesRefusal(sql, t.tenant_id, c.now);
      return shut ? refusal(shut, pane.lang(c, t))! : json(200, { may: true, who: (await sha256Hex(`purser/office-pane/v1\0${t.tenant_id}\0${t.user_id}`)).slice(0, 16) });
    } },
    { method: "POST", path: "/v1/teams/outlook/send", summary: `One file, handed in as this person's upload: { name, base64, looked?, headers? }, a PDF, a photo or an e-invoice (XML) of at most 15 MB. Authorization as on /v1/teams/outlook/me. The same agreement, limits, scan and checks as POST /v1/engine/documents, and the same file again answers the invoice that is there. looked: "document" (it is open in Word, Excel or PowerPoint, or it is the one file a person chose there) or "mail" (it is attached to the mail that is open; headers: what that mail's server wrote about its sender). Without it, for more than ${LOOKS} a minute, and for a mail whose headers say nothing, the invoice is held until a person looked at it (came_unseen); one whose headers show no pass is held for its sender. Nothing here lifts a hold. At most ${SENDS} a minute and ${DAY_PERSON} a day. Answers { kind (new or there), doc, answer: the verdict, the paper, the checks and why }. It approves and pays nothing.`, need: "public", run: async (c) => {
      const t = await pane.person(c);
      if (t instanceof Response) return t;
      const l = pane.lang(c, t), company = t.tenant_id;
      if (!(await withinRate(sql, `teams-send:${company}:${t.user_id}`, c.now, { windowSec: 60, max: SENDS })) || !(await withinRate(sql, `teams-send:${company}`, c.now, { windowSec: 60, max: SENDS_COMPANY }))) return json(429, { code: "limit", say: officeSay(l, "busy", { n: SENDS }), again_ms: 60_000 - c.now.getTime() % 60_000 + 500 });
      const b = await pane.body(c, l, Sent);
      if (b instanceof Response) return b;
      const looks = b.looked !== undefined && await withinRate(sql, `teams-looks:${company}:${t.user_id}`, c.now, { windowSec: 60, max: LOOKS });
      // One rule, and all it does is hold.
      const mail = b.headers === undefined ? null : mailSays(b.headers), holds: NonNullable<Caller["holds"]> = { ...(!looks || (b.looked === "mail" && (!mail || mail.unseen)) ? { unseen: true as const } : {}), ...(mail?.sender ? { sender: mail.sender } : {}) };
      const r = await pane.handIn(c, t, l, b, holds);
      if (r instanceof Response) return r;
      const answer = r.id ? await officeAnswer(sql, { tenantId: company, role: t.role }, r.id, { now: c.now, lang: l, origin, there: r.there }) : null;
      return json(200, { kind: r.there ? "there" : "new", doc: r.sha256.slice(0, 16), url: r.id ? pageOf(origin, r.id) : `${origin}/#/invoices`, answer });
    } },
    { method: "GET", path: "/v1/teams/outlook/live", summary: "What the engine did with one file while it is read: ?doc=<the first 16 of its SHA-256>&after=<next of the answer before>: { next, stage, rows, more }, each row a step or a check in words, of this file only. Without after: where to begin. Authorization as on /v1/teams/outlook/me. It only reads.", need: "public", run: async (c) => {
      const t = await pane.person(c, FOLLOW);
      if (t instanceof Response) return t;
      const q = c.url.searchParams, doc = q.get("doc") ?? "", after = q.get("after"), engine = c.env.engine?.(t.tenant_id);
      if (!/^[0-9a-f]{16}$/.test(doc) || (after !== null && !/^\d{1,15}$/.test(after))) return json(400, { error: "doc is the first 16 of a file's SHA-256, after a number", code: "body" });
      if (!engine) return json(404, { error: "the engine is not switched on for this cloud", code: "away" });
      try { return json(200, after === null ? { next: await engine.newestEvent(), stage: "", rows: [], more: false } : await liveAnswer(engine, doc, Number(after), pane.lang(c, t))); } catch (e) {
        if (e instanceof SlowDown) return json(429, { error: "too many requests", code: "limit", again_ms: e.retryMs });
        throw e;
      }
    } },
    { method: "POST", path: "/v1/teams/outlook/unpack", summary: `A mail that was dropped on the pane, as Outlook hands it over: { base64 } of an .eml of at most 15 MB. Answers { files: [{ name, base64 }], left, headers }: the PDFs, photos and e-invoices attached to it, ${MAX_EMAIL_ATTACHMENTS} at most, how many other attachments there are, and what its server wrote about its sender. Nothing is kept or handed in: the pane sends each file on, and each is held until a person looked at it. Authorization as on /v1/teams/outlook/me.`, need: "public", run: async (c) => {
      const t = await pane.person(c);
      if (t instanceof Response) return t;
      const l = pane.lang(c, t), b = await pane.body(c, l, Mail);
      if (b instanceof Response) return b;
      const raw = /^[A-Za-z0-9+/]+={0,2}$/.test(b.base64) ? Buffer.from(b.base64, "base64") : Buffer.alloc(0), m = parseEml(raw), all = [...m.attachments, ...m.xml], files = all.slice(0, MAX_EMAIL_ATTACHMENTS).map((a) => ({ name: clean(a.filename, 180), base64: a.bytes.toString("base64") })).filter((f) => f.base64 && kindOf(f.base64));
      if (!files.length) return json(400, { code: "mail_empty", say: officeSay(l, "mail_empty") });
      const headers = headersOf(raw).filter((h) => (SENDER_FIELDS as readonly string[]).includes(h.name)).map((h) => `${h.name}: ${h.value}`).join("\r\n");
      return json(200, { files, left: all.length - files.length + m.other.filter((n) => !m.xml.some((x) => x.filename === n)).length, headers: headers.length > 64_000 ? "" : headers });
    } },
    ...excelRoutes(d, pane),
    ...cellRoutes(d),
    ...moreRoutes(d, pane),
  ];
}
