// Ask Purser inside a company, without a model (22 Dec 2026, the pilot walk): what waits, what is held and why, what was
// spent at or paid to a supplier, VAT, the limit and who can see it, read by code and said in one short answer, in
// English or Dutch, with its source. Every read goes through a TenantDb of the caller's tenant (set by the route from
// the session, never from the request), so it holds this company's records only; the demo company is never read here,
// also not when nothing is found. It reads; it cannot pay, approve or change anything. A supplier's name or number is
// shown as text the supplier wrote; no other invoice text is repeated.
import { ALONE_EVENTS, ALONE_KEY, aloneFrom, type AloneRecord, type AloneRow } from "../../../src/lib/aloneRule.js";
import { STOPPED_BY, TODAY_WORDS, WHY } from "../consoleToday.js";
import { pilotMoney } from "../pilot.js";
import { withAccess } from "../people.js";
import { ON_ITS_WAY, paymentStands, type Stand } from "../portalHome.js";
import { listInvoices, oneInvoice, report } from "../read.js";
import type { Sql } from "../store.js";
import { TenantDb } from "../tenant.js";
import type { AskContext } from "./context.js";
import type { AskLang } from "./plain.js";

export interface OwnCtx { sql: Sql; tenantId: string; /** The person asking, by id: "you" where they did it themselves. */ user?: string | null; owner: boolean; now: Date; origin: string }
/** The step a person sees above the answer, in Dutch. */
const LABELS_NL: Record<string, string> = { "Read one invoice": "Eén factuur gelezen", "Read the VAT summary": "Het btw-overzicht gelezen", "Read the limit": "De limiet gelezen", "Read who has access": "Gelezen wie toegang heeft", "Read spend by supplier": "Uitgaven per leverancier gelezen", "Read your invoices": "Je facturen gelezen" };

export interface OwnAnswer { text: string; source: { title: string; url: string }; tool: string; label: string }

interface Inv { id: string; vendor?: string; invoice_no?: string; currency?: string; total?: string; due_date?: string; status?: string; paid_at?: string | null; findings?: { code?: string; level?: string; signals?: { code: string }[] }[] }

const HELD = new Set(["needs_review", "needs_vendor", "blocked"]);
const TO_SIGN = "waiting_cfo";
const DONE = new Set(["paid", "rejected", "cancelled", "void", "duplicate"]);
/** Still to be paid. The status alone says it: a payment that came back leaves its old paid_at behind. */
const unpaid = (i: Inv) => !DONE.has(i.status ?? "");

/** Where a payment somebody decided on is: as Home says it (../portalHome.ts), and for one on its way, in a file for the company's own bank or sent. */
type Way = Stand | "filed" | "sent" | "alone_filed" | "alone_sent" | "running_filed" | "running_sent";
/** Where it is and, for one a check stopped, why in one line. */
interface At { way: Way; stopped: string }
/** The invoices whose payment is decided and not finished yet, each with where it is. */
async function onTheWay(db: TenantDb, lang: AskLang, waiting: readonly { id: string; body_json: string }[]): Promise<Map<string, At>> {
  const words = (check?: string) => (TODAY_WORDS[lang] as unknown as Record<string, string>)[(check && STOPPED_BY[check]) || "b_other"]!;
  const out = new Map<string, At>([...await paymentStands(db, waiting)].map(([id, s]) => [id, { way: s.stand, stopped: words(s.check) }])), moving = [...out].filter(([, w]) => ON_ITS_WAY.has(w.way as Stand)).map(([id]) => id);
  for (let i = 0; i < moving.length; i += 60) for (const p of await db.select<{ invoice_id: string; status: string }>("payments", { invoice_id: { in: moving.slice(i, i + 60) } }, { order: ["updated_at"] })) {
    const was = out.get(p.invoice_id)!, who = was.way.split("_")[0] as "signed" | "alone" | "running" | "filed" | "sent", first = who === "alone" || who === "running" ? who : "signed";
    const at = p.status === "filed" || p.status === "sent" ? p.status : null;
    out.set(p.invoice_id, { ...was, way: at ? (first === "signed" ? at : `${first}_${at}`) : first });
  }
  return out;
}
/** What an overdue invoice's row adds when its payment is already on its way. */
const GONE: Record<string, Record<AskLang, string>> = { ...Object.fromEntries(["signed", "filed", "sent"].map((k) => [k, { en: ", already signed", nl: ", al getekend" }])), ...Object.fromEntries(["alone", "alone_filed", "alone_sent"].map((k) => [k, { en: ", Purser is paying it", nl: ", Purser betaalt hem al" }])), ...Object.fromEntries(["running", "running_filed", "running_sent"].map((k) => [k, { en: ", its payment is on its way", nl: ", de betaling is onderweg" }])) };
/** Held, or not certain: it waits for a person, whoever decided on it first. */
const STUCK = new Set<Way>(["no_channel", "guard", "blocked", "unfinished"]);
const WAY: Record<Way, Record<AskLang, string>> = {
  signed: { en: "signed, and its payment is on its way. It is not paid yet", nl: "getekend, en de betaling is onderweg. Hij is nog niet betaald" },
  filed: { en: "signed, and in the file for your bank. It counts as paid once your bank has carried it out", nl: "getekend, en staat in het bestand voor je bank. Hij telt als betaald zodra je bank hem heeft uitgevoerd" },
  sent: { en: "signed, and the payment is sent, waiting for the bank", nl: "getekend en verstuurd, en wacht op de bank" },
  alone: { en: "one Purser pays alone, within your limit, and it is on its way. It is not paid yet", nl: "er een die Purser zelf betaalt, binnen je limiet, en hij is onderweg. Hij is nog niet betaald" },
  alone_filed: { en: "one Purser pays alone, within your limit, and it is in the file for your bank. It counts as paid once your bank has carried it out", nl: "er een die Purser zelf betaalt, binnen je limiet, en hij staat in het bestand voor je bank. Hij telt als betaald zodra je bank hem heeft uitgevoerd" },
  alone_sent: { en: "one Purser pays alone, within your limit. It is sent, and waits for the bank", nl: "er een die Purser zelf betaalt, binnen je limiet. Hij is verstuurd en wacht op de bank" },
  running: { en: "on its way. It is not paid yet", nl: "onderweg. Hij is nog niet betaald" },
  running_filed: { en: "in the file for your bank. It counts as paid once your bank has carried it out", nl: "in het bestand voor je bank gezet. Hij telt als betaald zodra je bank hem heeft uitgevoerd" },
  running_sent: { en: "sent, and waits for the bank", nl: "verstuurd en wacht op de bank" },
  blocked: { en: "not paid: a check stopped it before it was sent. {why} It waits until somebody looks at it", nl: "niet betaald: een controle hield hem tegen voordat hij weg was. {why} Hij wacht tot iemand ernaar kijkt" },
  no_channel: { en: "signed, and held: no alert channel could tell you what you signed. Open it and let it be paid. It is not paid yet", nl: "getekend, en wordt vastgehouden: geen meldkanaal kon je vertellen wat je tekende. Open hem en laat hem betalen. Hij is nog niet betaald" },
  guard: { en: "held by Purser's guard, because something about it stood out. An owner decides in the security centre. It is not paid yet", nl: "vastgehouden door de bewaker van Purser, omdat er iets opviel. Een eigenaar beslist in het beveiligingscentrum. Hij is nog niet betaald" },
  unfinished: { en: "not certain: sending its payment did not finish. Check with your bank before you do anything else. Purser never sends it a second time by itself", nl: "nog onzeker: het versturen van de betaling is niet afgemaakt. Kijk bij je bank voordat je iets anders doet. Purser verstuurt hem niet vanzelf nog een keer" },
};
const STUCK_ROW: Record<string, Record<AskLang, string>> = {
  no_channel: { en: ": signed, but no alert channel could tell you what you signed", nl: ": getekend, maar geen meldkanaal kon je vertellen wat je tekende" },
  guard: { en: ": Purser's guard stopped it, an owner decides", nl: ": de bewaker van Purser hield hem tegen, een eigenaar beslist" },
  blocked: { en: ": stopped before it was sent. {why}", nl: ": tegengehouden voordat hij weg was. {why}" },
  unfinished: { en: ": sending it did not finish, check with your bank", nl: ": het versturen is niet afgemaakt, kijk bij je bank" },
};

/** The limit Purser may pay up to alone, by the ledger's own rule on this company's copy of its audit log. */
async function aloneLimit(db: TenantDb): Promise<AloneRecord | null> {
  const last = (await db.select<AloneRow>("audit_rows", { subject: ALONE_KEY, event: { in: [...ALONE_EVENTS] } }, { order: ["seq"], desc: true, limit: 1 }))[0];
  if (!last) return null;
  const obj = (j: string): Record<string, unknown> => { try { return (JSON.parse(j) ?? {}) as Record<string, unknown>; } catch { return {}; } };
  const id = obj(last.payload_json).proposal_id;
  const of = typeof id === "string" ? await db.select<{ event: string; payload_json: string }>("audit_rows", { subject: id, event: { in: ["proposal.created", "proposal.approved", "proposal.executed"] } }) : [];
  const p = (event: string) => { const x = of.find((o) => o.event === event); return x ? obj(x.payload_json) : null; };
  const made = p("proposal.created"), yes = p("proposal.approved");
  const signed = !!p("proposal.executed") && made?.kind === "policy_change" && yes?.method === "passkey" && typeof made.terms_sha256 === "string" && made.terms_sha256 === yes.terms_sha256;
  return aloneFrom(last, () => (signed ? id as string : null));
}

/** What left for each supplier, by currency, in cents: paid, and sent but not yet confirmed by the bank. No bank costs. */
interface Out { vendor: string; currency: string; paid: number; sent: number }
async function spent(db: TenantDb, since: string | null): Promise<Out[]> {
  const rows = await db.select<{ body_json: string }>("transactions", { direction: "out", moved: 1, ...(since ? { at: { op: ">=" as const, v: since } } : {}) });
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

/** Why an invoice is held, in one line: the same rule and words as the home page (../consoleToday.ts heldWhy). */
function why(i: Inv, lang: AskLang): string {
  const W = TODAY_WORDS[lang] as unknown as Record<string, string>;
  const all = i.findings ?? [], hard = all.filter((f) => f && f.level !== "warn" && f.level !== "info"), use = hard.length ? hard : all;
  const code = use.flatMap((f) => f.signals ?? []).some((s) => s.code === "bank_details_changed") ? "bank_details_changed" : use[0]?.code;
  if (!code && i.status === "needs_vendor") return W.w_new!;
  return W[(code && WHY[code]) || "w_person"]!;
}
const line = (i: Inv, lang: AskLang) => `${name(i.vendor).replace(/[()]/g, " ")} (${name(i.invoice_no).replace(/[()]/g, " ")}), ${amount(i.currency ?? "EUR", i.total ?? "0", lang)}`;

/** The same as a row of a list: with its own number last, so the panel can make it a link to that invoice. */
const row = (i: Inv, lang: AskLang, say = "") => `- ${line(i, lang)}${say} [${i.id}]`;

/** Five are named; how many more there are is said, never left out. */
const rest = (l: readonly unknown[], nl: boolean) => (l.length > 5 ? `\n- ${nl ? `en nog ${l.length - 5}` : `and ${l.length - 5} more`}` : "");

/** The company's invoices, all of them up to a bound a small firm does not reach (then the answer says so). */
const MAX = 1_000;
async function invoices(db: TenantDb): Promise<{ items: Inv[]; more: boolean }> {
  const items: Inv[] = [];
  let cursor: string | null = null;
  do {
    const p = await listInvoices(db, new URLSearchParams({ limit: "200", ...(cursor ? { cursor } : {}) })) as { items: Inv[]; next_cursor: string | null };
    items.push(...p.items); cursor = p.next_cursor;
  } while (cursor && items.length < MAX);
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
  month: /\b(this month|deze maand)\b/i,
};

/** The suppliers a question names: those whose name shares a telling word with it. */
function named(question: string, items: readonly Inv[]): string[] {
  const words = new Set(question.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2));
  const GENERIC = new Set(["the", "van", "der", "den", "het", "een", "and", "bedrijf", "company", "gmbh", "ltd", "invoice", "factuur", "group", "groep"]);
  return [...new Set(items.map((i) => i.vendor ?? "").filter(Boolean))].filter((v) => v.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((w) => w.length > 2 && !GENERIC.has(w) && words.has(w)));
}

/** What a person last said of this invoice's payment before anybody signed it (src/policy/withdraw.ts), while that is how it stands; "" otherwise. Never their reason. */
async function withdrawnSay(ctx: OwnCtx, db: TenantDb, i: Inv, lang: AskLang): Promise<string> {
  if (!["rejected", "ready", ...HELD].includes(i.status ?? "")) return "";
  const last = (await db.select<{ event: string; ts: string; payload_json: string }>("audit_rows", { subject: i.id, event: { in: ["ap.said_no", "ap.taken_back", "ap.reopened"] } }, { order: ["seq"], desc: true, limit: 1 }))[0];
  if (!last || last.event === "ap.reopened" || (last.event === "ap.said_no") !== (i.status === "rejected")) return "";
  let p: { by?: unknown; by_id?: unknown } = {};
  try { p = JSON.parse(last.payload_json) as typeof p; } catch { /* no name then */ }
  const nl = lang === "nl", you = !!ctx.user && p.by_id === ctx.user, on = day(last.ts, lang), who = you ? (nl ? "Je" : "You") : typeof p.by === "string" && p.by ? name(p.by).replace(/[()]/g, " ") : nl ? "Iemand" : "Someone";
  if (last.event === "ap.said_no") return nl ? `${who} zei op ${on} dat hij niet betaald wordt. Hij blijft dicht tot de CFO of een eigenaar hem weer opent.` : `${who} said no on ${on}: it is not paid. It stays closed until the CFO or an owner opens it again.`;
  return nl ? `${who} nam het betaalverzoek terug op ${on}. ` : `${who} took the payment request back on ${on}. `;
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
    if (!i) return from("get_invoice", "Read one invoice", invs, nl ? `Er is geen factuur ${idIn} in je bedrijf [1].` : `There is no invoice ${idIn} in your company [1].`);
    const at = src(`Invoice ${i.id}`, `Factuur ${i.id}`, `invoices/${encodeURIComponent(i.id)}`);
    const raw = i.status === TO_SIGN ? await db.select<{ id: string; body_json: string }>("invoices", { id: i.id }, { limit: 1 }) : [];
    const way = (await onTheWay(db, lang, raw)).get(i.id);
    // A payment that was made and came back: the old date stays on the invoice, so it is said, and never read as paid.
    const back = i.paid_at && i.status !== "paid" ? (nl ? "Een eerdere betaling kwam terug. " : "An earlier payment came back. ") : "";
    const person = await withdrawnSay(ctx, db, i, lang);
    const said = back + (i.status === "rejected" && person ? person : person + (i.status === "paid" ? (nl ? "Hij is betaald, met testgeld." : "It is paid, with test money.")
      : way ? `${nl ? "Hij is" : "It is"} ${WAY[way.way][lang].replace("{why}", way.stopped)}.`
      : i.status === TO_SIGN ? (nl ? "Hij wacht op een handtekening. Open hem, controleer hem en teken hem daar." : "It waits for a signature. Open it, check it and sign it there.")
        : HELD.has(i.status ?? "") ? (nl ? `Hij wordt vastgehouden: ${why(i, lang)}. Er wordt niets betaald.` : `It is held: ${why(i, lang)}. Nothing is paid.`)
          : i.status === "ready" ? (nl ? "Alle controles zijn in orde. Hij is nog niet ter ondertekening gestuurd." : "Every check passed. It is not sent for signing yet.")
            : i.status === "bank_file" ? (nl ? "Er is voor getekend en het bestand voor je eigen bank is gemaakt. Dat zegt niet dat hij is betaald: alleen het afschrift van je bank zegt dat." : "It is signed and its file for your own bank is made. That does not say it is paid: only your bank's statement does.")
              : (nl ? "Er wacht niets op jou bij deze factuur." : "Nothing waits for you on this one.")));
    return from("get_invoice", "Read one invoice", at, `${line(i, lang)}. ${said} [1]`);
  }

  if (Q.vat.test(question)) {
    const quarter = `${ctx.now.getUTCFullYear()}Q${Math.floor(ctx.now.getUTCMonth() / 3) + 1}`;
    const r = await report(db, "vat", new URLSearchParams({ quarter }), ctx.now) as Record<string, unknown>;
    const input = Number(r.input_5b_cents ?? 0), owed = Number(r.owed_5a_cents ?? 0), open = Number(r.uncoded_lines ?? 0);
    const missing = open ? (nl ? ` ${open} ${open === 1 ? "regel heeft" : "regels hebben"} nog geen btw-code, dus dit bedrag is niet compleet.` : ` ${open} ${open === 1 ? "line has" : "lines have"} no VAT code yet, so this figure is not complete.`) : "";
    return from("vat_summary", "Read the VAT summary", src("Your books, VAT", "Je boeken, btw", "books"), nl
      ? `Dit kwartaal (${quarter}) staat er ${amount("EUR", input, lang)} aan btw om terug te vragen en ${amount("EUR", owed, lang)} om af te dragen [1].${missing} Het is een overzicht uit je boeken, geen aangifte.`
      : `This quarter (${quarter}) your books hold ${amount("EUR", input, lang)} of VAT to claim back and ${amount("EUR", owed, lang)} to pay [1].${missing} It is an overview, not a return.`);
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
  const bound = more ? (nl ? ` Ik keek naar de eerste ${MAX} facturen.` : ` I looked at the first ${MAX} invoices.`) : "";
  const spend = Q.spend.test(question), paid = Q.paid.test(question);
  if (spend || paid) {
    const who = named(question, items), monthly = Q.month.test(question), since = `${ctx.now.toISOString().slice(0, 7)}-01`;
    const when = monthly ? (nl ? " deze maand" : " this month") : "";
    // A supplier was named that is not on file: say so, before any total. A name starts with a capital, past the first word.
    const asked = who.length ? null : [...question.matchAll(/(?<=\S\s+)(\p{Lu}[\p{L}\p{N}&'-]+(?:\s+(?:\p{Lu}[\p{L}\p{N}&'-]*|BV|B\.V\.))*)/gu)].map((m) => m[1]!).find((w) => !/^(Purser|Face|AI|EUR|BTW|VAT|ID)\b/.test(w)) ?? null;
    if (who.length || spend || asked) {
      const all = await spent(db, monthly ? since : null);
      const at = src("Your payments", "Je betalingen", "transactions");
      const sum = (l: readonly Out[], k: "paid" | "sent") => { const by = new Map<string, number>(); for (const o of l) if (o[k]) by.set(o.currency, (by.get(o.currency) ?? 0) + o[k]); return [...by].map(([c, v]) => amount(c, v, lang)).join(" + "); };
      if (!who.length) {
        if (asked) return from("spend_breakdown", "Read spend by supplier", at, nl ? `Je hebt geen leverancier met de naam ${name(asked)} [1].` : `You have no supplier called ${name(asked)} [1].`);
        const done = sum(all, "paid"), sent = sum(all, "sent");
        const text = done ? (nl ? `Er is${when} ${done} betaald, met testgeld [1].` : `${done} was paid${when}, with test money [1].`) : nl ? `Er is${when} niets betaald [1].` : `Nothing was paid${when} [1].`;
        const waiting = sent ? (nl ? ` Nog eens ${sent} is verstuurd en wacht op de bank.` : ` Another ${sent} is sent, waiting for the bank.`) : "";
        const list = all.filter((o) => o.paid);
        return from("spend_breakdown", "Read spend by supplier", at, `${text}${waiting}${list.length ? "\n" : ""}${list.slice(0, 5).map((o) => `- ${name(o.vendor)}: ${amount(o.currency, o.paid, lang)}`).join("\n")}${rest(list, nl)}`);
      }
      const going = await onTheWay(db, lang, await db.select<{ id: string; body_json: string }>("invoices", { status: TO_SIGN }, { order: ["due_date"], limit: 200 }));
      const parts = who.slice(0, 3).map((v) => {
        const got = all.filter((o) => o.vendor.toLowerCase() === v.toLowerCase()), done = sum(got, "paid"), sent = sum(got, "sent");
        const open = items.filter((i) => i.vendor === v && unpaid(i) && !going.has(i.id));
        const names = open.slice(0, 3).map((i) => `${name(i.invoice_no)} (${amount(i.currency ?? "EUR", i.total ?? "0", lang)})`).join(", ");
        const o = open.length ? (nl ? ` Nog open: ${names}.` : ` Still open: ${names}.`) : "";
        const w = sent ? (nl ? ` ${done ? "Nog eens " : ""}${sent} is verstuurd en wacht op de bank.` : ` ${done ? "Another " : ""}${sent} is sent, waiting for the bank.`) : "";
        if (done) return (nl ? `Je hebt ${done} betaald aan ${name(v)}${when}, met testgeld [1].` : `${done} was paid to ${name(v)}${when}, with test money [1].`) + w + o;
        return (spend ? (nl ? `Er is${when} niets betaald aan ${name(v)} [1].` : `Nothing was paid to ${name(v)}${when} [1].`) : nl ? `Nog niet: er is${when} niets betaald aan ${name(v)} [1].` : `Not yet: nothing was paid to ${name(v)}${when} [1].`) + w + o;
      });
      return from("spend_breakdown", "Read spend by supplier", at, parts.join("\n"));
    }
  }

  const today = ctx.now.toISOString().slice(0, 10);
  if (Q.late.test(question)) {
    const going = await onTheWay(db, lang, await db.select<{ id: string; body_json: string }>("invoices", { status: TO_SIGN }, { order: ["due_date"], limit: 200 }));
    const late = items.filter((i) => unpaid(i) && (i.due_date ?? "9999") < today);
    if (!late.length) return from("list_invoices", "Read your invoices", invs, (nl ? "Er is geen factuur te laat [1]." : "No invoice is overdue [1].") + bound);
    return from("list_invoices", "Read your invoices", invs, `${nl ? `${late.length === 1 ? "Eén factuur is" : `${late.length} facturen zijn`} te laat [1]:` : `${late.length === 1 ? "One invoice is" : `${late.length} invoices are`} overdue [1]:`}\n${late.slice(0, 5).map((i) => row(i, lang, `, ${nl ? "verviel" : "was due"} ${day(i.due_date!, lang)}${GONE[going.get(i.id)?.way ?? ""]?.[lang] ?? ""}`)).join("\n")}${rest(late, nl)}${bound}`);
  }
  if (Q.why.test(question) || Q.waits.test(question)) {
    // One already signed waits for its time or the bank, not for a person (../portalHome.ts).
    const way = await onTheWay(db, lang, await db.select<{ id: string; body_json: string }>("invoices", { status: TO_SIGN }, { order: ["due_date"], limit: 200 }));
    const sign = items.filter((i) => i.status === TO_SIGN && !way.has(i.id)), again = items.filter((i) => STUCK.has(way.get(i.id)?.way as Way)), held = items.filter((i) => HELD.has(i.status ?? ""));
    const out: string[] = [];
    if (sign.length && !(/\b(held|vastgehouden|blocked|geblokkeerd)\b/i.test(question))) out.push(`${nl ? `${sign.length === 1 ? "Eén factuur wacht" : `${sign.length} facturen wachten`} op een handtekening [1]:` : `${sign.length === 1 ? "One invoice waits" : `${sign.length} invoices wait`} for a signature [1]:`}\n${sign.slice(0, 5).map((i) => row(i, lang)).join("\n")}${rest(sign, nl)}`);
    if (again.length) out.push(`${nl ? `${again.length === 1 ? "Eén betaling wordt" : `${again.length} betalingen worden`} vastgehouden [1]:` : `${again.length === 1 ? "One payment is" : `${again.length} payments are`} held [1]:`}\n${again.slice(0, 5).map((i) => row(i, lang, STUCK_ROW[way.get(i.id)!.way]![lang].replace("{why}", way.get(i.id)!.stopped).replace(/\.$/, ""))).join("\n")}${rest(again, nl)}`);
    if (held.length) out.push(`${nl ? `${held.length === 1 ? "Eén factuur wordt" : `${held.length} facturen worden`} vastgehouden [1]:` : `${held.length === 1 ? "One invoice is" : `${held.length} invoices are`} held [1]:`}\n${held.slice(0, 5).map((i) => row(i, lang, `: ${why(i, lang)}`)).join("\n")}${rest(held, nl)}`);
    if (!out.length) out.push(!items.length ? (nl ? "Er wacht niets op je. Je hebt nog geen facturen [1]." : "Nothing waits for you. You have no invoices yet [1].") : nl ? "Er wacht niets op je en er wordt niets vastgehouden [1]." : "Nothing waits for you and nothing is held [1].");
    return from("list_invoices", "Read your invoices", invs, out.join("\n") + bound);
  }
  return null;
}
