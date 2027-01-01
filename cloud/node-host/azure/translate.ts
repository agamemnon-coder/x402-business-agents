// Azure AI Translator: an invoice in a language its reader does not speak, beside itself in Dutch or English (infra/azure/services/translate.md).
//   POST https://api-eur.cognitive.microsofttranslator.com/translate?api-version=3.0&to=nl[&from=fi]
//   [{ "Text": "Eräpäivä:" }]  ->  [{ "detectedLanguage": { "language": "fi", "score": 1 }, "translations": [{ "text": "Vervaldatum:", "to": "nl" }] }]
//
// It is for reading and for nothing else. No check, amount, account or signature takes a word of it: nothing in src/ or in the engine reads what is
// kept here, and the route answers with words for a screen. The figures on that screen are the document's own (./translateText.ts).
//
// Asked at the European address, which Microsoft says works in France Central or West Europe (learn.microsoft.com/azure/ai-services/translator/
// region-support, read 31 Dec 2026). The resource's own address would let a subnet be its only door, and does not say where the text is worked on.
// Signed in as the server's managed identity; the resource takes no key, and Microsoft writes that it keeps no text.
import { z } from "zod";
import { documentText } from "../../../src/ap/docText.js";
import { readCapped } from "../../../src/workplace/http.js";
import { cappedText } from "../../../src/lib/cappedBody.js";
import { ROUTES } from "../../src/app.js";
import { AuthError, bump, withinRate } from "../../src/auth.js";
import { MORE_IN_CONSOLE } from "../../src/console.js";
import { logEvent } from "../../src/log.js";
import { madeUpThere } from "../../src/pilotAgreement.js";
import { companyClaudeOff } from "../../src/pilotReads.js";
import { invoiceDocument } from "../../src/read.js";
import { cloudBlobs } from "../../src/sealedFiles.js";
import { useSealingKeys } from "../../src/sealingEnv.js";
import { d1Sql, type Blobs, type Sql } from "../../src/store.js";
import { TenantDb } from "../../src/tenant.js";
import type { Bindings } from "../../src/worker.js";
import type { TokenSource } from "../managedIdentity.js";
import { alreadyIn, hiddenWords, piecesOf, rowsWith, toAsk, unseenWith, warned, withTotal, type Lang, type Row, type Unseen } from "./translateText.js";
import { charactersADay, type TranslateSettings } from "./translateSettings.js";
import { CONSOLE_TRANSLATE_CSS, CONSOLE_TRANSLATE_JS } from "./translateView.js";

type Route = (typeof ROUTES)[number];
type Ctx = Parameters<Route["run"]>[0];
const EUROPE = "https://api-eur.cognitive.microsofttranslator.com/translate?api-version=3.0";
/** Of one request: Microsoft takes 1,000 texts and 50,000 characters. Fewer, so that a late one is not the whole invoice. */
const TEXTS = 100, CHARACTERS = 10_000;
/** The first question tells the language, by the longest sentences: a word alone ("LASKU") can be told for another one. */
const FIRST = 8;
const ANSWER_MS = 20_000, ANSWER_MAX = 512 * 1024;
/** One company takes at most half of a day, so another one has its turn. */
const SHARE = 2;
const LANGS = ["en", "nl"] as const;
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

/** Why there is no translation: in words for the person who asked, and never a word of Microsoft's. */
type Why = "off" | "not_made_up" | "no_text" | "same" | "closed" | "full" | "away";
const SAYS: Record<Why, { status: 404 | 409 | 429 | 503; en: string; nl: string }> = {
  not_made_up: { status: 409, en: "This company's invoices are not sent to a translator.", nl: "De facturen van dit bedrijf gaan niet naar een vertaler." },
  off: { status: 409, en: "Your company reads its invoices without AI, so nothing goes to a translator either.", nl: "Je bedrijf leest facturen zonder AI. Daarom gaat er ook niets naar een vertaler." },
  no_text: { status: 409, en: "There is no text in this file that can be translated: it is a picture, or too long.", nl: "Er zit geen tekst in dit bestand die te vertalen is: het is een plaatje, of te lang." },
  same: { status: 409, en: "This invoice is in English already.", nl: "Deze factuur is al in het Nederlands." },
  closed: { status: 409, en: "This file cannot be opened now, so there is nothing to translate.", nl: "Dit bestand is nu niet te openen. Daarom valt er niets te vertalen." },
  full: { status: 429, en: "That was enough translating for today. Tomorrow it works again.", nl: "Dat was genoeg vertaald voor vandaag. Morgen kan het weer." },
  away: { status: 503, en: "The translator gave no answer. Try again in a moment.", nl: "De vertaler gaf geen antwoord. Probeer het zo nog eens." },
};
/** `billed`: it went out, and what became of it is not known: Microsoft may well count it. */
export class NotTranslated extends Error { constructor(readonly why: Why, readonly billed = false) { super(why); } }

const Answer = z.array(z.object({ detectedLanguage: z.object({ language: z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z]{2,8}){0,2}$/), score: z.number() }).optional(), translations: z.array(z.object({ text: z.string() })).length(1) }));
interface Told { texts: string[]; from: string | null }

export interface Translator { ask(texts: readonly string[], to: Lang, from: string | null): Promise<Told> }
type Fetch = (url: string, init: RequestInit) => Promise<Response>;
export function azureTranslator(o: { settings: TranslateSettings; token: TokenSource; fetch?: Fetch; sleep?: (ms: number) => Promise<void> }): Translator {
  const fetch_: Fetch = o.fetch ?? ((u, i) => fetch(u, i)), sleep = o.sleep ?? ((ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); }));
  return { ask: async (texts, to, from) => {
    if (!texts.length) throw new Error("a question about nothing");
    const no = (why: string, billed = false): NotTranslated => { logEvent("warn", "azure_translate_no_answer", { why, texts: texts.length }); return new NotTranslated("away", billed); };
    for (let n = 1; ; n++) {
      let r: Response, token: string;
      try { token = await o.token.get(); } catch { throw no("no_token"); }
      try {
        r = await fetch_(`${EUROPE}&to=${to}${from ? `&from=${encodeURIComponent(from)}` : ""}`, { method: "POST", redirect: "error", signal: AbortSignal.timeout(ANSWER_MS), headers: { authorization: `Bearer ${token}`, "ocp-apim-resourceid": o.settings.resource, "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(texts.map((Text) => ({ Text }))) });
      } catch { throw no("no_answer", true); }
      if (r.status === 200) {
        let a;
        try { a = Answer.parse(JSON.parse(new TextDecoder().decode(await readCapped(r, ANSWER_MAX, "Translator")))); } catch { throw no("unreadable", true); }
        if (a.length !== texts.length) throw no("not_all", true);
        // The language of most of it, by its letters.
        const by = new Map<string, number>();
        a.forEach((x, i) => { if (x.detectedLanguage) by.set(x.detectedLanguage.language, (by.get(x.detectedLanguage.language) ?? 0) + texts[i]!.length * x.detectedLanguage.score); });
        return { texts: a.map((x) => x.translations[0]!.text), from: from ?? [...by].sort((x, y) => y[1] - x[1])[0]?.[0] ?? null };
      }
      await r.body?.cancel().catch(() => undefined);
      // A role given a moment ago can still be refused with the token at hand: once more with a new one. Busy: once more, a second later.
      if (n === 1 && r.status === 401) { o.token.forget(); continue; }
      if (n === 1 && (r.status === 429 || r.status >= 500)) { await sleep(1_000); continue; }
      throw no(`status_${r.status}`);
    }
  } };
}

/** What is kept of one document in one language, for its own company. */
interface Kept { v: 1; to: Lang; from: string; at: string; characters: number; answers: [string, string][] }
const Kept = z.object({ v: z.literal(1), to: z.enum(LANGS), from: z.string(), at: z.string(), characters: z.number(), answers: z.array(z.tuple([z.string(), z.string()])) }).strict();

export interface Translation { id: string; to: Lang; from: { code: string; name: string; own: string }; title: string; rows: Row[]; unseen: Unseen[]; cut: boolean; /** There is more hidden in the file than is shown here. */ more_unseen: boolean; at: string }
export interface TranslateDeps { settings: TranslateSettings; sql: Sql; blobs: Blobs; translator: Translator; now?: () => Date }

const sameLanguage = (from: string, to: Lang): boolean => from.split("-")[0] === to;
/** The supplier's name for the heading; one that speaks to software is no heading, and stands among the lines. */
const plainTitle = (vendor: string): string => (warned(vendor) ? "" : (piecesOf(vendor, [vendor]).pieces[0]?.words ?? ""));
const nameIn = (code: string, lang: string): string => { try { return new Intl.DisplayNames([lang], { type: "language" }).of(code) ?? code; } catch { return code; } };

export class Translations {
  private readonly going = new Map<string, Promise<Kept>>();
  private readonly now: () => Date;
  constructor(private readonly d: TranslateDeps) { this.now = d.now ?? (() => new Date()); }

  /** Whose text may go: a made-up company's that the owner named (../../src/pilotAgreement.ts), while it reads with AI. Looked at each time. */
  private async may(tenantId: string): Promise<void> {
    if (!(await madeUpThere(this.d.sql, tenantId))) throw new NotTranslated("not_made_up");
    if (await companyClaudeOff(this.d.sql, tenantId)) throw new NotTranslated("off");
  }
  /** The document's own words, read as the checks read them. Null: no such invoice in this company. */
  private async read(tenantId: string, id: string): Promise<{ sha: string; text: string; hidden: ReturnType<typeof hiddenWords>; vendor: string; total: string; names: string[] } | null> {
    const db = new TenantDb(this.d.sql, tenantId), inv = await db.one<{ vendor: string; total: string | null; doc_sha256: string | null }>("invoices", { id }), doc = inv?.doc_sha256 ? await invoiceDocument(db, id) : null;
    if (!inv) return null;
    let bytes: Uint8Array | null;
    try { bytes = doc && await this.d.blobs.get(doc.blob_key); } catch (e) { logEvent("error", "azure_translate_closed", { tenant: tenantId, error: e instanceof Error ? e.name : "unknown" }); throw new NotTranslated("closed"); }
    if (!bytes) throw new NotTranslated("no_text");
    let read;
    try { read = await documentText(new Uint8Array(bytes), this); } catch { throw new NotTranslated("no_text"); }
    if (!/\p{L}{3}/u.test(read.text)) throw new NotTranslated("no_text");
    const company = await this.d.sql.first<{ name: string }>("SELECT name FROM tenants WHERE id = ?", [tenantId]);
    return { sha: inv.doc_sha256!, text: read.text, hidden: hiddenWords(read.hidden ?? []), vendor: inv.vendor, total: inv.total ?? "", names: [inv.vendor, company?.name ?? ""] };
  }
  private key(tenantId: string, sha: string, to: Lang): string { return `t/${tenantId}/docs/${sha}.${to}.translation`; }
  private async kept(tenantId: string, sha: string, to: Lang): Promise<Kept | null> {
    // One that does not open, or is not what was put there, is as none: it is asked anew.
    try { const b = await this.d.blobs.get(this.key(tenantId, sha, to)); if (!b) return null; return Kept.parse(JSON.parse(new TextDecoder().decode(b))); } catch { return null; }
  }

  /** What there is to ask of a document, each text once. */
  private texts(r: { text: string; names: string[]; hidden: ReturnType<typeof hiddenWords> }): { pieces: ReturnType<typeof piecesOf>["pieces"]; cut: boolean; texts: string[] } {
    const { pieces, cut } = piecesOf(r.text, r.names);
    return { pieces, cut, texts: [...new Set([...pieces.filter(toAsk).map((p) => p.words), ...r.hidden.all.map((h) => h.text)])] };
  }
  /** What was not answered yet; nothing, where it turned out to be in the reader's language. */
  private missing(k: Kept | null, texts: readonly string[], to: Lang): string[] { if (k && sameLanguage(k.from, to)) return []; const had = new Set(k?.answers.map(([t]) => t)); return texts.filter((t) => !had.has(t)); }

  /** Whether the page offers it: never a question to anybody outside. It never throws: the invoice it stands on is there without it. */
  async offer(tenantId: string, id: string, to: Lang): Promise<{ to: Lang; kept: boolean } | null> {
    try {
      await this.may(tenantId);
      const r = await this.read(tenantId, id);
      if (!r || alreadyIn(r.text, to)) return null;
      const k = await this.kept(tenantId, r.sha, to);
      return { to, kept: !!k && !this.missing(k, this.texts(r).texts, to).length };
    } catch (e) {
      if (!(e instanceof NotTranslated)) logEvent("error", "azure_translate_offer", { tenant: tenantId, error: e instanceof Error ? e.name : "unknown" });
      return null;
    }
  }

  async of(tenantId: string, id: string, to: Lang): Promise<Translation | null> {
    await this.may(tenantId);
    const r = await this.read(tenantId, id);
    if (!r) return null;
    const { pieces, cut, texts } = this.texts(r), key = this.key(tenantId, r.sha, to);
    let k = await this.kept(tenantId, r.sha, to);
    if (!k || this.missing(k, texts, to).length) {
      if (!k && alreadyIn(r.text, to)) throw new NotTranslated("same");
      // Two people at once: one question.
      let one = this.going.get(key);
      if (!one) { one = this.ask(tenantId, r.sha, to, texts).finally(() => { this.going.delete(key); }); this.going.set(key, one); }
      k = await one;
    }
    if (sameLanguage(k.from, to)) throw new NotTranslated("same");
    const answers = new Map(k.answers), title = plainTitle(r.vendor);
    return { id, to, from: { code: k.from, name: nameIn(k.from, to), own: nameIn(k.from, k.from) }, title, rows: withTotal(rowsWith(pieces, answers, to), r.total), unseen: unseenWith(r.hidden.all, answers, to), cut, more_unseen: r.hidden.more, at: k.at };
  }

  /**
   * Counted before it is asked, by day, for the company and for all. Given back is what was never sent, or what Microsoft refused in plain figures: an answer
   * that got lost or cannot be read may be billed all the same. What was answered is kept after each question, so nothing is asked and paid for twice.
   */
  private async ask(tenantId: string, sha: string, to: Lang, texts: string[]): Promise<Kept> {
    if (!texts.length) throw new NotTranslated("no_text");
    // Read again here: another one may have ended a moment ago.
    const had = await this.kept(tenantId, sha, to), left = this.missing(had, texts, to).sort((a, b) => b.length - a.length);
    if (had && !left.length) return had;
    const now = this.now(), day = Math.floor(now.getTime() / 86_400_000) * 86_400, size = (t: readonly string[]): number => t.reduce((n, x) => n + x.length, 0), all = size(left), most = charactersADay(this.d.settings);
    const counted: string[] = [], back = async (n: number): Promise<void> => { if (n > 0) for (const b of counted) await bump(this.d.sql, b, day, -n).catch(() => 0); };
    for (const [bucket, max] of [[`translate:${tenantId}`, Math.floor(most / SHARE)], ["translate", most]] as const) {
      counted.push(bucket);
      if (await bump(this.d.sql, bucket, day, all) > max) { await back(all); logEvent("warn", "azure_translate_full", { tenant: tenantId, of: bucket === "translate" ? "all" : "company", most: max }, now); throw new NotTranslated("full"); }
    }
    const k: Kept = { v: 1, to, from: had?.from ?? "und", at: now.toISOString(), characters: had?.characters ?? 0, answers: [...(had?.answers ?? [])] };
    let spent = 0;
    try {
      for (let n = k.answers.length ? TEXTS : FIRST; left.length; n = TEXTS) {
        // Asked again each time: a company can switch AI off while this goes on.
        await this.may(tenantId);
        const part: string[] = [];
        while (left.length && part.length < n && size(part) + left[0]!.length <= CHARACTERS) part.push(left.shift()!);
        if (!part.length) throw new Error("a text that is longer than one question may be");
        let told: Told;
        try { told = await this.d.translator.ask(part, to, k.from === "und" ? null : k.from); } catch (e) { if (e instanceof NotTranslated && e.billed) spent += size(part); throw e; }
        spent += size(part); k.characters += size(part);
        if (k.from === "und") k.from = told.from ?? "und";
        part.forEach((t, i) => k.answers.push([t, told.texts[i]!]));
        await this.d.blobs.put(this.key(tenantId, sha, to), new TextEncoder().encode(JSON.stringify(k)), { mime: "application/json" });
        // It is in the reader's language after all: nothing more is asked.
        if (sameLanguage(k.from, to)) break;
      }
    } finally { await back(all - spent); }
    logEvent("info", "azure_translated", { tenant: tenantId, characters: spent, to, from: k.from }, now);
    return k;
  }

  /** What is kept of a document that is gone goes too. A company that is erased takes all of its own along (../../src/privacy.ts, t/<company>/). */
  async sweep(): Promise<void> {
    for (const { id } of await this.d.sql.all<{ id: string }>("SELECT id FROM tenants")) for (const key of (await this.d.blobs.list(`t/${id}/docs/`)).filter((k) => k.endsWith(".translation"))) {
      const sha = /\/([0-9a-f]{64})\.[a-z]{2}\.translation$/.exec(key)?.[1];
      if (!sha || !(await this.d.sql.first("SELECT 1 AS x FROM documents WHERE tenant_id = ? AND sha256 = ?", [id, sha]))) await this.d.blobs.delete(key);
    }
  }
}

/** The answer of a route; `null` is the same for an invoice that is not there and for one of another company. */
export async function translationAnswer(t: Translations, tenantId: string, id: string, to: Lang): Promise<Response> {
  try {
    const x = /^[\w.:-]{1,64}$/.test(id) ? await t.of(tenantId, id, to) : null;
    return x ? json(200, x) : json(404, { error: "no such invoice", code: "not_there" });
  } catch (e) {
    if (!(e instanceof NotTranslated)) throw e;
    const s = SAYS[e.why];
    return json(s.status, { error: s[to], code: e.why });
  }
}
/** How often one person may ask in a minute. */
export const ASKS = { windowSec: 60, max: 10 } as const, LOOKS = { windowSec: 60, max: 60 } as const;
const To = z.object({ to: z.enum(LANGS) }).strict();
export const toOf = (v: unknown): Lang | null => To.safeParse(v).data?.to ?? null;

export function translateRoutes(o: { sql: Sql; translations: Translations }): Route[] {
  // A person who is signed in, who may read the invoice. No key: what an agent asks costs money, and it reads Finnish itself.
  const who = (c: Ctx): { tenantId: string; user: string } => {
    const p = c.caller!;
    if (p.kind !== "session" || !p.user) throw new AuthError(403, "only a signed-in person has an invoice translated");
    return { tenantId: p.tenantId, user: p.user };
  };
  const said = async (r: Request): Promise<unknown> => { try { return JSON.parse((await cappedText(r, 200)) ?? "") as unknown; } catch { return null; } };
  const limit = json(429, { error: "too many requests; wait a minute", code: "limit" });
  return [
    { method: "GET", path: "/v1/translate/invoices/{id}", summary: "Whether this invoice can be read in the reader's language, ?to=nl or en: { offer: { to, kept } }, or { offer: null } when it is in that language already or may not be sent. It asks nobody outside.", need: "read", run: async (c) => {
      const p = who(c), to = toOf({ to: c.url.searchParams.get("to") });
      if (!to) return json(400, { error: "to is nl or en", code: "to" });
      if (!(await withinRate(o.sql, `translate-look:${p.tenantId}:${p.user}`, c.now, LOOKS))) return limit.clone();
      return json(200, { offer: await o.translations.offer(p.tenantId, c.params[0]!, to) });
    } },
    { method: "POST", path: "/v1/translate/invoices/{id}", summary: "An invoice's words beside themselves in the reader's language: { to: nl or en }. For reading only: no check, amount, account or signature uses it. Azure AI Translator is asked once for each document and language, and the answer is kept for this company alone. Figures are the document's own; an account's last four; hidden words and orders to software are named as such.", need: "read", run: async (c) => {
      const p = who(c), to = toOf(await said(c.req));
      if (!to) return json(400, { error: "{ to } is nl or en", code: "to" });
      if (!(await withinRate(o.sql, `translate:${p.tenantId}:${p.user}`, c.now, ASKS))) return limit.clone();
      return translationAnswer(o.translations, p.tenantId, c.params[0]!, to);
    } },
  ];
}

const DAY_MS = 86_400_000;
/** Switches it on in this process, once, before the first request. `translations`: for the paper in Teams (./teams.ts). */
export async function startTranslate(o: { settings: TranslateSettings; bindings: Bindings; token: TokenSource }): Promise<{ translations: Translations; stop(): Promise<void> }> {
  const sql = d1Sql(o.bindings.DB);
  await useSealingKeys(o.bindings, sql).ready();
  const translations = new Translations({ settings: o.settings, sql, blobs: cloudBlobs(o.bindings, sql), translator: azureTranslator({ settings: o.settings, token: o.token }) });
  ROUTES.push(...translateRoutes({ sql, translations }));
  MORE_IN_CONSOLE.invoice = CONSOLE_TRANSLATE_JS;
  MORE_IN_CONSOLE.css += CONSOLE_TRANSLATE_CSS;
  const sweep = (): void => { translations.sweep().catch((e: unknown) => { logEvent("error", "azure_translate_sweep", { error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }); }); };
  // At the start as well: a server that is started anew each day would never come to the next one.
  sweep();
  const timer = setInterval(sweep, DAY_MS);
  timer.unref();
  return { translations, stop: async () => { clearInterval(timer); } };
}
