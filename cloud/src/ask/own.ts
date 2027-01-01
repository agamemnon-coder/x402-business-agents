// Ask Purser inside a company, without a model (22 Dec 2026, the pilot walk): what waits, what is held and why, what was
// spent at or paid to a supplier, VAT, the limit and who can see it, read by code and said in one short answer, in
// English or Dutch, with its source. Every read goes through a TenantDb of the caller's tenant (set by the route from
// the session, never from the request), so it holds this company's records only; the demo company is never read here,
// also not when nothing is found. It reads; it cannot pay, approve or change anything. A supplier's name or number is
// shown as text the supplier wrote; no other invoice text is repeated.
import { aloneLimit } from "../claude/insight.js";
import { heldReason, STOPPED_BY, TODAY_WORDS, type HeldInvoice } from "../consoleToday.js";
import { pilotMoney } from "../pilot.js";
import { withAccess } from "../people.js";
import { bankSaid } from "../billState.js";
import { ON_ITS_WAY, paidByBankToo, paidTwice, standsOf, type Stand } from "../portalHome.js";
import { sentBackWords } from "../../../src/lib/ownBankWords.js";
import { listInvoices, oneInvoice, report } from "../read.js";
import type { Sql } from "../store.js";
import { TenantDb } from "../tenant.js";
import type { AskContext } from "./context.js";
import { DATE_WORD, periodOf, type Period } from "./period.js";
import type { AskLang } from "./plain.js";

export interface OwnCtx {
  sql: Sql; tenantId: string; owner: boolean; now: Date; origin: string;
  /** Somebody on the public page, over the demo company: a name or number out of the question is then not said back, for the answer may be read out loud as Purser's (../aiReader.ts Speaks). */
  visitor?: boolean;
}
/** The step a person sees above the answer, in Dutch. */
const LABELS_NL: Record<string, string> = { "Read one invoice": "Eén factuur gelezen", "Read the VAT summary": "Het btw-overzicht gelezen", "Read the limit": "De limiet gelezen", "Read who has access": "Gelezen wie toegang heeft", "Read spend by supplier": "Uitgaven per leverancier gelezen", "Read your invoices": "Je facturen gelezen" };

export interface OwnAnswer { text: string; source: { title: string; url: string }; tool: string; label: string }

interface Inv { id: string; vendor?: string; invoice_no?: string; currency?: string; total?: string; due_date?: string; status?: string; proposal_id?: string | null; own_bank?: { state?: string; on?: string | null } | null; unmatched_lines?: unknown; paid_at?: string | null; findings?: { code?: string; level?: string; signals?: { code: string }[] }[] }

const HELD = new Set(["needs_review", "needs_vendor", "blocked"]);
const TO_SIGN = "waiting_cfo";
const DONE = new Set(["paid", "paid_elsewhere", "rejected", "cancelled", "void", "duplicate"]);
/** Still to be paid. The status alone says it: a payment that came back leaves its old paid_at behind. */
const unpaid = (i: Inv) => !DONE.has(i.status ?? "") && bankSaid(i) !== "paid";

/** Where a payment somebody decided on is: as Home says it (../portalHome.ts), and for one on its way, in a file for the company's own bank or sent. */
type Way = Stand | "filed" | "sent" | "alone_filed" | "alone_sent" | "running_filed" | "running_sent";
/** Where it is and, for one a check stopped, why in one line. */
interface At { way: Way; stopped: string }
/** The invoices whose payment is decided and not finished yet, or may be out, each with where it is. */
async function onTheWay(db: TenantDb, lang: AskLang, items: readonly Inv[]): Promise<Map<string, At>> {
  const words = (check?: string) => (TODAY_WORDS[lang] as unknown as Record<string, string>)[(check && STOPPED_BY[check]) || "b_other"]!;
  const out = new Map<string, At>([...await standsOf(db, items)].map(([id, s]) => [id, { way: s.stand, stopped: words(s.check) }])), moving = [...out].filter(([, w]) => ON_ITS_WAY.has(w.way as Stand)).map(([id]) => id);
  for (let i = 0; i < moving.length; i += 60) for (const p of await db.select<{ invoice_id: string; status: string }>("payments", { invoice_id: { in: moving.slice(i, i + 60) } }, { order: ["updated_at"] })) {
    const was = out.get(p.invoice_id)!, who = was.way.split("_")[0] as "signed" | "alone" | "running" | "filed" | "sent", first = who === "alone" || who === "running" ? who : "signed";
    const at = p.status === "filed" || p.status === "sent" ? p.status : null;
    out.set(p.invoice_id, { ...was, way: at ? (first === "signed" ? at : `${first}_${at}`) : first });
  }
  return out;
}
/** Of one that the own bank sent back: what is known, with its day (../../../src/lib/ownBankWords.ts). */
const backWords = (i: Inv, lang: AskLang): string => sentBackWords(i.own_bank?.on, lang);
/** What an overdue invoice's row adds when its payment is already on its way. */
const GONE: Record<string, Record<AskLang, string>> = { ...Object.fromEntries(["signed", "filed", "sent"].map((k) => [k, { en: ", already signed", nl: ", al getekend" }])), ...Object.fromEntries(["alone", "alone_filed", "alone_sent"].map((k) => [k, { en: ", Purser is paying it", nl: ", Purser betaalt hem al" }])), ...Object.fromEntries(["running", "running_filed", "running_sent"].map((k) => [k, { en: ", its payment is on its way", nl: ", de betaling is onderweg" }])), unfinished: { en: ", it may have been paid already, look at the bank first", nl: ", hij kan al betaald zijn, kijk eerst bij de bank" }, sent_back: { en: ", your bank sent the money back, look there before you pay it again", nl: ", je bank stuurde het geld terug, kijk daar voordat je hem opnieuw betaalt" } };
/** Held after somebody decided on it: it waits for a person. One that is `unfinished` is none of these: nobody knows whether it was paid. Nor is one that the own bank sent back. */
const STUCK = new Set<Way>(["no_channel", "guard", "blocked", "nothing_out", "refused_there"]);
const WAY: Record<Exclude<Way, "sent_back">, Record<AskLang, string>> = {
  signed: { en: "signed, and its payment is on its way. The bank has not confirmed it yet", nl: "getekend, en de betaling is onderweg. De bank heeft hem nog niet bevestigd" },
  filed: { en: "signed, and in the file for your bank. It counts as paid once your bank has carried it out", nl: "getekend, en staat in het bestand voor je bank. Hij telt als betaald zodra je bank hem heeft uitgevoerd" },
  sent: { en: "signed, and the payment is sent, waiting for the bank", nl: "getekend en verstuurd, en wacht op de bank" },
  alone: { en: "one Purser pays alone, within your limit, and it is on its way. The bank has not confirmed it yet", nl: "er een die Purser zelf betaalt, binnen je limiet, en hij is onderweg. De bank heeft hem nog niet bevestigd" },
  alone_filed: { en: "one Purser pays alone, within your limit, and it is in the file for your bank. It counts as paid once your bank has carried it out", nl: "er een die Purser zelf betaalt, binnen je limiet, en hij staat in het bestand voor je bank. Hij telt als betaald zodra je bank hem heeft uitgevoerd" },
  alone_sent: { en: "one Purser pays alone, within your limit. It is sent, and waits for the bank", nl: "er een die Purser zelf betaalt, binnen je limiet. Hij is verstuurd en wacht op de bank" },
  running: { en: "on its way. The bank has not confirmed it yet", nl: "onderweg. De bank heeft hem nog niet bevestigd" },
  running_filed: { en: "in the file for your bank. It counts as paid once your bank has carried it out", nl: "in het bestand voor je bank gezet. Hij telt als betaald zodra je bank hem heeft uitgevoerd" },
  running_sent: { en: "sent, and waits for the bank", nl: "verstuurd en wacht op de bank" },
  blocked: { en: "not paid: a check stopped it before it was sent. {why} It waits until somebody looks at it", nl: "niet betaald: een controle hield hem tegen voordat hij weg was. {why} Hij wacht tot iemand ernaar kijkt" },
  no_channel: { en: "signed, and it waits until you confirm it once more. Open it to do that. It is not paid yet", nl: "getekend, en wacht tot je hem nog een keer bevestigt. Open hem om dat te doen. Hij is nog niet betaald" },
  guard: { en: "held by Purser's guard, because something about it stood out. An owner decides in the security centre. It is not paid yet", nl: "vastgehouden door de bewaker van Purser, omdat er iets opviel. Een eigenaar beslist in het beveiligingscentrum. Hij is nog niet betaald" },
  unfinished: { en: "not certain: it may have been paid already. Look at the bank before you pay it another way. Purser never sends it a second time by itself", nl: "nog onzeker: hij kan al betaald zijn. Kijk bij de bank voor je hem op een andere manier betaalt. Purser verstuurt hem niet vanzelf nog een keer" },
  nothing_out: { en: "not paid: the payment did not go through, and nothing of it is out. It waits until somebody looks at it", nl: "niet betaald: de betaling is niet doorgegaan, en er is niets van weg. Hij wacht tot iemand ernaar kijkt" },
  refused_there: { en: "not paid: it was rejected at Airwallex. Cancel the transfer there, or resubmit it. Purser pays nothing else for it until Airwallex says it is cancelled", nl: "niet betaald: hij is afgewezen bij Airwallex. Annuleer de overboeking daar, of dien haar opnieuw in. Purser betaalt er niets anders voor tot Airwallex zegt dat hij is geannuleerd" },
};
const STUCK_ROW: Record<string, Record<AskLang, string>> = {
  no_channel: { en: ": signed, waits until you confirm it once more", nl: ": getekend, wacht tot je hem nog een keer bevestigt" },
  guard: { en: ": Purser's guard stopped it, an owner decides", nl: ": de bewaker van Purser hield hem tegen, een eigenaar beslist" },
  blocked: { en: ": stopped before it was sent. {why}", nl: ": tegengehouden voordat hij weg was. {why}" },
  unfinished: { en: ": it may have been paid already, look at the bank first", nl: ": hij kan al betaald zijn, kijk eerst bij de bank" },
  nothing_out: { en: ": did not go through, not paid", nl: ": niet doorgegaan, niet betaald" },
  refused_there: { en: ": rejected at Airwallex, cancel or resubmit it there", nl: ": afgewezen bij Airwallex, annuleer hem daar of dien hem opnieuw in" },
};

/** What left for each supplier, by currency, in cents: paid, and sent but not yet confirmed by the bank. No bank costs. */
interface Out { vendor: string; currency: string; paid: number; sent: number }
async function spent(db: TenantDb, when: Period | null): Promise<Out[]> {
  const rows = (await db.select<{ at: string; body_json: string }>("transactions", { direction: "out", moved: 1, ...(when ? { at: { op: ">=" as const, v: when.since } } : {}) })).filter((r) => !when || r.at < when.until);
  const by = new Map<string, Out>();
  for (const r of rows) {
    const b = JSON.parse(r.body_json) as { amount?: string; currency?: string; status?: string; counterparty?: string; invoice?: { vendor?: string } | null };
    const vendor = b.invoice?.vendor || b.counterparty || "?", currency = b.currency ?? "EUR", k = `${vendor.toLowerCase()}|${currency}`;
    const o = by.get(k) ?? { vendor, currency, paid: 0, sent: 0 }; by.set(k, o);
    o[b.status === "SENT" ? "sent" : "paid"] += Math.round(Number(b.amount ?? 0) * 100);
  }
  return [...by.values()].sort((a, b) => b.paid + b.sent - a.paid - a.sent);
}

/** The money as a person reads it: "EUR 1,850.00", in Dutch "€ 1.850,00" (EUR) with its own separators. */
function amount(cur: string, v: string | number, lang: AskLang): string {
  const n = typeof v === "number" ? v / 100 : Number(v);
  if (!Number.isFinite(n)) return `${cur} ${String(v)}`;
  return `${cur === "EUR" ? "€" : cur}\u00a0${n.toLocaleString(lang === "nl" ? "nl-NL" : "en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
const day = (iso: string, lang: AskLang) => { const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`); return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(lang === "nl" ? "nl-NL" : "en-GB", { day: "numeric", month: "long", timeZone: "UTC" }); };
/** A supplier's own words as one plain line: no markup, no link, no citation of its own. */
const name = (s: unknown) => String(s ?? "").replace(/[[\]*`<>|]/g, " ").replace(/https?:\/\/\S+/gi, "").replace(/\s+/g, " ").trim().slice(0, 60) || "?";

/**
 * What waits in a company now: for a signature, stopped after one, not certain (sent, and no answer came), and held. One already signed waits for its time or the
 * bank, not for a person (../portalHome.ts). One rule for the answer below and for what is read out loud (../../node-host/azure/speechToday.ts).
 */
async function waitsIn(db: TenantDb, lang: AskLang, items: readonly Inv[]): Promise<{ sign: Inv[]; again: Inv[]; unsure: Inv[]; back: Inv[]; held: Inv[]; way: Map<string, At> }> {
  const way = await onTheWay(db, lang, items);
  return { way, sign: items.filter((i) => i.status === TO_SIGN && !way.has(i.id) && unpaid(i)), again: items.filter((i) => STUCK.has(way.get(i.id)?.way as Way)), unsure: items.filter((i) => way.get(i.id)?.way === "unfinished"), back: items.filter((i) => way.get(i.id)?.way === "sent_back"), held: items.filter((i) => HELD.has(i.status ?? "") && !way.has(i.id)) };
}
export interface Waiting { id: string; vendor: string; invoice_no: string; currency: string; cents: number; due: string | null; /** What is said of one that is held or not certain. */ why: string | null }
/** The same with what a person needs to know of each. `unsure`: it may be paid already, so nobody may call it held or not paid. `back`: the own bank sent the money back; that too is not called held or not paid. `more`: there are more invoices than the INVOICES_MOST that were looked at. */
export async function waitsNow(db: TenantDb, lang: AskLang): Promise<{ sign: Waiting[]; unsure: Waiting[]; back: Waiting[]; held: Waiting[]; more: boolean }> {
  const { items, more } = await invoices(db), w = await waitsIn(db, lang, items);
  const of = (i: Inv, why: string | null): Waiting => ({ id: i.id, vendor: name(i.vendor), invoice_no: name(i.invoice_no), currency: i.currency ?? "EUR", cents: Math.round(Number(i.total ?? 0) * 100), due: i.due_date ?? null, why });
  const unsure = lang === "nl" ? "Hij kan al betaald zijn: kijk eerst bij de bank, en betaal hem niet nog een keer" : "It may have been paid already: look at the bank first, and do not pay it again";
  const stuck = (i: Inv): string => STUCK_ROW[w.way.get(i.id)!.way]![lang].replace("{why}", w.way.get(i.id)!.stopped).replace(/^: (.)/, (_m, a: string) => a.toUpperCase()).replace(/\.$/, "");
  return { more, sign: w.sign.map((i) => of(i, null)), unsure: w.unsure.map((i) => of(i, unsure)), back: w.back.map((i) => of(i, backWords(i, lang))), held: [...w.again.map((i) => of(i, stuck(i))), ...w.held.map((i) => of(i, why(i, lang)))] };
}

/** Why an invoice is held, in one line: the same rule and words as the home page (../consoleToday.ts heldWhy). */
function why(i: Inv, lang: AskLang): string {
  const W = TODAY_WORDS[lang] as unknown as Record<string, string>;
  const h = heldReason(i as HeldInvoice);
  return (W[h.key] ?? W.w_person!).replace("{id}", h.of);
}
const line = (i: Inv, lang: AskLang) => `${name(i.vendor).replace(/[()]/g, " ")} (${name(i.invoice_no).replace(/[()]/g, " ")}), ${amount(i.currency ?? "EUR", i.total ?? "0", lang)}`;

/** The same as a row of a list: with its own number last, so the panel can make it a link to that invoice. */
const row = (i: Inv, lang: AskLang, say = "") => `- ${line(i, lang)}${say} [${i.id}]`;

/** Five are named; how many more there are is said, never left out. */
const rest = (l: readonly unknown[], nl: boolean) => (l.length > 5 ? `\n- ${nl ? `en nog ${l.length - 5}` : `and ${l.length - 5} more`}` : "");

/** The company's invoices, all of them up to a bound a small firm does not reach (then the answer says so). */
export const INVOICES_MOST = 1_000;
async function invoices(db: TenantDb): Promise<{ items: Inv[]; more: boolean }> {
  const items: Inv[] = [];
  let cursor: string | null = null;
  do {
    const p = await listInvoices(db, new URLSearchParams({ limit: "200", ...(cursor ? { cursor } : {}) })) as { items: Inv[]; next_cursor: string | null };
    items.push(...p.items); cursor = p.next_cursor;
  } while (cursor && items.length < INVOICES_MOST);
  return { items, more: cursor !== null };
}

const Q = {
  thisOne: /\b(this|that|it|deze|dit|die|hem)\b/i,
  why: /\b(why|waarom|held|hold|blocked|stopped|vastgehouden|geblokkeerd|tegengehouden|status)\b/i,
  waits: /\b(wait|waits|waiting|to sign|to approve|need(s)? me|to do|open|wacht|wachten|te tekenen|moet ik (nog )?(tekenen|doen)|te doen)\b/i,
  late: /\b(overdue|late|due|te laat|vervallen|verlopen|vervalt)\b/i,
  vat: /\b(vat|btw|input tax|voorbelasting)\b/i,
  limit: /\b(limits?|limiet(en)?|maximum|maximaal|at most|hoogstens)\b/i,
  people: /\bwho\b.{0,30}\b(see|access|open|read|sign|approve)\b|\bwie\b.{0,40}\b(zien|toegang|openen|lezen|tekenen|bij|inzien)\b|\b(access|toegang)\b/i,
  spend: /\b(spend|spent|spending|uitgegeven|uitgaf|besteed|uitgaven)\b/i,
  paid: /\b(paid|pay|payment|betaald|betaling|betaal)\b/i,
};

/** The suppliers a question names: those whose name shares a telling word with it. */
function named(question: string, items: readonly Inv[]): string[] {
  const words = new Set(question.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2));
  const GENERIC = new Set(["the", "van", "der", "den", "het", "een", "and", "bedrijf", "company", "gmbh", "ltd", "invoice", "factuur", "group", "groep"]);
  return [...new Set(items.map((i) => i.vendor ?? "").filter(Boolean))].filter((v) => v.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((w) => w.length > 2 && !GENERIC.has(w) && words.has(w)));
}

/** The answer code reads from the company's own records, or null when the question asks for none of them. */
export async function ownAnswer(ctx: OwnCtx, question: string, lang: AskLang, context: AskContext | null): Promise<OwnAnswer | null> {
  const db = new TenantDb(ctx.sql, ctx.tenantId), nl = lang === "nl";
  const src = (title: string, titleNl: string, hash: string) => ({ title: nl ? titleNl : title, url: `${ctx.origin.replace(/\/$/, "")}/#/${hash}` });
  const from = (tool: string, label: string, source: OwnAnswer["source"], text: string): OwnAnswer => ({ text, source, tool, label: nl ? LABELS_NL[label] ?? label : label });
  const invs = src("Your invoices", "Je facturen", "invoices");

  // One invoice: by the number Purser gave it, or the one on the page the person has open.
  const idIn = /\b(AP-[A-Z0-9-]{1,40})\b/i.exec(question)?.[1]?.toUpperCase() ?? (context?.kind === "invoice" && context.id && (Q.thisOne.test(question) || Q.why.test(question)) && !Q.limit.test(question) ? context.id : null);
  if (idIn) {
    const i = await oneInvoice(db, idIn) as Inv | null;
    if (!i && ctx.visitor) return from("get_invoice", "Read one invoice", invs, nl ? "Er is geen factuur met dat nummer [1]." : "There is no invoice with that number [1].");
    if (!i) return from("get_invoice", "Read one invoice", invs, nl ? `Er is geen factuur ${idIn} in je bedrijf [1].` : `There is no invoice ${idIn} in your company [1].`);
    const at = src(`Invoice ${i.id}`, `Factuur ${i.id}`, `invoices/${encodeURIComponent(i.id)}`);
    const way = (await onTheWay(db, lang, [i])).get(i.id);
    // A payment that was made and came back: the old date stays on the invoice, so it is said, and never read as paid.
    const back = i.paid_at && i.status !== "paid" ? (nl ? "Een eerdere betaling kwam terug. " : "An earlier payment came back. ") : "";
    const said = back + (bankSaid(i) === "paid" ? (nl ? "Hij is betaald: je eigen bank betaalde hem." : "It is paid: your own bank paid it.") + ((await paidByBankToo(db, [i])).size ? (nl ? " Er kan ook een betaling van Purser weg zijn. Kijk bij de bank of hij twee keer betaald is." : " A payment by Purser may be out as well. Look at the bank whether it was paid twice.") : "") : i.status === "paid" ? (nl ? "Hij is betaald, met testgeld." : "It is paid, with test money.")
      : way?.way === "sent_back" ? `${backWords(i, lang)}.`
      : way ? `${nl ? "Hij is" : "It is"} ${WAY[way.way][lang].replace("{why}", way.stopped)}.`
      : i.status === TO_SIGN ? (nl ? "Hij wacht op een handtekening. Open hem, controleer hem en teken hem daar." : "It waits for a signature. Open it, check it and sign it there.")
        : HELD.has(i.status ?? "") ? (nl ? `Hij wordt vastgehouden: ${why(i, lang)}. Er wordt niets betaald.` : `It is held: ${why(i, lang)}. Nothing is paid.`)
          : i.status === "paid_elsewhere" && (await paidTwice(db, [i])).size ? (nl ? "Iemand van je bedrijf zei dat hij al op een andere manier is betaald. Er kan ook een betaling van Purser weg zijn. Kijk bij de bank of hij twee keer betaald is." : "Someone at your company said it was already paid another way. A payment by Purser may be out as well. Look at the bank whether it was paid twice.")
          : i.status === "paid_elsewhere" ? (nl ? "Iemand van je bedrijf zei dat hij al op een andere manier is betaald. Purser betaalt hem niet." : "Someone at your company said it was already paid another way. Purser does not pay it.")
          : i.status === "ready" ? (nl ? "Alle controles zijn in orde. Hij is nog niet ter ondertekening gestuurd." : "Every check passed. It is not sent for signing yet.")
            : i.status === "bank_file" ? (nl ? "Er is voor getekend en het bestand voor je eigen bank is gemaakt. Dat zegt niet dat hij is betaald: alleen het afschrift van je bank zegt dat." : "It is signed and its file for your own bank is made. That does not say it is paid: only your bank's statement does.")
              : (nl ? "Er wacht niets op jou bij deze factuur." : "Nothing waits for you on this one."));
    return from("get_invoice", "Read one invoice", at, `${line(i, lang)}. ${said} [1]`);
  }

  if (Q.vat.test(question)) {
    const current = `${ctx.now.getUTCFullYear()}Q${Math.floor(ctx.now.getUTCMonth() / 3) + 1}`, { period } = periodOf(question, ctx.now), asked = period && period !== "unknown" ? period.quarter : undefined, quarter = asked ?? current;
    // VAT is counted by the quarter: any other period is said to be one it has no figure for, before the quarter it does have.
    const only = period && !asked ? (nl ? "Ik kan de btw alleen per kwartaal geven. " : "I can only give VAT by the quarter. ") : "";
    const [inEn, inNl] = quarter === current ? [`This quarter (${quarter})`, `Dit kwartaal (${quarter})`] : [`In ${quarter}`, `In ${quarter}`];
    const r = await report(db, "vat", new URLSearchParams({ quarter }), ctx.now) as Record<string, unknown>;
    const input = Number(r.input_5b_cents ?? 0), owed = Number(r.owed_5a_cents ?? 0), open = Number(r.uncoded_lines ?? 0);
    const missing = open ? (nl ? ` ${open} ${open === 1 ? "regel heeft" : "regels hebben"} nog geen btw-code, dus dit bedrag is niet compleet.` : ` ${open} ${open === 1 ? "line has" : "lines have"} no VAT code yet, so this figure is not complete.`) : "";
    return from("vat_summary", "Read the VAT summary", src("Your books, VAT", "Je boeken, btw", "books"), nl
      ? `${only}${inNl} staat er ${amount("EUR", input, lang)} aan btw om terug te vragen en ${amount("EUR", owed, lang)} om af te dragen [1].${missing} Het is een overzicht uit je boeken, geen aangifte.`
      : `${only}${inEn} your books hold ${amount("EUR", input, lang)} of VAT to claim back and ${amount("EUR", owed, lang)} to pay [1].${missing} It is an overview, not a return.`);
  }

  if (Q.limit.test(question)) {
    const rule = await aloneLimit(db), alone = rule?.amount ?? null;
    // A default is not a signature: said in the same breath, so nobody thinks they agreed to it.
    const unsigned = rule?.source.kind === "system_default" ? (nl ? " Dat is de beginstand: niemand heeft daarvoor getekend." : " That is the starting setting: nobody signed it.") : "";
    const m = await pilotMoney(ctx.sql, ctx.tenantId, ctx.now);
    const cap = m ? (nl ? ` In de pilot is één betaling hoogstens ${amount("EUR", m.invoice_max_cents, lang)} aan testgeld.` : ` In the pilot one payment is at most ${amount("EUR", m.invoice_max_cents, lang)} of test money.`) : "";
    return from("cfo_policy", "Read the limit", src("Settings", "Instellingen", "settings"), (alone
      ? (nl ? `Tot ${amount("EUR", alone, lang)} mag Purser zelf betalen. Daarboven is een handtekening nodig [1].${unsigned}` : `Purser may pay up to ${amount("EUR", alone, lang)} by itself. Above that it needs a signature [1].${unsigned}`)
      : (nl ? "Purser mag niets zelf betalen: elke betaling heeft een handtekening nodig [1]." : "Purser may pay nothing by itself: every payment needs a signature [1].")) + cap);
  }

  if (Q.people.test(question)) {
    const at = src("Settings, People", "Instellingen, Mensen", "settings");
    if (!ctx.owner) return from("people", "Read who has access", at, nl ? "Alleen mensen die een eigenaar uitnodigde. Een eigenaar ziet bij Instellingen, Mensen wie dat zijn [1]." : "Only people an owner invited. An owner sees who they are under Settings, People [1].");
    const ROLE: Record<string, [string, string]> = { owner: ["owner", "eigenaar"], cfo: ["may sign", "mag tekenen"], accountant: ["accountant, reads only", "boekhouder, leest alleen"], viewer: ["reads only", "leest alleen"], clerk: ["adds invoices, can't sign", "voert facturen in, tekent niet"] };
    // Who can still open the company: nobody whose access was taken away, nobody erased (as GET /v1/users has it).
    const users = (await db.select<Record<string, unknown>>("users", {}, { order: ["created_at"], limit: 200 })).filter((u) => !u.erased_at);
    const all = (await withAccess(ctx.sql, ctx.tenantId, users)).filter((u) => !u.deactivated_at) as { display_name?: string; role: string }[];
    const list = all.slice(0, 8).map((u) => `- ${name(u.display_name)}: ${(ROLE[u.role] ?? ["reads only", "leest alleen"])[nl ? 1 : 0]}`).join("\n") + (all.length > 8 ? `\n- ${nl ? `en nog ${all.length - 8}` : `and ${all.length - 8} more`}` : "");
    return from("people", "Read who has access", at, `${nl ? `${all.length === 1 ? "Eén persoon kan" : `${all.length} mensen kunnen`} je bedrijf openen [1]:` : `${all.length === 1 ? "One person" : `${all.length} people`} can open your company [1]:`}\n${list}`);
  }

  const { items, more } = await invoices(db);
  const bound = more ? (nl ? ` Ik keek naar de eerste ${INVOICES_MOST} facturen.` : ` I looked at the first ${INVOICES_MOST} invoices.`) : "";
  const spend = Q.spend.test(question), paid = Q.paid.test(question);
  if (spend || paid) {
    const { period, rest: words } = periodOf(question, ctx.now, (w) => named(w, items).length > 0), who = named(words, items);
    // A supplier was named that is not on file: say so, before any total. A name starts with a capital, past the first word of a sentence; a month or a day is none.
    const asked = who.length ? null : [...words.matchAll(/(?<=[^\s.?!][^\S\n]+)(\p{Lu}[\p{L}\p{N}&'-]+(?:\s+(?:\p{Lu}[\p{L}\p{N}&'-]*|BV|B\.V\.))*)/gu)].map((m) => m[1]!).find((w) => !/^(Purser|Face|AI|EUR|BTW|VAT|ID)\b/.test(w) && !DATE_WORD.test(w)) ?? null;
    if (who.length || spend || asked) {
      const at = src("Your payments", "Je betalingen", "transactions");
      // A period it can't read is said to be one: a total of all time is no answer to it.
      if (period === "unknown") return from("spend_breakdown", "Read spend by supplier", at, nl ? "Voor die periode kan ik het niet zeggen. Vraag het voor een dag, een week, een maand, een kwartaal of een jaar, zoals \"vorige maand\" [1]." : "I can't say it for that period. Ask for a day, a week, a month, a quarter or a year, like \"last month\" [1].");
      const all = await spent(db, period);
      // With no period asked, a total says it is of all the time there was.
      const when = period ? ` ${period[lang]}` : "", total = when || (nl ? " sinds je begon" : " since you started");
      const sum = (l: readonly Out[], k: "paid" | "sent") => { const by = new Map<string, number>(); for (const o of l) if (o[k]) by.set(o.currency, (by.get(o.currency) ?? 0) + o[k]); return [...by].map(([c, v]) => amount(c, v, lang)).join(" + "); };
      // Nothing was paid is said only where nothing of it is on its way, and nothing may be out: also not of a bill that a person closed as paid another way.
      const going = await onTheWay(db, lang, items), twice = await paidTwice(db, items), mayBe = (i: (typeof items)[number]) => unpaid(i) && i.status === "bank_file" || twice.has(i.id) || going.has(i.id) && !STUCK.has(going.get(i.id)!.way);
      // What the company's own bank paid went through no account of Purser's, so it is in none of these movements: counted apart, by the day that bank gave.
      const inTime = (i: Inv) => { const d = i.own_bank?.on ?? ""; return bankSaid(i) === "paid" && (!period || (d >= period.since.slice(0, 10) && d < period.until.slice(0, 10))); };
      const ownBank = (l: readonly Inv[]): string => { const by = new Map<string, number>(); for (const i of l) if (inTime(i)) { const c = i.currency ?? "EUR"; by.set(c, (by.get(c) ?? 0) + Math.round(Number(i.total ?? 0) * 100)); } return [...by].map(([c, v]) => amount(c, v, lang)).join(" + "); };
      const bankToo = (sum: string, more: boolean) => (sum ? (nl ? `${more ? " Nog eens " : ""}${sum} betaalde je eigen bank${more ? "" : `${when} [1]`}.` : `${more ? " Another " : ""}${sum} was paid by your own bank${more ? "" : `${when} [1]`}.`) : "");
      if (!who.length) {
        if (asked && ctx.visitor) return from("spend_breakdown", "Read spend by supplier", at, nl ? "Er is geen leverancier met die naam [1]." : "There is no supplier with that name [1].");
        if (asked) return from("spend_breakdown", "Read spend by supplier", at, nl ? `Je hebt geen leverancier met de naam ${name(asked)} [1].` : `You have no supplier called ${name(asked)} [1].`);
        const done = sum(all, "paid"), sent = sum(all, "sent");
        const byBank = ownBank(items), text = !done && byBank ? bankToo(byBank, false) : done ? (nl ? `Er is${total} ${done} betaald, met testgeld [1].` : `${done} was paid${total}, with test money [1].`) : items.some(mayBe) ? (nl ? `Van geen betaling staat${when} vast dat hij betaald is [1].` : `No payment is confirmed as paid${when} yet [1].`) : nl ? `Er is${when} niets betaald [1].` : `Nothing was paid${when} [1].`;
        const waiting = sent ? (nl ? ` Nog eens ${sent} is verstuurd en wacht op de bank.` : ` Another ${sent} is sent, waiting for the bank.`) : "";
        const list = all.filter((o) => o.paid);
        return from("spend_breakdown", "Read spend by supplier", at, `${text}${done ? bankToo(byBank, true) : ""}${waiting}${list.length ? "\n" : ""}${list.slice(0, 5).map((o) => `- ${name(o.vendor)}: ${amount(o.currency, o.paid, lang)}`).join("\n")}${rest(list, nl)}`);
      }
      const parts = who.slice(0, 3).map((v) => {
        const got = all.filter((o) => o.vendor.toLowerCase() === v.toLowerCase()), done = sum(got, "paid"), sent = sum(got, "sent");
        const open = items.filter((i) => i.vendor === v && unpaid(i) && !going.has(i.id));
        const names = open.slice(0, 3).map((i) => `${name(i.invoice_no)} (${amount(i.currency ?? "EUR", i.total ?? "0", lang)})`).join(", ");
        const o = open.length ? (nl ? ` Nog open: ${names}.` : ` Still open: ${names}.`) : "";
        const maybe = items.filter((i) => i.vendor === v && going.get(i.id)?.way === "unfinished"), un = maybe.slice(0, 3).map((i) => name(i.invoice_no)).join(", ") + (maybe.length > 3 ? (nl ? ` en nog ${maybe.length - 3}` : ` and ${maybe.length - 3} more`) : "");
        const look = maybe.length ? (nl ? ` Onzeker: ${un} kan al betaald zijn, kijk eerst bij de bank.` : ` Not certain: ${un} may have been paid already, look at the bank first.`) : "";
        const both = items.filter((i) => i.vendor === v && twice.has(i.id)).map((i) => name(i.invoice_no)), too = both.length ? (nl ? ` Kijk bij de bank of ${both.slice(0, 3).join(", ")} twee keer betaald is: iemand zei dat het al op een andere manier is betaald, en er kan ook een betaling van Purser weg zijn.` : ` Look at the bank whether ${both.slice(0, 3).join(", ")} was paid twice: someone said it was already paid another way, and a payment by Purser may be out as well.`) : "";
        const w = sent ? (nl ? ` ${done ? "Nog eens " : ""}${sent} is verstuurd en wacht op de bank.` : ` ${done ? "Another " : ""}${sent} is sent, waiting for the bank.`) : "";
        const byBank = ownBank(items.filter((i) => i.vendor === v)), and = done ? bankToo(byBank, true) : "";
        if (!done && byBank) return (nl ? `Je eigen bank betaalde ${byBank} aan ${name(v)}${when} [1].` : `Your own bank paid ${byBank} to ${name(v)}${when} [1].`) + w + look + too + o;
        if (!done && items.some((i) => i.vendor === v && mayBe(i))) return (nl ? `Van een betaling aan ${name(v)} staat${when} nog niet vast dat hij betaald is [1].` : `No payment to ${name(v)} is confirmed as paid${when} yet [1].`) + w + look + too + o;
        if (done) return (nl ? `Je hebt ${done} betaald aan ${name(v)}${total}, met testgeld [1].` : `${done} was paid to ${name(v)}${total}, with test money [1].`) + and + w + look + too + o;
        return (spend ? (nl ? `Er is${when} niets betaald aan ${name(v)} [1].` : `Nothing was paid to ${name(v)}${when} [1].`) : nl ? `Nog niet: er is${when} niets betaald aan ${name(v)} [1].` : `Not yet: nothing was paid to ${name(v)}${when} [1].`) + w + look + too + o;
      });
      return from("spend_breakdown", "Read spend by supplier", at, parts.join("\n"));
    }
  }

  const today = ctx.now.toISOString().slice(0, 10);
  if (Q.late.test(question)) {
    const going = await onTheWay(db, lang, items);
    const late = items.filter((i) => unpaid(i) && (i.due_date ?? "9999") < today);
    if (!late.length) return from("list_invoices", "Read your invoices", invs, (nl ? "Er is geen factuur te laat [1]." : "No invoice is overdue [1].") + bound);
    return from("list_invoices", "Read your invoices", invs, `${nl ? `${late.length === 1 ? "Eén factuur is" : `${late.length} facturen zijn`} te laat [1]:` : `${late.length === 1 ? "One invoice is" : `${late.length} invoices are`} overdue [1]:`}\n${late.slice(0, 5).map((i) => row(i, lang, `, ${nl ? "verviel" : "was due"} ${day(i.due_date!, lang)}${GONE[going.get(i.id)?.way ?? ""]?.[lang] ?? ""}`)).join("\n")}${rest(late, nl)}${bound}`);
  }
  if (Q.why.test(question) || Q.waits.test(question)) {
    const { way, sign, again, unsure, back, held } = await waitsIn(db, lang, items);
    const out: string[] = [];
    if (sign.length && !(/\b(held|vastgehouden|blocked|geblokkeerd)\b/i.test(question))) out.push(`${nl ? `${sign.length === 1 ? "Eén factuur wacht" : `${sign.length} facturen wachten`} op een handtekening [1]:` : `${sign.length === 1 ? "One invoice waits" : `${sign.length} invoices wait`} for a signature [1]:`}\n${sign.slice(0, 5).map((i) => row(i, lang)).join("\n")}${rest(sign, nl)}`);
    if (unsure.length) out.push(`${nl ? `${unsure.length === 1 ? "Eén betaling is" : `${unsure.length} betalingen zijn`} onzeker [1]:` : `${unsure.length === 1 ? "One payment is" : `${unsure.length} payments are`} not certain [1]:`}\n${unsure.slice(0, 5).map((i) => row(i, lang, STUCK_ROW.unfinished![lang])).join("\n")}${rest(unsure, nl)}`);
    if (back.length) out.push(`${nl ? `Van ${back.length === 1 ? "één betaling" : `${back.length} betalingen`} stuurde je bank het geld terug [1]:` : `Your bank sent the money of ${back.length === 1 ? "one payment" : `${back.length} payments`} back [1]:`}\n${back.slice(0, 5).map((i) => row(i, lang, `: ${backWords(i, lang)}`)).join("\n")}${rest(back, nl)}`);
    if (again.length) out.push(`${nl ? `${again.length === 1 ? "Eén betaling wordt" : `${again.length} betalingen worden`} vastgehouden [1]:` : `${again.length === 1 ? "One payment is" : `${again.length} payments are`} held [1]:`}\n${again.slice(0, 5).map((i) => row(i, lang, STUCK_ROW[way.get(i.id)!.way]![lang].replace("{why}", way.get(i.id)!.stopped).replace(/\.$/, ""))).join("\n")}${rest(again, nl)}`);
    if (held.length) out.push(`${nl ? `${held.length === 1 ? "Eén factuur wordt" : `${held.length} facturen worden`} vastgehouden [1]:` : `${held.length === 1 ? "One invoice is" : `${held.length} invoices are`} held [1]:`}\n${held.slice(0, 5).map((i) => row(i, lang, `: ${why(i, lang)}`)).join("\n")}${rest(held, nl)}`);
    if (!out.length) out.push(!items.length ? (nl ? "Er wacht niets op je. Je hebt nog geen facturen [1]." : "Nothing waits for you. You have no invoices yet [1].") : nl ? "Er wacht niets op je en er wordt niets vastgehouden [1]." : "Nothing waits for you and nothing is held [1].");
    return from("list_invoices", "Read your invoices", invs, out.join("\n") + bound);
  }
  return null;
}
