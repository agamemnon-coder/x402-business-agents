// The pane beside a mail in Outlook (./teamsPane.ts is its page; the design: infra/azure/services/teams.md): a person whose account is tied
// sends one attachment of the mail they have open to Purser. It goes in through the very route a person's upload takes
// (../../src/engine/routes.ts POST /v1/engine/documents), so the agreement and the list of made-up companies, the month's number of
// invoices, the room, the malware scan and the checks are the same ones, and the same file again is the invoice that is there.
//
// What this adds is who asks: Outlook's token (./teamsToken.ts), the tie (./teamsTies.ts), and a right cut down to reading and handing
// in. No approval, payment or setting takes this token, and the caller made of it here holds no right to any. It came with a Microsoft
// sign-in and no passkey, so an owner's own tick for uploads in the portal (../../src/ownReadConsent.ts) does not count for it.
import { z } from "zod";
import { cappedText } from "../../../src/lib/cappedBody.js";
import { looksLikeXml } from "../../../src/ap/peppol.js";
import { clean } from "../../../src/workplace/http.js";
import { ROUTES } from "../../src/app.js";
import { hasScope, scopesOf, withinRate, type Caller } from "../../src/auth.js";
import { NL_EXACT } from "../../src/consoleNl.js";
import { randomToken, sha256Hex } from "../../src/crypto.js";
import { noteEngineCompany } from "../../src/edge/autopilot.js";
import { DOCUMENT_MAX_BYTES, UPLOAD_BODY_MAX_BYTES } from "../../src/engine/routes.js";
import { PilotRefused } from "../../src/pilot.js";
import { isGateRefusal, ownInvoicesRefusal, TRANSFER_MISSING } from "../../src/pilotAgreement.js";
import { BadRequest, FileRefused } from "../../src/read.js";
import { QuotaExceeded } from "../../src/storageQuota.js";
import type { Sql } from "../../src/store.js";
import { TenantDb } from "../../src/tenant.js";
import { PANE_ICONS } from "./teamsIcons.gen.js";
import { paneHeaders, panePage } from "./teamsPane.js";
import { langOf } from "./teamsTab.js";
import type { Tied } from "./teamsTies.js";
import { PANE_CLIENTS } from "./teamsToken.js";
import { pageOf, paymentsOf, rowOf } from "./teamsView.js";
import { paneSay, type Lang, type PaneWord } from "./teamsWords.js";

type Route = (typeof ROUTES)[number];
type Ctx = Parameters<Route["run"]>[0];

export interface OutlookDeps { sql: Sql; origin: string; /** Whose account the request's token is of; or the answer that refuses it. */ who(c: Ctx, programs: ReadonlySet<string>): Promise<Tied | Response> }

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const Sent = z.object({ name: z.string().max(1_000), base64: z.string().min(1).max(UPLOAD_BODY_MAX_BYTES) }).strict();
/** The upload's own answer, as far as it is read here. */
const Filed = z.object({ kind: z.string(), invoice: z.object({ id: z.string() }).nullable() });
/** What one person may send in a minute. */
const SENDS = 20;

/** A PDF or an XML by its first bytes, whatever its name or its mail says; null: neither. */
function kindOf(base64: string): "pdf" | "xml" | null {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return null;
  const head = Buffer.from(base64.slice(0, 96), "base64");
  return head.toString("latin1", 0, 5) === "%PDF-" ? "pdf" : looksLikeXml(head) ? "xml" : null;
}
/** The file's name, a word from outside: without hidden characters, and with the ending of what it is, so no name makes a mail or anything else of it. */
export function fileName(name: string, kind: "pdf" | "xml"): string {
  const n = clean(name, 180) || "invoice";
  return n.toLowerCase().endsWith(`.${kind}`) ? n : `${n}.${kind}`;
}

/** Who hands it in, for the upload's own code: this person, with reading and handing in and nothing more. */
const asPerson = (t: Tied): Caller => ({ tenantId: t.tenant_id, kind: "session", principal: t.user_id, user: t.user_id, role: t.role, scopes: new Set(["read", "ap"]), via: "oidc" });
/** Whether this person may hand in an invoice in Purser itself (an owner may, a CFO does not). */
const handsIn = (t: Tied): boolean => hasScope(scopesOf(t.role, { companyHasCfo: false }), "ap");

/** What the upload refused, as the pane says it: the same status and code as the upload in Purser. Null: no refusal, but something that went wrong. */
function refusal(e: unknown, l: Lang): Response | null {
  const own = (status: number, code: string, k: PaneWord) => json(status, { code, say: paneSay(l, k) });
  // Purser's own whole sentence, which the console shows too; its Dutch is there under the English.
  const same = (status: number, code: string, en: string, k: PaneWord) => json(status, { code, say: l === "en" ? en : NL_EXACT[en] ?? paneSay(l, k) });
  if (isGateRefusal(e)) return l === "nl" && !NL_EXACT[e.message] ? json(e.status, { code: e.code, say: NL_EXACT[TRANSFER_MISSING] ?? paneSay(l, "no_more") }) : same(e.status, e.code, e.message, "no_more");
  if (e instanceof PilotRefused) return own(e.status, e.code, e.code === "invoice_quota" ? "quota" : "no_more");
  if (e instanceof FileRefused) return same(e.status, e.status === 422 ? "file" : "away", e.message, "not_invoice");
  if (e instanceof QuotaExceeded) return own(e.status, "storage_full", "full");
  if (e instanceof BadRequest) return own(e.status, "not_invoice", "not_invoice");
  return null;
}

export function outlookRoutes(d: OutlookDeps): Route[] {
  const { sql, origin } = d;
  const lang = (c: Ctx, t?: Tied): Lang => { const q = c.url.searchParams.get("lang"); return q ? langOf(q) : t?.lang ?? "en"; };
  /** A person who may hand in here; or why not. */
  const person = async (c: Ctx): Promise<Tied | Response> => {
    const t = await d.who(c, PANE_CLIENTS);
    return t instanceof Response || handsIn(t) ? t : json(403, { code: "role", say: paneSay(lang(c, t), "role") });
  };
  return [
    { method: "GET", path: "/v1/teams/outlook", summary: "The page of Purser's pane beside a mail in Outlook. It holds nothing of a company; only Outlook may show it in a frame.", need: "public", run: async (c) => {
      const nonce = randomToken(16);
      return new Response(panePage({ origin, nonce, lang: langOf(c.url.searchParams.get("lang")) }), { status: 200, headers: paneHeaders(nonce) });
    } },
    { method: "GET", path: "/v1/teams/outlook/icon/{size}", summary: "Purser's mark for its button in Outlook: a PNG of 16, 32 or 80 pixels.", need: "public", run: async (c) => {
      const png = Object.hasOwn(PANE_ICONS, c.params[0]!) ? PANE_ICONS[c.params[0] as keyof typeof PANE_ICONS] : null;
      return png ? new Response(new Uint8Array(Buffer.from(png, "base64")), { status: 200, headers: { "content-type": "image/png", "cache-control": "public, max-age=86400" } }) : json(404, { error: "no such size" });
    } },
    { method: "GET", path: "/v1/teams/outlook/me", summary: "Whether the person whose account this is may send an invoice in from Outlook now: { may, code?, say? }. Authorization: Bearer <the token Outlook gives the pane>, for an account tied in Purser. It only reads.", need: "public", run: async (c) => {
      const t = await person(c);
      if (t instanceof Response) return t;
      const shut = await ownInvoicesRefusal(sql, t.tenant_id, c.now);
      return shut ? refusal(shut, lang(c, t))! : json(200, { may: true });
    } },
    { method: "POST", path: "/v1/teams/outlook/send", summary: "One attachment of the open mail, handed in as this person's upload: { name, base64 }, a PDF or an e-invoice (XML) of at most 15 MB. Authorization as on /v1/teams/outlook/me. The same agreement, limits, scan and checks as POST /v1/engine/documents, and the same file again answers the invoice that is there. Answers { kind (new or there), tag, row, say, url }. It approves and pays nothing.", need: "public", run: async (c) => {
      const t = await person(c);
      if (t instanceof Response) return t;
      const l = lang(c, t), no = (status: number, code: string, k: PaneWord) => json(status, { code, say: paneSay(l, k) });
      if (!(await withinRate(sql, `teams-send:${t.tenant_id}:${t.user_id}`, c.now, { windowSec: 60, max: SENDS }))) return no(429, "limit", "busy");
      if (!/^application\/json\s*(?:;|$)/i.test(c.req.headers.get("content-type") ?? "")) return no(400, "body", "not_invoice");
      const text = await cappedText(c.req, UPLOAD_BODY_MAX_BYTES);
      if (text === null) return no(413, "too_large", "large");
      let raw: unknown = null;
      try { raw = JSON.parse(text); } catch { /* does not fit, below */ }
      const b = Sent.safeParse(raw), kind = b.success ? kindOf(b.data.base64) : null;
      if (!b.success || !kind) return no(400, "not_invoice", "not_invoice");
      if (Math.floor(b.data.base64.length * 3 / 4) - 2 > DOCUMENT_MAX_BYTES) return no(413, "too_large", "large");
      c.audit.tenant = t.tenant_id; c.audit.actor = t.user_id;
      const upload = ROUTES.find((r) => r.method === "POST" && r.path === "/v1/engine/documents")!;
      // As the router does for each write to a company's engine (../../src/app.ts).
      await noteEngineCompany(sql, t.tenant_id, c.now);
      /** What the checks say, in the tab's own words, out of the company's own rows; a row that is not there yet is not guessed. */
      const said = async (there: boolean, id: string | null): Promise<Response> => {
        const p = id ? (await paymentsOf(sql, { tenantId: t.tenant_id, role: t.role }, c.now, [id])).items.find((x) => x.id === id) : null;
        return json(200, { kind: there ? "there" : "new", tag: paneSay(l, there ? "there" : "new"), row: p ? rowOf(p, { now: c.now, lang: l, origin }) : null, say: p ? "" : paneSay(l, "look"), url: id ? pageOf(origin, id) : `${origin}/#/invoices` });
      };
      const db = new TenantDb(sql, t.tenant_id);
      let r: Response;
      try {
        r = await upload.run({ ...c, params: [], caller: asPerson(t), db, url: new URL("/v1/engine/documents", origin),
          req: new Request(new URL("/v1/engine/documents", origin), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ filename: fileName(b.data.name, kind), mime: kind === "pdf" ? "application/pdf" : "application/xml", base64: b.data.base64 }) }) });
      } catch (e) {
        const no = refusal(e, l);
        if (!no) throw e;
        // The month's number is asked for before the file is looked at. One that is there already takes no place in it.
        const was = e instanceof PilotRefused && !isGateRefusal(e) ? await db.one<{ id: string }>("invoices", { doc_sha256: await sha256Hex(new Uint8Array(Buffer.from(b.data.base64, "base64"))) }) : null;
        return was ? said(true, was.id) : no;
      }
      const out = r.ok ? Filed.safeParse(await r.json()) : null;
      if (!out?.success) return no(r.ok ? 502 : r.status, "failed", "no_more");
      return said(out.data.kind === "duplicate_document", out.data.invoice?.id ?? null);
    } },
  ];
}
